import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import amqp, {
  type AmqpConnectionManager,
  type ChannelWrapper,
} from 'amqp-connection-manager';
import type { ConfirmChannel, ConsumeMessage } from 'amqplib';
import { filter, Observable, Subject } from 'rxjs';
import { DataSource, EntityManager } from 'typeorm';
import { ChatEventOutboxEntity } from './entities/chat.entity.js';

interface ChatEvent {
  id: string;
  chatId: number;
  revisao: number;
}

function ehEventoChat(valor: unknown): valor is ChatEvent {
  if (!valor || typeof valor !== 'object') return false;
  const evento = valor as Record<string, unknown>;
  return (
    typeof evento.id === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      evento.id,
    ) &&
    typeof evento.chatId === 'number' &&
    Number.isSafeInteger(evento.chatId) &&
    evento.chatId > 0 &&
    typeof evento.revisao === 'number' &&
    Number.isSafeInteger(evento.revisao) &&
    evento.revisao >= 0
  );
}

@Injectable()
export class ChatEventsService implements OnModuleInit, OnModuleDestroy {
  private static readonly RETENCAO_OUTBOX_MS = 24 * 60 * 60 * 1000;
  private static readonly LOTE_LIMPEZA = 1000;
  private readonly logger = new Logger(ChatEventsService.name);
  private readonly eventos = new Subject<ChatEvent>();
  private readonly vistos = new Set<string>();
  private readonly instancia = randomUUID();
  private readonly exchange: string;
  private readonly fila: string;
  private conexao?: AmqpConnectionManager;
  private canal?: ChannelWrapper;
  private timer?: ReturnType<typeof setInterval>;
  private limpezaTimer?: ReturnType<typeof setInterval>;
  private emExecucao?: Promise<void>;
  private pronto = false;

  constructor(
    private readonly config: ConfigService,
    @InjectDataSource() private readonly dados: DataSource,
  ) {
    this.exchange = config.get<string>(
      'RABBITMQ_CHAT_EXCHANGE',
      'ajuda-ai.chat',
    );
    this.fila = config.get<string>('RABBITMQ_CHAT_QUEUE', 'ajuda-ai.chat.sse');
  }

  onModuleInit(): void {
    const limpar = () => {
      void this.limparExpirados().catch(() =>
        this.logger.warn('Limpeza da outbox do chat falhou; será repetida.'),
      );
    };
    limpar();
    this.limpezaTimer = setInterval(limpar, 60 * 60 * 1000);
    this.limpezaTimer.unref();

    const url = this.config.get<string>('RABBITMQ_URL');
    if (!url) {
      this.logger.warn(
        'RABBITMQ_URL ausente; eventos do chat expiram após 24 horas.',
      );
      return;
    }

    this.conexao = amqp.connect([url], {
      heartbeatIntervalInSeconds: 10,
      reconnectTimeInSeconds: 5,
      connectionOptions: { timeout: 3000 },
    });
    this.conexao.on('disconnect', () => {
      this.pronto = false;
    });
    this.conexao.on('connectFailed', () =>
      this.logger.warn(
        'RabbitMQ do chat indisponível; nova tentativa automática.',
      ),
    );
    this.canal = this.conexao.createChannel({
      confirm: true,
      setup: async (canal: ConfirmChannel) => {
        this.pronto = false;
        await canal.assertExchange(this.exchange, 'fanout', { durable: true });
        const { queue } = await canal.assertQueue(
          `${this.fila}.${this.instancia}`,
          {
            exclusive: true,
            durable: false,
            autoDelete: true,
            arguments: { 'x-message-ttl': 60_000, 'x-max-length': 10000 },
          },
        );
        await canal.bindQueue(queue, this.exchange, '');
        await canal.prefetch(50);
        await canal.consume(
          queue,
          (mensagem) => this.consumir(canal, mensagem),
          { noAck: false },
        );
        this.pronto = true;
      },
    });
    this.canal.on('error', () => {
      this.pronto = false;
      this.logger.warn(
        'Canal RabbitMQ do chat indisponível; aguardando reconexão.',
      );
    });
    this.timer = setInterval(() => {
      void this.despachar();
    }, 1000);
    this.timer.unref();
  }

