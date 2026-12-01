import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
  type MessageEvent,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  Between,
  DataSource,
  EntityManager,
  In,
  IsNull,
  LessThanOrEqual,
} from 'typeorm';
import { Observable } from 'rxjs';
import { detectarTipoImagem } from '../common/arquivo-imagem.js';
import { ParticipacaoEntity } from '../participacoes/entities/participacao.entity.js';
import { parAtualValido } from '../participacoes/vinculos-atuais.js';
import { ProgramaEntity } from '../programas/entities/programa.entity.js';
import { UsuarioEntity } from '../usuarios/entities/usuario.entity.js';
import { fotoPerfilOpcional } from '../storage/foto-perfil-opcional.js';
import { UsuariosService } from '../usuarios/usuarios.service.js';
import { matchingLiberado } from '../programas/etapas.js';
import { AzureBlobStorageService } from '../storage/azure-blob-storage.service.js';
import { MatchingVinculoEntity } from '../matching/entities/matching.entity.js';
import { MatchingGrupoEntity } from '../matching/entities/grupo.entity.js';
import { ChatEventsService } from './chat-events.service.js';
import {
  ChatEntity,
  ChatPeriodoEntity,
  ChatDestinatarioEntity,
  ChatImagemUploadEntity,
  MensagemChatEntity,
} from './entities/chat.entity.js';
import {
  avancarRevisao,
  criarConversasDoVinculo,
  membrosAtuais,
} from './chat.vinculos.js';
import {
  intervalosDoHistorico,
  mensagemNoHistorico,
} from './chat.historico.js';

type Contexto = Awaited<ReturnType<ChatService['contexto']>>;
type PerfilChat = {
  participacaoId: number;
  id: number;
  nome: string;
  email: string;
  papel: string;
  fotoUrl?: string | null;
};
type PerfilChatPendenteFoto = {
  perfil: PerfilChat;
  usuarioId: number | null;
};

// urlFotoPerfil é opcional: dublês de teste do envio de imagens não a têm, e
// sem ela os participantes saem sem foto.
type ChatImageStorage = Pick<
  AzureBlobStorageService,
  'enviar' | 'existe' | 'sasLeitura'
> &
  Partial<Pick<AzureBlobStorageService, 'urlFotoPerfil'>>;
type MensagemChatSerializada = {
  id: number;
  chatId: number;
  remetenteParticipacaoId: number;
  texto: string;
  imagemUrl: string | null;
  temImagem: boolean;
  remetenteNome: string | null;
  clientId: string | null;
  criadaEm: Date;
  estado: 'enviada' | 'entregue' | 'lida';
  recibos: { total: number; entregues: number; lidas: number };
};

const UUID_CLIENTE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function chaveImagemChat(
  chatId: number,
  clientId: string,
  hash: string,
  extensao: string,
) {
  return `chat/chats/${chatId}/${clientId}-${hash}.${extensao}`;
}

