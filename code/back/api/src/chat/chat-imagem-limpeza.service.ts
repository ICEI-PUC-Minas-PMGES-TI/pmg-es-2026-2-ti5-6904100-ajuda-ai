import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, LessThanOrEqual } from 'typeorm';
import { AzureBlobStorageService } from '../storage/azure-blob-storage.service.js';
import { dividirChave } from '../storage/blob-chave.js';
import {
  ChatImagemUploadEntity,
  MensagemChatEntity,
} from './entities/chat.entity.js';

export const CHAT_IMAGEM_RETENCAO_MS = 24 * 60 * 60 * 1000;
const INTERVALO_LIMPEZA_MS = 60 * 60 * 1000;
const LOTE_LIMPEZA = 100;

@Injectable()
export class ChatImagemLimpezaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChatImagemLimpezaService.name);
  private timer?: ReturnType<typeof setInterval>;
  private emExecucao?: Promise<void>;

  constructor(
    @InjectDataSource() private readonly dados: DataSource,
    private readonly storage: AzureBlobStorageService,
  ) {}

  onModuleInit(): void {
    void this.limparOrfas();
    this.timer = setInterval(() => {
      void this.limparOrfas();
    }, INTERVALO_LIMPEZA_MS);
    this.timer.unref();
  }

  async limparOrfas(): Promise<void> {
    if (!this.storage.disponivel() || this.emExecucao) return;
    this.emExecucao = this.executarLimpeza();
    try {
      await this.emExecucao;
    } catch (erro) {
      this.logger.error(
        'Falha ao limpar imagens órfãs do chat; nova tentativa será feita.',
        erro instanceof Error ? erro.stack : String(erro),
      );
    } finally {
      this.emExecucao = undefined;
    }
  }

  private async executarLimpeza(): Promise<void> {
    const limite = new Date(Date.now() - CHAT_IMAGEM_RETENCAO_MS);
    let lote: string[] = [];
    for await (const blobName of this.storage.listarImagensChatAnteriores(
      limite,
    )) {
      lote.push(blobName);
      if (lote.length === LOTE_LIMPEZA) {
        await this.limparLote(lote, limite);
        lote = [];
      }
    }
    if (lote.length) await this.limparLote(lote, limite);
    await this.removerReservasSemBlob(limite);
  }

  private async limparLote(blobNames: string[], limite: Date): Promise<void> {
    const chaves = blobNames.map((nome) => `chat/${nome}`);
    const mensagens = await this.dados
      .getRepository(MensagemChatEntity)
      .find({ where: { imagemChave: In(chaves) } });
    const referenciadas = new Set(
      mensagens.map((mensagem) => mensagem.imagemChave),
    );
    for (let i = 0; i < blobNames.length; i++) {
      const chave = chaves[i]!;
      if (referenciadas.has(chave)) continue;
      try {
        const removida = await this.dados.transaction(async (manager) => {
          const reservas = manager.getRepository(ChatImagemUploadEntity);
          const reserva = await reservas.findOne({
            where: { imagemChave: chave },
            lock: { mode: 'pessimistic_write' },
          });
          if (reserva && reserva.atualizadoEm > limite) return false;
          // Sem reserva não há linha para travar: uma reserva provisória ocupa a
          // chave até o commit, e um envio concorrente (upsert) espera por ela
          // em vez de confirmar uma mensagem cujo blob está sendo apagado.
          if (!reserva)
            await reservas.save(reservas.create({ imagemChave: chave }));
          const mensagem = await manager
            .getRepository(MensagemChatEntity)
            .findOne({ where: { imagemChave: chave } });
          if (mensagem) {
            if (!reserva) await reservas.delete({ imagemChave: chave });
            return false;
          }
          try {
            await this.storage.excluir('chat', blobNames[i]!);
          } catch (erro) {
            if (!(erro instanceof NotFoundException)) throw erro;
          }
          await reservas.delete({ imagemChave: chave });
          return true;
        });
        if (removida) this.logger.log('Imagem órfã antiga do chat removida.');
      } catch (erro) {
        this.logger.error(
          'Não foi possível remover uma imagem órfã do chat.',
          erro instanceof Error ? erro.stack : String(erro),
        );
      }
    }
  }

  private async removerReservasSemBlob(limite: Date): Promise<void> {
    const reservas = await this.dados
      .getRepository(ChatImagemUploadEntity)
      .find({
        where: { atualizadoEm: LessThanOrEqual(limite) },
        take: LOTE_LIMPEZA,
      });
    for (const reserva of reservas) {
      let container: string;
      let blobName: string;
      try {
        ({ container, blobName } = dividirChave(reserva.imagemChave));
      } catch (erro) {
        this.logger.warn(
          `Ignorando reserva de imagem com chave inválida: ${
            erro instanceof Error ? erro.message : String(erro)
          }`,
        );
        continue;
      }
      if (container !== 'chat' || !blobName.startsWith('chats/')) continue;
      try {
        if (await this.storage.existe(container, blobName)) continue;
        await this.dados.transaction(async (manager) => {
          const repositorio = manager.getRepository(ChatImagemUploadEntity);
          const atual = await repositorio.findOne({
            where: { imagemChave: reserva.imagemChave },
            lock: { mode: 'pessimistic_write' },
          });
          if (!atual || atual.atualizadoEm > limite) return;
          const mensagem = await manager
            .getRepository(MensagemChatEntity)
            .findOne({ where: { imagemChave: reserva.imagemChave } });
          if (!mensagem)
            await repositorio.delete({ imagemChave: reserva.imagemChave });
        });
      } catch (erro) {
        this.logger.error(
          'Não foi possível limpar uma reserva antiga de imagem do chat.',
          erro instanceof Error ? erro.stack : String(erro),
        );
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.emExecucao;
  }
}