  async limparExpirados(): Promise<void> {
    const schemaNome =
      (this.dados.options as { schema?: string }).schema ?? 'feed';
    const schema = `"${schemaNome.replaceAll('"', '""')}"`;
    const antesDe = new Date(
      Date.now() - ChatEventsService.RETENCAO_OUTBOX_MS,
    );
    let removidos: number;
    do {
      // DELETE no driver PostgreSQL do TypeORM retorna [linhas, total afetado].
      const [, quantidade] = (await this.dados.query(
        `DELETE FROM ${schema}."chat_event_outbox" ` +
          `WHERE "id" IN (` +
          `SELECT "id" FROM ${schema}."chat_event_outbox" ` +
          `WHERE "criado_em" < $1 ` +
          `ORDER BY "criado_em" ASC LIMIT $2` +
          `) RETURNING "id"`,
        [antesDe, ChatEventsService.LOTE_LIMPEZA],
      )) as [Array<{ id: string }>, number];
      removidos = quantidade;
    } while (removidos === ChatEventsService.LOTE_LIMPEZA);
  }

  async registrar(
    manager: EntityManager,
    chatId: number,
    revisao: number,
  ): Promise<void> {
    const repositorio = manager.getRepository(ChatEventOutboxEntity);
    await repositorio.save(
      repositorio.create({
        id: randomUUID(),
        chatId,
        revisao,
        publicadoEm: null,
      }),
    );
  }

  observar(chatId: number): Observable<ChatEvent> {
    return this.eventos.pipe(filter((evento) => evento.chatId === chatId));
  }

  private disponivel(): boolean {
    return this.pronto && Boolean(this.conexao?.isConnected());
  }

  conectado(): boolean {
    return this.disponivel();
  }

  async despachar(): Promise<void> {
    if (this.emExecucao || !this.disponivel()) return;
    this.emExecucao = this.processar();
    try {
      await this.emExecucao;
    } catch {
      this.logger.warn(
        'Entrega de evento do chat adiada; item continua na outbox.',
      );
    } finally {
      this.emExecucao = undefined;
    }
  }

  private async processar(): Promise<void> {
    for (let i = 0; i < 50 && this.disponivel(); i++) {
      const encontrou = await this.dados.transaction(async (manager) => {
        const repositorio = manager.getRepository(ChatEventOutboxEntity);
        const item = await repositorio
          .createQueryBuilder('evento')
          .where('evento.publicado_em IS NULL')
          .orderBy('evento.criado_em', 'ASC')
          .take(1)
          .setLock('pessimistic_write')
          .setOnLocked('skip_locked')
          .getOne();
        if (!item) return false;
        if (!this.canal || !this.disponivel())
          throw new Error('RabbitMQ do chat indisponível.');
        await this.canal.publish(
          this.exchange,
          '',
          Buffer.from(
            JSON.stringify({
              id: item.id,
              chatId: item.chatId,
              revisao: item.revisao,
            }),
          ),
          {
            persistent: true,
            contentType: 'application/json',
            messageId: item.id,
            timeout: 3000,
          },
        );
        item.publicadoEm = new Date();
        await repositorio.save(item);
        return true;
      });
      if (!encontrou) break;
    }
  }

  consumir(
    canal: Pick<ConfirmChannel, 'ack' | 'nack'>,
    mensagem: ConsumeMessage | null,
  ): void {
    if (!mensagem) return;
    try {
      const valor: unknown = JSON.parse(mensagem.content.toString('utf8'));
      if (!ehEventoChat(valor)) throw new Error('Evento de chat inválido.');
      const evento = valor;
      if (!this.vistos.has(evento.id)) {
        this.vistos.add(evento.id);
        if (this.vistos.size > 10000)
          this.vistos.delete(this.vistos.values().next().value!);
        this.eventos.next(evento);
      }
      canal.ack(mensagem);
    } catch {
      canal.nack(mensagem, false, false);
      this.logger.warn('Evento inválido do chat descartado.');
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    clearInterval(this.limpezaTimer);
    this.pronto = false;
    await this.emExecucao;
    this.eventos.complete();
    await this.conexao?.close();
  }
}