function chaveImagemChatLegada(
  chatId: number,
  participacaoId: number,
  clientId: string,
  hash: string,
  extensao: string,
) {
  return `chat/chats/${chatId}/${participacaoId}/${clientId}-${hash}.${extensao}`;
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    @InjectDataSource() private readonly dados: DataSource,
    @Optional()
    @Inject(AzureBlobStorageService)
    private readonly storage?: ChatImageStorage,
    @Optional()
    @Inject(ChatEventsService)
    private readonly eventos?: ChatEventsService,
    @Optional() private readonly usuarios?: UsuariosService,
  ) {}

  private exigirStorage(): ChatImageStorage {
    if (!this.storage)
      throw new ServiceUnavailableException(
        'Armazenamento de imagens do chat não está disponível.',
      );
    return this.storage;
  }

  private async contexto(
    manager: EntityManager,
    chatId: number,
    email: string,
  ) {
    const chat = await manager
      .getRepository(ChatEntity)
      .findOne({ where: { id: chatId, ativo: true } });
    if (!chat || !['privado', 'coletivo'].includes(chat.tipo))
      throw new NotFoundException('Conversa não encontrada.');
    const programa = await manager
      .getRepository(ProgramaEntity)
      .findOne({ where: { id: chat.programaId } });
    if (!programa) throw new NotFoundException('Conversa não encontrada.');
    const pessoas = await manager
      .getRepository(ParticipacaoEntity)
      .find({ where: { programa: programa.codigo } });
    const minhas = pessoas.filter(
      (p) =>
        p.usuarioId === email.trim().toLowerCase() &&
        ['aprovado', 'em_andamento', 'concluido'].includes(p.status),
    );
    const ids = minhas.map((p) => p.id);
    if (!ids.length) throw new NotFoundException('Conversa não encontrada.');
    const periodos = await manager.getRepository(ChatPeriodoEntity).find({
      where: { chatId, participacaoId: In(ids) },
      order: { id: 'ASC' },
    });
    if (!periodos.length)
      throw new NotFoundException('Conversa não encontrada.');
    const atuais = await membrosAtuais(manager, chat, programa);
    const idsAtuais = new Set(atuais.map((p) => p.id));
    const idsHistoricos =
      programa.etapaAtual === 'encerramento'
        ? new Set(
            (await membrosAtuais(manager, chat, programa, true)).map(
              (p) => p.id,
            ),
          )
        : idsAtuais;
    const abertos = periodos.filter(
      (p) => p.ateMensagemId == null && idsAtuais.has(p.participacaoId),
    );
    const podeEnviar = abertos.length > 0;
    // Intervalo aberto sem relação atual não autoriza histórico futuro em dados divergentes.
    const visiveis = periodos.filter(
      (p) =>
        p.ateMensagemId != null ||
        idsAtuais.has(p.participacaoId) ||
        idsHistoricos.has(p.participacaoId),
    );
    const intervalos = intervalosDoHistorico(visiveis);
    const minhaParticipacaoId =
      abertos[0]?.participacaoId ?? periodos[0].participacaoId;
    const motivoBloqueio = podeEnviar
      ? null
      : programa.etapaAtual === 'encerramento'
        ? 'O ciclo foi encerrado. Esta conversa está disponível para consulta.'
        : 'Sua participação nesta conversa foi encerrada. O histórico dos seus períodos foi preservado.';
    let participantes = atuais;
    if (!podeEnviar) {
      if (chat.tipo === 'privado') {
        const historicos = await manager
          .getRepository(ChatPeriodoEntity)
          .find({ where: { chatId } });
        participantes = pessoas.filter((p) =>
          historicos.some((h) => h.participacaoId === p.id),
        );
      } else participantes = [];
    }
    return {
      chat,
      programa,
      ids,
      minhaParticipacaoId,
      podeEnviar,
      motivoBloqueio,
      intervalos,
      periodosVisiveis: visiveis,
      atuais,
      participantes,
    };
  }

  private async comAcesso<T>(
    chatId: number,
    email: string,
    escrita: boolean,
    acao: (manager: EntityManager, contexto: Contexto) => Promise<T>,
  ) {
    const inicial = await this.dados
      .getRepository(ChatEntity)
      .findOne({ where: { id: chatId } });
    if (!inicial) throw new NotFoundException('Conversa não encontrada.');
    return this.dados.transaction(async (manager) => {
      // Mesma ordem do matching: programa primeiro. Todas as decisões são revalidadas dentro do lock.
      const programa = await manager
        .getRepository(ProgramaEntity)
        .createQueryBuilder('programa')
        .setLock(escrita ? 'pessimistic_write' : 'pessimistic_read')
        .where('programa.id = :id', { id: inicial.programaId })
        .getOne();
      if (!programa) throw new NotFoundException('Conversa não encontrada.');
      const contexto = await this.contexto(manager, chatId, email);
      return acao(manager, contexto);
    });
  }

  private acesso(c: Contexto) {
    return {
      recibosRevisao: c.chat.revisao ?? 0,
      minhaParticipacaoId: c.minhaParticipacaoId,
      minhasParticipacoesIds: c.ids,
      podeEnviar: c.podeEnviar,
      motivoBloqueio: c.motivoBloqueio,
      revisao: c.podeEnviar ? (c.chat.revisao ?? 0) : 0,
    };
  }

  private filtros(c: Contexto, antesDe?: number, depoisDe?: number) {
    return c.intervalos
      .map((p) => ({
        inicio: Math.max(p.inicio, (depoisDe ?? 0) + 1),
        fim: Math.min(p.fim, (antesDe ?? 2147483648) - 1),
      }))
      .filter((p) => p.inicio <= p.fim)
      .map((p) => ({ chatId: c.chat.id, id: Between(p.inicio, p.fim) }));
  }

  private async serializar(
    manager: EntityManager,
    mensagens: MensagemChatEntity[],
  ): Promise<MensagemChatSerializada[]> {
    if (!mensagens.length) return [];
    const estados = await this.estadosRecibos(
      manager,
      mensagens.map((m) => m.id),
    );
    return mensagens.map((m) => {
      const recibos = estados.get(m.id)!;
      let imagemUrl: string | null = null;
      if (m.imagemChave) {
        try {
          imagemUrl = this.exigirStorage().sasLeitura(
            'chat',
            m.imagemChave.slice('chat/'.length),
          ).url;
        } catch (erro) {
          this.logger.warn(
            `Não foi possível gerar link da imagem da mensagem ${m.id}: ${
              erro instanceof Error ? erro.message : String(erro)
            }`,
          );
        }
      }
      return {
        id: m.id,
        chatId: m.chatId,
        remetenteParticipacaoId: m.remetenteParticipacaoId,
        texto: m.texto,
        imagemUrl,
        temImagem: Boolean(m.imagemChave),
        remetenteNome: m.remetenteNome,
        clientId: m.clientId,
        criadaEm: m.criadaEm,
        estado: recibos.estado,
        recibos: recibos.recibos,
      };
    });
  }

  private async serializarUma(
    manager: EntityManager,
    mensagem: MensagemChatEntity,
  ): Promise<MensagemChatSerializada> {
    const [serializada] = await this.serializar(manager, [mensagem]);
    if (!serializada)
      throw new Error('A mensagem do chat não pôde ser serializada.');
    return serializada;
  }

  private async estadosRecibos(
    manager: EntityManager,
    mensagens: number[],
  ): Promise<
    Map<
      number,
      {
        estado: 'enviada' | 'entregue' | 'lida';
        recibos: { total: number; entregues: number; lidas: number };
      }
    >
  > {
    const destinatarios = await manager
      .getRepository(ChatDestinatarioEntity)
      .find({ where: { mensagemId: In(mensagens) } });
    const estados = new Map<
      number,
      {
        estado: 'enviada' | 'entregue' | 'lida';
        recibos: { total: number; entregues: number; lidas: number };
      }
    >();
    for (const id of mensagens) {
      const recibos = destinatarios.filter((r) => r.mensagemId === id);
      const lidas = recibos.filter((r) => r.lidaEm != null).length;
      const entregues = recibos.filter((r) => r.entregueEm != null).length;
      estados.set(id, {
        estado:
          recibos.length && lidas === recibos.length
            ? 'lida'
            : recibos.length && entregues === recibos.length
              ? 'entregue'
              : 'enviada',
        recibos: { total: recibos.length, entregues, lidas },
      });
    }
    return estados;
  }

  private async serializarRecibos(
    manager: EntityManager,
    mensagens: MensagemChatEntity[],
  ) {
    const estados = await this.estadosRecibos(
      manager,
      mensagens.map((m) => m.id),
    );
    return mensagens.map((mensagem) => ({
      id: mensagem.id,
      ...estados.get(mensagem.id)!,
    }));
  }

  private async verificarAcessoEventos(
    chatId: number,
    email: string,
    participacoesAutorizadas: number[],
  ) {
    const inicial = await this.dados
      .getRepository(ChatEntity)
      .findOne({ where: { id: chatId } });
    if (!inicial) throw new NotFoundException('Conversa não encontrada.');
    return this.dados.transaction(async (manager) => {
      const programa = await manager
        .getRepository(ProgramaEntity)
        .createQueryBuilder('programa')
        .setLock('pessimistic_read')
        .where('programa.id = :id', { id: inicial.programaId })
        .getOne();
      if (
        !programa ||
        !matchingLiberado(programa) ||
        programa.inscricoesAbertas
      )
        throw new NotFoundException('Conversa não encontrada.');
      const chat = await manager
        .getRepository(ChatEntity)
        .findOne({ where: { id: chatId, ativo: true } });
      if (
        !chat ||
        chat.programaId !== programa.id ||
        !['privado', 'coletivo'].includes(chat.tipo)
      )
        throw new NotFoundException('Conversa não encontrada.');

      const usuario = email.trim().toLowerCase();
      const minhas = await manager
        .getRepository(ParticipacaoEntity)
        .find({
          where: {
            id: In(participacoesAutorizadas),
            programa: programa.codigo,
            usuarioId: usuario,
            status: 'em_andamento',
          },
        });
      if (!minhas.length)
        throw new NotFoundException('Conversa não encontrada.');
      const idsMinhas = minhas.map((participacao) => participacao.id);
      let vinculos: MatchingVinculoEntity[];
      let grupo: MatchingGrupoEntity | null = null;
      const vinculosRepo = manager.getRepository(MatchingVinculoEntity);
      if (chat.tipo === 'privado' && chat.matchingVinculoId != null) {
        const vinculo = await vinculosRepo.findOne({
          where: {
            id: chat.matchingVinculoId,
            programaId: programa.id,
            ativo: true,
          },
        });
        vinculos = vinculo ? [vinculo] : [];
      } else if (chat.tipo === 'coletivo' && chat.grupoId != null) {
        grupo = await manager
          .getRepository(MatchingGrupoEntity)
          .findOne({ where: { id: chat.grupoId, programaId: programa.id } });
        vinculos = await vinculosRepo.find({
          where: [
            {
              grupoId: chat.grupoId,
              programaId: programa.id,
              ativo: true,
              padrinhoParticipacaoId: In(idsMinhas),
            },
            {
              grupoId: chat.grupoId,
              programaId: programa.id,
              ativo: true,
              apadrinhadoParticipacaoId: In(idsMinhas),
            },
          ],
        });
      } else {
        vinculos = [];
      }
      if (chat.tipo === 'coletivo' && !grupo)
        throw new NotFoundException('Conversa não encontrada.');
      if (!vinculos.length)
        throw new NotFoundException('Conversa não encontrada.');

      const idsVinculados = [
        ...new Set(
          vinculos.flatMap((vinculo) => [
            vinculo.padrinhoParticipacaoId,
            vinculo.apadrinhadoParticipacaoId,
          ]),
        ),
      ];
      const pessoas = await manager
        .getRepository(ParticipacaoEntity)
        .find({
          where: { id: In(idsVinculados), programa: programa.codigo },
        });
      const porId = new Map(pessoas.map((pessoa) => [pessoa.id, pessoa]));
      const vinculadosValidos = vinculos.filter(
        (vinculo) =>
          parAtualValido(
            vinculo,
            porId.get(vinculo.padrinhoParticipacaoId),
            porId.get(vinculo.apadrinhadoParticipacaoId),
            programa,
          ) &&
          (chat.tipo !== 'coletivo' ||
            grupo?.padrinhoParticipacaoId ===
              vinculo.padrinhoParticipacaoId),
      );
      const idsAtuaisDoUsuario = new Set(
        vinculadosValidos.flatMap((vinculo) => [
          vinculo.padrinhoParticipacaoId,
          vinculo.apadrinhadoParticipacaoId,
        ]),
      );
      const periodos = await manager.getRepository(ChatPeriodoEntity).find({
        where: {
          chatId,
          participacaoId: In(idsMinhas.filter((id) => idsAtuaisDoUsuario.has(id))),
          ateMensagemId: IsNull(),
        },
      });
      if (!periodos.length)
        throw new NotFoundException('Conversa não encontrada.');
      return {
        revisao: chat.revisao ?? 0,
        podeEnviar: true,
        motivoBloqueio: null,
      };
    });
  }

  private async registrarRecebimento(
    manager: EntityManager,
    c: Contexto,
    mensagens?: number[],
  ) {
    if (mensagens && !mensagens.length) return;
    const repo = manager.getRepository(ChatDestinatarioEntity);
    const filtros = c.periodosVisiveis.flatMap((periodo) => {
      const inicio = periodo.aposMensagemId + 1;
      const fim = periodo.ateMensagemId ?? 2147483647;
      const ids = mensagens?.filter((id) => id >= inicio && id <= fim);
      if (mensagens && !ids?.length) return [];
      return [
        {
          chatId: c.chat.id,
          participacaoId: periodo.participacaoId,
          mensagemId: mensagens ? In(ids!) : Between(inicio, fim),
          ...(mensagens
            ? { lidaEm: IsNull() }
            : { entregueEm: IsNull() }),
        },
      ];
    });
    if (!filtros.length) return;
    const recibos = await repo.find({
      where: filtros,
      order: { id: 'ASC' },
    });
    const alterados: number[] = [];
    for (const recibo of recibos) {
      if (!recibo.entregueEm || (mensagens && !recibo.lidaEm)) {
        // Atualizações condicionais preservam uma leitura confirmada por outra sessão.
        const entrega = await repo.update(
          { id: recibo.id, entregueEm: IsNull() },
          { entregueEm: new Date() },
        );
        const leitura = mensagens
          ? await repo.update(
              { id: recibo.id, lidaEm: IsNull() },
              { lidaEm: new Date() },
            )
          : null;
        if ((entrega.affected ?? 0) + (leitura?.affected ?? 0) > 0)
          alterados.push(recibo.id);
      }
    }
    if (alterados.length) {
      c.chat.revisao = await avancarRevisao(manager, c.chat.id);
      await repo.update({ id: In(alterados) }, { revisao: c.chat.revisao });
    }
  }

  async listar(email: string, codigo?: string) {
    const pessoas = await this.dados.getRepository(ParticipacaoEntity).find({
      where: {
        usuarioId: email.trim().toLowerCase(),
        ...(codigo ? { programa: codigo } : {}),
      },
    });
    if (!pessoas.length) return [];
    const periodos = await this.dados
      .getRepository(ChatPeriodoEntity)
      .find({ where: { participacaoId: In(pessoas.map((p) => p.id)) } });
    const ids = [...new Set(periodos.map((p) => p.chatId))];
    const resultado = [];
    for (const id of ids) {
      try {
        resultado.push(await this.resumo(id, email));
      } catch (erro) {
        if (!(erro instanceof NotFoundException)) throw erro;
      }
    }
    return resultado.sort(
      (a, b) =>
        new Date(b.atualizadoEm).getTime() -
          new Date(a.atualizadoEm).getTime() || b.id - a.id,
    );
  }

  private async resumo(chatId: number, email: string) {
    const resumo = await this.comAcesso(chatId, email, false, async (manager, c) => {
      const where = this.filtros(c);
      const ultima = where.length
        ? await manager
            .getRepository(MensagemChatEntity)
            .findOne({ where, order: { id: 'DESC' } })
        : null;
      await this.registrarRecebimento(manager, c);
      const recibos = await manager.getRepository(ChatDestinatarioEntity).find({
        where: c.periodosVisiveis.map((periodo) => ({
          chatId,
          participacaoId: periodo.participacaoId,
          mensagemId: Between(
            periodo.aposMensagemId + 1,
            periodo.ateMensagemId ?? 2147483647,
          ),
          lidaEm: IsNull(),
        })),
      });
      return {
        id: chatId,
        programaId: c.programa.id,
        programa: c.programa.codigo,
        tipo: c.chat.tipo,
        grupoId: c.chat.grupoId,
        matchingVinculoId: c.chat.matchingVinculoId,
        titulo: c.chat.titulo,
        atualizadoEm: ultima?.criadaEm ?? c.chat.criadoEm,
        participantes: await this.perfis(c, manager),
        ultimaMensagem: ultima
          ? await this.serializarUma(manager, ultima)
          : null,
        naoLidas: new Set(
          recibos
            .filter((r) => mensagemNoHistorico(r.mensagemId, c.intervalos))
            .map((r) => r.mensagemId),
        ).size,
        ...this.acesso(c),
      };
    });
    return {
      ...resumo,
      participantes: await this.fotosDosPerfis(resumo.participantes),
    };
  }

  private async perfis(
    c: Contexto,
    manager: EntityManager,
  ): Promise<PerfilChatPendenteFoto[]> {
    const usuarios =
      this.usuarios && this.storage?.urlFotoPerfil && c.participantes.length
        ? await manager.getRepository(UsuarioEntity).find({
            where: {
              email: In([
                ...new Set(
                  c.participantes.map((p) =>
                    UsuariosService.normalizarEmail(p.usuarioId),
                  ),
                ),
              ]),
            },
            select: { id: true, email: true },
          })
        : [];
    const porEmail = new Map(
      usuarios.map((usuario) => [
        UsuariosService.normalizarEmail(usuario.email),
        usuario,
      ]),
    );
    return Promise.all(
      c.participantes.map(async (p) => {
        return {
          perfil: {
            participacaoId: p.id,
            id: p.id,
            nome: p.respostas?.nome?.trim() || p.usuarioId,
            email: p.usuarioId,
            papel: p.papel,
          },
          usuarioId:
            this.usuarios && this.storage?.urlFotoPerfil
              ? (porEmail.get(
                  UsuariosService.normalizarEmail(p.usuarioId),
                )?.id ?? null)
              : null,
        };
      }),
    );
  }

  private async fotosDosPerfis(
    perfis: PerfilChatPendenteFoto[],
  ): Promise<PerfilChat[]> {
    return Promise.all(
      perfis.map(async ({ perfil, usuarioId }) => {
        const storage = this.storage;
        if (!storage?.urlFotoPerfil || usuarioId === null) return perfil;
        return {
          ...perfil,
          fotoUrl: await fotoPerfilOpcional(
            { urlFotoPerfil: (id) => storage.urlFotoPerfil!(id) },
            usuarioId,
          ),
        };
      }),
    );
  }

  async listarMensagens(
    chatId: number,
    email: string,
    antesDe?: number,
    depoisDe?: number,
  ) {
    if (
      (antesDe !== undefined &&
        (!Number.isSafeInteger(antesDe) || antesDe < 1)) ||
      (depoisDe !== undefined &&
        (!Number.isSafeInteger(depoisDe) || depoisDe < 0)) ||
      (antesDe !== undefined && depoisDe !== undefined)
    )
      throw new BadRequestException('Cursor de mensagem inválido.');
    return this.comAcesso(chatId, email, false, async (manager, c) => {
      const where = this.filtros(c, antesDe, depoisDe);
      const resultados = where.length
        ? await manager.getRepository(MensagemChatEntity).find({
            where,
            order: { id: depoisDe !== undefined ? 'ASC' : 'DESC' },
            take: 51,
          })
        : [];
      const pagina = resultados.slice(0, 50);
      if (depoisDe === undefined) pagina.reverse();
      await this.registrarRecebimento(
        manager,
        c,
        pagina.map((m) => m.id),
      );
      return {
        mensagens: await this.serializar(manager, pagina),
        temMais: resultados.length > 50,
        ...this.acesso(c),
      };
    });
  }

  /** Delta de estado, sem baixar novamente o texto das mensagens já carregadas. */
  async listarRecibos(
    chatId: number,
    email: string,
    depoisDaRevisao: number,
    ateMensagemId: number,
  ) {
    if (
      !Number.isSafeInteger(depoisDaRevisao) ||
      depoisDaRevisao < 0 ||
      !Number.isSafeInteger(ateMensagemId) ||
      ateMensagemId < 1
    )
      throw new BadRequestException('Cursor de recibos inválido.');
    return this.comAcesso(chatId, email, false, async (manager, c) => {
      const revisao = c.chat.revisao ?? 0;
      const alterados =
        depoisDaRevisao < revisao
          ? await manager.getRepository(ChatDestinatarioEntity).find({
              where: {
                chatId,
                revisao: Between(depoisDaRevisao + 1, revisao),
                mensagemId: LessThanOrEqual(ateMensagemId),
              },
            })
          : [];
      const ids = [
        ...new Set(
          alterados
            .filter(
              (r) =>
                r.revisao <= revisao &&
                r.mensagemId <= ateMensagemId &&
                mensagemNoHistorico(r.mensagemId, c.intervalos),
            )
            .map((r) => r.mensagemId),
        ),
      ];
      const mensagens = ids.length
        ? await manager
            .getRepository(MensagemChatEntity)
            .find({ where: { chatId, id: In(ids) } })
        : [];
      const estados = await this.serializarRecibos(manager, mensagens);
      return {
        recibos: estados.map(({ id, estado, recibos }) => ({
          id,
          estado,
          recibos,
        })),
        ...this.acesso(c),
      };
    });
  }

  async renovarImagem(chatId: number, mensagemId: number, email: string) {
    if (!Number.isSafeInteger(mensagemId) || mensagemId < 1)
      throw new BadRequestException('Identificador de mensagem inválido.');
    const { nome, storage, sas } = await this.comAcesso(
      chatId,
      email,
      false,
      async (manager, c) => {
        const mensagem = await manager
          .getRepository(MensagemChatEntity)
          .findOne({ where: { id: mensagemId, chatId } });
        if (
          !mensagem?.imagemChave ||
          !mensagemNoHistorico(mensagem.id, c.intervalos)
        )
          throw new GoneException('Esta imagem não está mais disponível.');
        const nome = mensagem.imagemChave.slice('chat/'.length);
        const storage = this.exigirStorage();
        return { nome, storage, sas: storage.sasLeitura('chat', nome) };
      },
    );
    const existe = await storage.existe('chat', nome).catch((erro: unknown) => {
      if (erro instanceof NotFoundException) return false;
      throw erro;
    });
    if (!existe) throw new GoneException('Esta imagem não está mais disponível.');
    return { imagemUrl: sas.url, expiraEm: sas.expiraEm };
  }

  async enviarMensagem(
    chatId: number,
    email: string,
    texto: string,
    clientId?: string,
  ) {
    if (
      typeof texto !== 'string' ||
      !texto.trim() ||
      texto.trim().length > 4000
    )
      throw new BadRequestException(
        'Escreva uma mensagem de até 4000 caracteres.',
      );
    if (clientId !== undefined && !UUID_CLIENTE.test(clientId))
      throw new BadRequestException('Identificador de mensagem inválido.');
    return this.comAcesso(chatId, email, true, async (manager, c) => {
      const repo = manager.getRepository(MensagemChatEntity);
      if (clientId) {
        const anterior = await repo.findOne({
          where: { chatId, remetenteParticipacaoId: In(c.ids), clientId },
        });
        if (anterior) {
          if (anterior.texto !== texto.trim())
            throw new ConflictException(
              {
                message: 'O identificador já foi usado para outra mensagem.',
                motivo: 'chat-idempotency-conflict',
              },
            );
          if (!mensagemNoHistorico(anterior.id, c.intervalos))
            throw new NotFoundException('Mensagem não encontrada.');
          return this.serializarUma(manager, anterior);
        }
      }
      if (!c.podeEnviar)
        throw new ConflictException({
          message: c.motivoBloqueio!,
          motivo: 'chat-access-blocked',
        });
      const mensagem = await repo.save(
        repo.create({
          chatId,
          remetenteParticipacaoId: c.minhaParticipacaoId,
          texto: texto.trim(),
          remetenteNome: (
            c.atuais.find((p) => p.id === c.minhaParticipacaoId)?.respostas
              ?.nome || email
          ).slice(0, 160),
          clientId: clientId ?? randomUUID(),
          criadaEm: new Date(),
          estado: 'enviada',
          entregueEm: null,
          lidaEm: null,
        }),
      );
      const repoRecibos = manager.getRepository(ChatDestinatarioEntity);
      const destinatarios = c.atuais.filter(
        (p) => p.id !== c.minhaParticipacaoId,
      );
      if (destinatarios.length)
        await repoRecibos.save(
          destinatarios.map((p) =>
            repoRecibos.create({
              chatId,
              mensagemId: mensagem.id,
              participacaoId: p.id,
              entregueEm: null,
              lidaEm: null,
            }),
          ),
        );
      await manager
        .getRepository(ChatEntity)
        .update({ id: chatId }, { atualizadoEm: new Date() });
      c.chat.revisao = await avancarRevisao(manager, chatId);
      if (destinatarios.length)
        await repoRecibos.update(
          { mensagemId: mensagem.id },
          { revisao: c.chat.revisao },
        );
      return this.serializarUma(manager, mensagem);
    });
  }

  async enviarImagem(
    chatId: number,
    email: string,
    arquivo: Buffer | undefined,
    clientId?: string,
  ): Promise<MensagemChatSerializada> {
    if (!arquivo?.length || arquivo.length > 5 * 1024 * 1024)
      throw new BadRequestException('Envie uma imagem de até 5 MB.');
    const tipo = detectarTipoImagem(arquivo);
    if (!tipo)
      throw new BadRequestException('Envie uma imagem PNG, JPEG ou WebP.');
    const extensao =
      tipo === 'image/png' ? 'png' : tipo === 'image/jpeg' ? 'jpg' : 'webp';
    if (clientId !== undefined && !UUID_CLIENTE.test(clientId))
      throw new BadRequestException('Identificador de mensagem inválido.');
    const idempotencia = clientId ?? randomUUID();
    const hash = createHash('sha256').update(arquivo).digest('hex');
    const storage = this.exigirStorage();

    const preparacao = await this.comAcesso(
      chatId,
      email,
      true,
      async (manager, contexto) => {
        const repo = manager.getRepository(MensagemChatEntity);
        const anterior = await repo.findOne({
          where: {
            chatId,
            remetenteParticipacaoId: In(contexto.ids),
            clientId: idempotencia,
          },
        });
        if (anterior) {
          const chaveEstavel = chaveImagemChat(
            chatId,
            idempotencia,
            hash,
            extensao,
          );
          const chaveAnterior = chaveImagemChatLegada(
            chatId,
            anterior.remetenteParticipacaoId,
            idempotencia,
            hash,
            extensao,
          );
          if (
            anterior.imagemChave !== chaveEstavel &&
            anterior.imagemChave !== chaveAnterior
          )
            throw new ConflictException({
              message: 'O identificador já foi usado para outra imagem.',
              motivo: 'chat-idempotency-conflict',
            });
          if (!mensagemNoHistorico(anterior.id, contexto.intervalos))
            throw new GoneException('Esta imagem não está mais disponível.');
          return {
            tipo: 'existente' as const,
            mensagem: await this.serializarUma(manager, anterior),
          };
        }
        if (!contexto.podeEnviar)
          throw new ConflictException({
            message: contexto.motivoBloqueio!,
            motivo: 'chat-access-blocked',
          });
        return {
          tipo: 'novo' as const,
          nome: `chats/${chatId}/${idempotencia}-${hash}.${extensao}`,
        };
      },
    );
    if (preparacao.tipo === 'existente') return preparacao.mensagem;

    const nome = preparacao.nome;
    const chave = `chat/${nome}`;
    await this.dados
      .getRepository(ChatImagemUploadEntity)
      .upsert({ imagemChave: chave, atualizadoEm: new Date() }, ['imagemChave']);
    let renovando = false;
    const renovarReserva = setInterval(() => {
      if (renovando) return;
      renovando = true;
      void this.dados
        .getRepository(ChatImagemUploadEntity)
        .update({ imagemChave: chave }, { atualizadoEm: new Date() })
        .then((resultado) => {
          if (!resultado.affected)
            this.logger.warn('A reserva temporária de uma imagem do chat expirou.');
        })
        .catch((erro: unknown) => {
          this.logger.warn(
            `Não foi possível renovar uma reserva temporária de imagem: ${
              erro instanceof Error ? erro.message : String(erro)
            }`,
          );
        })
        .finally(() => {
          renovando = false;
        });
    }, 5 * 60 * 1000);
    renovarReserva.unref();
    try {
      try {
        await storage.enviar('chat', nome, arquivo, tipo, {
          cacheControl: 'private, no-store',
        });
      } catch (erro) {
        // A chave inclui o SHA-256 dos bytes: uma tentativa anterior ou
        // concorrente pode ter salvo o mesmo blob antes de confirmar a mensagem.
        if (
          !(erro instanceof ConflictException) ||
          !(await storage.existe('chat', nome))
        )
          throw erro;
      }
      return await this.comAcesso(chatId, email, true, async (manager, c) => {
        const reservas = manager.getRepository(ChatImagemUploadEntity);
        const reserva = await reservas.findOne({
          where: { imagemChave: chave },
          lock: { mode: 'pessimistic_write' },
        });
        const repoMensagens = manager.getRepository(MensagemChatEntity);
        const anterior = await repoMensagens.findOne({
          where: {
            chatId,
            remetenteParticipacaoId: In(c.ids),
            clientId: idempotencia,
          },
        });
        if (anterior) {
          const chaveLegada = chaveImagemChatLegada(
            chatId,
            anterior.remetenteParticipacaoId,
            idempotencia,
            hash,
            extensao,
          );
          if (
            anterior.imagemChave !== chave &&
            anterior.imagemChave !== chaveLegada
          )
            throw new ConflictException({
              message: 'O identificador já foi usado para outra imagem.',
              motivo: 'chat-idempotency-conflict',
            });
          if (!mensagemNoHistorico(anterior.id, c.intervalos))
            throw new GoneException('Esta imagem não está mais disponível.');
          if (reserva) await reservas.delete({ imagemChave: chave });
          return this.serializarUma(manager, anterior);
        }
        if (!reserva)
          throw new ConflictException(
            'A reserva da imagem expirou. Envie a imagem novamente.',
          );
        if (!c.podeEnviar)
          throw new ConflictException({
            message: c.motivoBloqueio!,
            motivo: 'chat-access-blocked',
          });
        const mensagem = await repoMensagens.save(
          repoMensagens.create({
            chatId,
            remetenteParticipacaoId: c.minhaParticipacaoId,
            texto: 'Imagem',
            imagemChave: chave,
            remetenteNome: (
              c.atuais.find((p) => p.id === c.minhaParticipacaoId)?.respostas
                ?.nome || email
            ).slice(0, 160),
            clientId: idempotencia,
            criadaEm: new Date(),
            estado: 'enviada',
            entregueEm: null,
            lidaEm: null,
          }),
        );
        const destinatarios = c.atuais.filter(
          (p) => p.id !== c.minhaParticipacaoId,
        );
        const recibos = manager.getRepository(ChatDestinatarioEntity);
        if (destinatarios.length)
          await recibos.save(
            destinatarios.map((p) =>
              recibos.create({
                chatId,
                mensagemId: mensagem.id,
                participacaoId: p.id,
                entregueEm: null,
                lidaEm: null,
              }),
            ),
          );
        await manager
          .getRepository(ChatEntity)
          .update({ id: chatId }, { atualizadoEm: new Date() });
        c.chat.revisao = await avancarRevisao(manager, chatId);
        if (destinatarios.length)
          await recibos.update(
            { mensagemId: mensagem.id },
            { revisao: c.chat.revisao },
          );
        const serializada = await this.serializarUma(manager, mensagem);
        await reservas.delete({ imagemChave: chave });
        return serializada;
      });
    } catch (erro) {
      let erroFinal = erro;
      if (this.ehDuplicidadeClientId(erro)) {
        try {
          const existente = await this.comAcesso(
            chatId,
            email,
            false,
            async (manager, contexto) => {
              const anterior = await manager
                .getRepository(MensagemChatEntity)
                .findOne({
                  where: {
                    chatId,
                    remetenteParticipacaoId: In(contexto.ids),
                    clientId: idempotencia,
                  },
                });
              if (!anterior) return null;
              const chaveLegada = chaveImagemChatLegada(
                chatId,
                anterior.remetenteParticipacaoId,
                idempotencia,
                hash,
                extensao,
              );
              if (
                anterior.imagemChave !== chave &&
                anterior.imagemChave !== chaveLegada
              )
                throw new ConflictException({
                  message: 'O identificador já foi usado para outra imagem.',
                  motivo: 'chat-idempotency-conflict',
                });
              if (!mensagemNoHistorico(anterior.id, contexto.intervalos))
                throw new GoneException('Esta imagem não está mais disponível.');
              await manager
                .getRepository(ChatImagemUploadEntity)
                .delete({ imagemChave: chave });
              return this.serializarUma(manager, anterior);
            },
          );
          if (existente) return existente;
        } catch (falhaRecuperacao) {
          erroFinal = falhaRecuperacao;
        }
      }
      this.logger.warn(
        `Imagem do chat ${chatId} preservada após falha para evitar remover um upload concorrente.`,
      );
      throw erroFinal;
    } finally {
      clearInterval(renovarReserva);
    }
  }

  private ehDuplicidadeClientId(erro: unknown): boolean {
    if (!erro || typeof erro !== 'object') return false;
    const causa = erro as {
      code?: unknown;
      constraint?: unknown;
      driverError?: { code?: unknown; constraint?: unknown };
    };
    const codigo = causa.driverError?.code ?? causa.code;
    const constraint = causa.driverError?.constraint ?? causa.constraint;
    return codigo === '23505' && constraint === 'uq_chat_mensagem_cliente';
  }

  private ehViolacaoUnica(erro: unknown): boolean {
    if (!erro || typeof erro !== 'object') return false;
    const causa = erro as {
      code?: unknown;
      driverError?: { code?: unknown };
    };
    return (causa.driverError?.code ?? causa.code) === '23505';
  }

  async observarMensagens(
    chatId: number,
    email: string,
    expiraEm: number,
    revalidarSessao?: () => Promise<unknown>,
  ) {
    await revalidarSessao?.();
    let limite: ReturnType<typeof setTimeout> | undefined;
    const idsAutorizados = await Promise.race([
      this.comAcesso(
        chatId,
        email,
        false,
        async (_manager, contexto) => contexto.ids,
      ),
      new Promise<never>((_, rejeitar) => {
        limite = setTimeout(
          () =>
            rejeitar(
              new ServiceUnavailableException(
                'A abertura da atualização do chat excedeu o tempo limite.',
              ),
            ),
          10_000,
        );
      }),
    ]).finally(() => {
      if (limite) clearTimeout(limite);
    });
    return new Observable<MessageEvent>((assinante) => {
      let ocupado = false,
        terminado = false,
        repetir = false,
        revisao: number | undefined;
      let ultimoHeartbeat = Date.now();
      const consultar = async () => {
        if (terminado) return;
        if (ocupado) {
          repetir = true;
          return;
        }
        if (Date.now() >= expiraEm) {
          terminado = true;
          assinante.complete();
          return;
        }
        ocupado = true;
        try {
          const acesso = await this.verificarAcessoEventos(
            chatId,
            email,
            idsAutorizados,
          ).catch((erro: unknown) => {
            if (!(erro instanceof NotFoundException)) throw erro;
            // A perda do vínculo ativo ainda pode permitir consultar o histórico.
            return this.comAcesso(chatId, email, false, async (_manager, c) =>
              this.acesso(c),
            );
          });
          await revalidarSessao?.();
          if (terminado || Date.now() >= expiraEm) return;
          if (!acesso.podeEnviar) {
            assinante.next({
              type: 'chat.access',
              data: {
                chatId,
                podeEnviar: false,
                motivoBloqueio: acesso.motivoBloqueio,
              },
            });
            terminado = true;
            assinante.complete();
          } else if (revisao !== acesso.revisao) {
            assinante.next({
              id: String(acesso.revisao),
              type: revisao === undefined ? 'chat.ready' : 'chat.changed',
              data: { chatId, revisao: acesso.revisao },
            });
            revisao = acesso.revisao;
          } else if (Date.now() - ultimoHeartbeat >= 15000) {
            assinante.next({ type: 'chat.heartbeat', data: { chatId } });
            ultimoHeartbeat = Date.now();
          }
        } catch (erro) {
          if (!terminado) {
            if (erro instanceof NotFoundException || erro instanceof UnauthorizedException) {
              assinante.next({
                type: 'chat.access',
                data: { chatId, revogado: true },
              });
              terminado = true;
              assinante.complete();
            } else {
              terminado = true;
              assinante.error(erro);
            }
          }
        } finally {
          ocupado = false;
          if (repetir && !terminado) {
            repetir = false;
            void consultar();
          }
        }
      };
      const assinatura = this.eventos
        ?.observar(chatId)
        .subscribe(() => void consultar());
      void consultar();
      let timer: ReturnType<typeof setTimeout>;
      const agendarConsulta = () => {
        const intervalo = !revalidarSessao && this.eventos?.conectado() ? 15000 : 2000;
        timer = setTimeout(() => {
          void consultar();
          agendarConsulta();
        }, intervalo);
      };
      agendarConsulta();
      const expirar = setTimeout(
        () => {
          terminado = true;
          assinante.complete();
        },
        Math.max(0, expiraEm - Date.now()),
      );
      return () => {
        terminado = true;
        clearTimeout(timer);
        clearTimeout(expirar);
        assinatura?.unsubscribe();
      };
    });
  }

  async buscarParticipantes(chatId: number, email: string) {
    const perfis = await this.comAcesso(
      chatId,
      email,
      false,
      async (manager, c) => this.perfis(c, manager),
    );
    return this.fotosDosPerfis(perfis);
  }

  async criarParaVinculo(
    manager: EntityManager,
    vinculoId: number,
  ): Promise<ChatEntity> {
    return ChatService.criarParaVinculoNaTransacao(manager, vinculoId);
  }
  static async criarParaVinculoNaTransacao(
    manager: EntityManager,
    vinculoId: number,
  ) {
    return criarConversasDoVinculo(manager, vinculoId);
  }
}
