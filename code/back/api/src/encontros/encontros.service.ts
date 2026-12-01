import { randomUUID } from 'node:crypto';
import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { schemaUsuarios } from '../gamificacao/gamificacao.js';
import { CHECKIN_ANTECEDENCIA_MIN } from '../gamificacao/missoes/missoes.js';
import { SCHEMA_MAPA } from '../mapa/postgis.js';
import {
  type NovaNotificacao,
  notificacaoConviteEncontro,
  notificacaoEncontroAlterado,
  notificacaoEncontroCancelado,
  notificacaoEncontroEditado,
} from '../notificacoes/notificacoes.js';
import { NotificacoesService } from '../notificacoes/notificacoes.service.js';
import { ParticipacoesService } from '../participacoes/participacoes.service.js';
import type {
  CriarEncontroDto,
  EditarEncontroDto,
  ResponderConviteDto,
} from './encontros.dto.js';
import {
  type ConviteDto,
  DURACAO_ENCONTRO_MAX_HORAS,
  type EncontroDto,
  encontroEncerrado,
  fimDoCheckin,
  periodoNoCiclo,
  type EstadoEncontroDto,
  ID_ENCONTRO,
  type RespostaConvite,
  versaoDaAgenda,
  type TipoAlteracaoEncontro,
  recusa,
  sqlContagemDeRemarcacoes,
  sqlCorteDoHistorico,
  sqlOcorrenciaVisivel,
  sqlVinculadoAoOrganizador,
  type StatusEncontro,
  TRAVA_AGENDA_ORGANIZADOR,
  travarProgramaDoEncontro,
} from './encontros.js';

const m = `"${SCHEMA_MAPA}"`;

const ESTADO_DO_ENCONTRO =
  `jsonb_build_object('inicio', e."inicio", 'fim', e."fim", 'pucstopId', e."pucstop_id", ` +
  `'local', e."local_nome", 'descricao', e."descricao")`;

function sqlOrganizadorAtivo(u: string): string {
  return `EXISTS (
    SELECT 1 FROM ${u}."usuarios" up
    JOIN ${u}."participacoes" pp ON lower(pp."usuario_id") = lower(up."email")
    JOIN ${u}."programas" pg ON pg."codigo" = pp."programa"
    JOIN ${u}."matching_vinculos" mv ON mv."programa_id" = pg."id"
      AND mv."padrinho_participacao_id" = pp."id" AND mv."ativo"
    JOIN ${u}."participacoes" pa ON pa."id" = mv."apadrinhado_participacao_id"
    WHERE up."id" = e."organizador_id" AND pp."programa" = e."programa"
      AND pg."etapa_atual" <> 'encerramento'
      AND pp."papel" = 'padrinho' AND pp."status" = 'em_andamento' AND pp."termino_em" IS NULL
      AND pa."programa" = pg."codigo" AND pa."papel" = 'apadrinhado'
      AND pa."status" = 'em_andamento' AND pa."termino_em" IS NULL
  )`;
}

function paraIso(valor: string): string {
  return new Date(valor).toISOString();
}

function estadoDto(estado: EstadoSalvo): EstadoEncontroDto {
  return {
    inicio: paraIso(estado.inicio),
    fim: paraIso(estado.fim),
    local: { pucstopId: estado.pucstopId, nome: estado.local },
    descricao: estado.descricao,
  };
}

interface LinhaEncontro {
  id: string;
  programa: string;
  organizador_id: number;
  organizador_nome: string;
  organizador_presenca: Date | null;
  organizador_ativo: boolean;
  pucstop_id: string;
  pucstop_nome: string;
  pucstop_ativo: boolean;
  pucstop_anterior_ativo: boolean | null;
  inicio: Date;
  fim: Date;
  descricao: string | null;
  status: StatusEncontro;
  cancelado_em: Date | null;
  realizado: boolean;
  /** Quem consulta ainda é apadrinhado vinculado ao organizador. */
  vinculado: boolean;
  convites: ConviteDto[];
  historico: LinhaAlteracao[];
}

interface EncontroSobreposto {
  id: string;
  pucstop_id: string;
  inicio: Date;
  fim: Date;
  descricao: string | null;
  convidados: number[];
}

interface EstadoSalvo {
  inicio: string;
  fim: string;
  pucstopId: string;
  local: string;
  descricao: string | null;
}

interface LinhaAlteracao {
  tipo: TipoAlteracaoEncontro;
  autorId: number;
  autorNome: string;
  em: string;
  aposVinculo: boolean;
  anterior: EstadoSalvo;
  novo: EstadoSalvo | null;
  respostasAnteriores: Array<{
    usuarioId: number;
    nome: string;
    resposta: RespostaConvite;
    respondidoEm: string | null;
  }>;
}

interface EncontroTravado {
  id: string;
  programa: string;
  organizador_id: number;
  pucstop_id: string;
  inicio: Date;
  fim: Date;
  descricao: string | null;
  status: StatusEncontro;
}

@Injectable()
export class EncontrosService {
  private readonly logger = new Logger('Encontros');

  constructor(
    private readonly dataSource: DataSource,
    @Optional() private readonly notificacoes?: NotificacoesService,
  ) {}

  private get u(): string {
    return schemaUsuarios(this.dataSource);
  }

  private selecao(): string {
    const u = this.u;
    return (
      `SELECT e."id", e."programa", e."organizador_id", e."pucstop_id", e."inicio", e."fim", ` +
      `e."descricao", e."status", e."cancelado_em", ` +
      `uo."nome" AS "organizador_nome", ` +
      `CASE WHEN ${sqlOcorrenciaVisivel('po."confirmado_em"')} THEN po."confirmado_em" END AS "organizador_presenca", ` +
      `(e."organizador_id" = $1 AND ${sqlOrganizadorAtivo(u)}) AS "organizador_ativo", ` +
      `e."local_nome" AS "pucstop_nome", ps."ativo" AS "pucstop_ativo", ` +
      `limite."pucstop_ativo" AS "pucstop_anterior_ativo", ` +
      `(r."encontro_id" IS NOT NULL AND COALESCE(${sqlOcorrenciaVisivel('r."realizado_em"')}, false)) AS "realizado", ` +
      `COALESCE(vinculo."ativo", false) AS "vinculado", ` +
      `(SELECT COALESCE(jsonb_agg(jsonb_build_object(` +
      `'usuarioId', uc."id", 'nome', uc."nome", 'resposta', c."resposta", ` +
      // Presença de apadrinhado sem código, que ainda não contou, não aparece
      // como presente: ele pode (e precisa) confirmar de novo com o código.
      `'respondidoEm', c."respondido_em", 'presenteEm', ` +
      `CASE WHEN (pc."confirmada_por_codigo" OR pc."contabilizada_em" IS NOT NULL) ` +
      `AND ${sqlOcorrenciaVisivel('pc."confirmado_em"')} THEN pc."confirmado_em" END` +
      `) ORDER BY uc."nome"), '[]'::jsonb) ` +
      `FROM ${u}."encontro_convites" c ` +
      `JOIN ${u}."usuarios" uc ON uc."id" = c."apadrinhado_id" ` +
      `LEFT JOIN ${u}."encontro_presencas" pc ON pc."encontro_id" = c."encontro_id" ` +
      `AND pc."usuario_id" = c."apadrinhado_id" ` +
      `WHERE c."encontro_id" = e."id") AS "convites", ` +
      `(SELECT COALESCE(jsonb_agg(jsonb_build_object(` +
      `'tipo', a."tipo", 'autorId', a."autor_id", 'autorNome', ua."nome", 'em', a."criado_em", ` +
      `'anterior', a."anterior", 'novo', a."novo", 'respostasAnteriores', a."respostas_anteriores", ` +
      `'aposVinculo', COALESCE(a."id" >= limite."primeira_alteracao", false)` +
      `) ORDER BY a."id"), '[]'::jsonb) ` +
      `FROM ${u}."encontro_alteracoes" a ` +
      `JOIN ${u}."usuarios" ua ON ua."id" = a."autor_id" ` +
      `WHERE a."encontro_id" = e."id") AS "historico" ` +
      `FROM ${u}."encontros" e ` +
      `JOIN ${u}."usuarios" uo ON uo."id" = e."organizador_id" ` +
      `JOIN ${m}."pucstops" ps ON ps."id" = e."pucstop_id" ` +
      `LEFT JOIN ${u}."encontro_realizacoes" r ON r."encontro_id" = e."id" ` +
      `LEFT JOIN ${u}."encontro_presencas" po ON po."encontro_id" = e."id" ` +
      `AND po."usuario_id" = e."organizador_id" ` +
      `LEFT JOIN ${u}."encontro_convites" meu ON meu."encontro_id" = e."id" AND meu."apadrinhado_id" = $1 ` +
      sqlCorteDoHistorico(u) +
      // A trava do encontro ordena os IDs. Também esconde edições antigas
      // gravadas fora da ordem dos timestamps de início das transações.
      `LEFT JOIN LATERAL (SELECT a."id" AS "primeira_alteracao", anterior."ativo" AS "pucstop_ativo" ` +
      `FROM ${u}."encontro_alteracoes" a ` +
      `LEFT JOIN ${m}."pucstops" anterior ON anterior."id" = (a."anterior"->>'pucstopId')::uuid ` +
      `WHERE a."encontro_id" = e."id" AND a."criado_em" >= corte."em" ` +
      `ORDER BY a."id" LIMIT 1) limite ON true `
    );
  }

  private filtroParticipante(): string {
    return (
      `(e."organizador_id" = $1 OR EXISTS (SELECT 1 FROM ${this.u}."encontro_convites" c ` +
      `WHERE c."encontro_id" = e."id" AND c."apadrinhado_id" = $1))`
    );
  }

  /**
   * Quem perdeu o vínculo vê o encontro como estava antes da primeira
   * alteração feita depois disso: data, local, descrição, situação, a própria
   * resposta e o histórico até ali. O que mudou depois não chega a ele.
   */
  private comoEraParaQuemSaiu(
    linha: LinhaEncontro,
    usuarioId: number,
  ): LinhaEncontro {
    if (linha.organizador_id === usuarioId || linha.vinculado) return linha;
    const depois = linha.historico.filter((a) => a.aposVinculo);
    if (!depois.length) return linha;
    const estado = depois[0].anterior;
    const reabertura = depois.find((a) => a.tipo === 'remarcacao');
    const respostaAntes = reabertura?.respostasAnteriores.find(
      (r) => r.usuarioId === usuarioId,
    );
    return {
      ...linha,
      inicio: new Date(estado.inicio),
      fim: new Date(estado.fim),
      pucstop_id: estado.pucstopId,
      pucstop_nome: estado.local,
      pucstop_ativo: linha.pucstop_anterior_ativo ?? false,
      descricao: estado.descricao,
      status: 'agendado',
      cancelado_em: null,
      historico: linha.historico.filter((a) => !a.aposVinculo),
      convites: linha.convites.map((c) =>
        c.usuarioId !== usuarioId || !reabertura
          ? c
          : {
              ...c,
              resposta: respostaAntes?.resposta ?? 'pendente',
              respondidoEm: respostaAntes?.respondidoEm
                ? paraIso(respostaAntes.respondidoEm)
                : null,
            },
      ),
    };
  }

  private paraDto(original: LinhaEncontro, usuarioId: number): EncontroDto {
    const linha = this.comoEraParaQuemSaiu(original, usuarioId);
    const souOrganizador = linha.organizador_id === usuarioId;
    const meuConvite =
      linha.convites.find((c) => c.usuarioId === usuarioId) ?? null;
    const agendado = linha.status === 'agendado';
    const podeAlterar =
      agendado &&
      souOrganizador &&
      linha.organizador_ativo &&
      linha.inicio.getTime() > Date.now();
    const checkinFecha = fimDoCheckin(linha.fim);
    return {
      id: linha.id,
      programa: linha.programa,
      organizador: {
        usuarioId: linha.organizador_id,
        nome: linha.organizador_nome,
        presenteEm: linha.organizador_presenca?.toISOString() ?? null,
      },
      local: {
        pucstopId: linha.pucstop_id,
        nome: linha.pucstop_nome,
        ativo: linha.pucstop_ativo,
      },
      inicio: linha.inicio.toISOString(),
      fim: linha.fim.toISOString(),
      agenda: versaoDaAgenda(
        linha.inicio,
        linha.fim,
        linha.pucstop_id,
        linha.historico.filter((a) => a.tipo === 'remarcacao').length,
      ),
      descricao: linha.descricao,
      status: linha.status,
      canceladoEm: linha.cancelado_em?.toISOString() ?? null,
      convites: souOrganizador
        ? linha.convites
        : meuConvite
          ? [meuConvite]
          : [],
      realizado: linha.realizado,
      historico: linha.historico.map((a) => ({
        tipo: a.tipo,
        autor: { usuarioId: a.autorId, nome: a.autorNome },
        em: paraIso(a.em),
        anterior: estadoDto(a.anterior),
        novo: a.novo ? estadoDto(a.novo) : null,
        respostasAnteriores: a.respostasAnteriores
          .filter((r) => souOrganizador || r.usuarioId === usuarioId)
          .map((r) => ({
            ...r,
            respondidoEm: r.respondidoEm ? paraIso(r.respondidoEm) : null,
          })),
      })),
      souOrganizador,
      meuConvite,
      checkinAbre: new Date(
        linha.inicio.getTime() - CHECKIN_ANTECEDENCIA_MIN * 60_000,
      ).toISOString(),
      checkinFecha: checkinFecha.toISOString(),
      podeConfirmarPresenca:
        agendado &&
        (souOrganizador
          ? !linha.organizador_presenca
          : linha.vinculado &&
            meuConvite?.resposta === 'aceito' &&
            !meuConvite.presenteEm),
      podeResponder:
        agendado &&
        linha.vinculado &&
        meuConvite !== null &&
        !meuConvite.presenteEm &&
        Date.now() <= checkinFecha.getTime(),
      podeRemarcar:
        podeAlterar &&
        !linha.organizador_presenca &&
        !linha.convites.some((c) => c.presenteEm),
      podeAlterar,
    };
  }

  async apadrinhadosVinculados(
    padrinhoId: number,
    programa = ParticipacoesService.programaAtual(),
    executor: Pick<EntityManager, 'query'> = this.dataSource,
  ): Promise<Array<{ id: number; nome: string }>> {
    const u = this.u;
    return (await executor.query(
      `SELECT DISTINCT ua."id", ua."nome" FROM ${u}."participacoes" pp ` +
        `JOIN ${u}."usuarios" up ON lower(pp."usuario_id") = lower(up."email") ` +
        `JOIN ${u}."programas" pg ON pg."codigo" = pp."programa" ` +
        `JOIN ${u}."matching_vinculos" mv ON mv."padrinho_participacao_id" = pp."id" ` +
        `AND mv."ativo" AND mv."programa_id" = pg."id" ` +
        `JOIN ${u}."participacoes" pa ON pa."id" = mv."apadrinhado_participacao_id" ` +
        `JOIN ${u}."usuarios" ua ON lower(pa."usuario_id") = lower(ua."email") ` +
        `WHERE up."id" = $1 AND pp."programa" = $2 AND pp."papel" = 'padrinho'
          AND pg."etapa_atual" <> 'encerramento'
          AND pp."termino_em" IS NULL AND pa."termino_em" IS NULL
          ORDER BY ua."nome", ua."id"`,
      [padrinhoId, programa],
    )) as Array<{ id: number; nome: string }>;
  }

  private exigirPeriodo(
    inicioIso: string,
    fimIso: string,
    programa: string,
  ): [Date, Date] {
    const inicio = new Date(inicioIso);
    const fim = new Date(fimIso);
    if (Number.isNaN(inicio.getTime()) || Number.isNaN(fim.getTime())) {
      throw recusa(
        'periodo-invalido',
        'Data ou horário inválido: use data e hora com fuso (ex.: 2026-12-03T18:00:00Z).',
      );
    }
    if (fim <= inicio) {
      throw recusa(
        'periodo-invalido',
        'O fim do encontro precisa ser depois do início.',
      );
    }
    if (encontroEncerrado(fim)) {
      throw recusa(
        'periodo-invalido',
        'Esse horário já passou: escolha um encontro que ainda vai acontecer.',
      );
    }
    // A presença só vale no semestre do encontro (encontros-presenca): um
    // encontro marcado para o semestre seguinte teria o check-in bloqueado.
    if (!periodoNoCiclo(programa, inicio, fim)) {
      throw recusa(
        'periodo-invalido',
        `O encontro precisa acontecer dentro do semestre ${programa}.`,
        { programa },
      );
    }
    if (
      fim.getTime() - inicio.getTime() >
      DURACAO_ENCONTRO_MAX_HORAS * 3_600_000
    ) {
      throw recusa(
        'periodo-invalido',
        `Um encontro pode durar no máximo ${DURACAO_ENCONTRO_MAX_HORAS} horas.`,
      );
    }
    return [inicio, fim];
  }

  private async exigirPucStopAtivo(
    executor: Pick<EntityManager, 'query'>,
    pucstopId: string,
  ): Promise<string> {
    const [pucstop] = (await executor.query(
      `SELECT "id", "ativo" FROM ${m}."pucstops" WHERE "id" = $1 FOR SHARE`,
      [pucstopId],
    )) as Array<{ id: string; ativo: boolean }>;
    if (!pucstop) throw new NotFoundException('PucStop não encontrado.');
    if (!pucstop.ativo) {
      throw recusa(
        'pucstop-inativo',
        'Escolha um PucStop ativo para o encontro.',
      );
    }
    return pucstop.id;
  }

  async criar(
    organizadorId: number,
    dados: CriarEncontroDto,
  ): Promise<EncontroDto> {
    const programa = ParticipacoesService.programaAtual();
    const [inicio, fim] = this.exigirPeriodo(dados.inicio, dados.fim, programa);
    const u = this.u;

    const descricao = dados.descricao?.trim() || null;
    const { encontro, repetido } = await this.dataSource.transaction(
      async (manager) => {
        await travarProgramaDoEncontro(manager, u, programa);
        const vinculados = await this.apadrinhadosVinculados(
          organizadorId,
          programa,
          manager,
        );
        const foraDoVinculo = dados.apadrinhadoIds.filter(
          (id) => !vinculados.some((aluno) => aluno.id === id),
        );
        if (foraDoVinculo.length) {
          throw recusa(
            'nao-vinculado',
            'Só dá para convidar apadrinhados vinculados a você neste semestre.',
            { apadrinhadoIds: foraDoVinculo },
          );
        }
        const pucstopId = await this.exigirPucStopAtivo(
          manager,
          dados.pucstopId,
        );
        await this.travarAgenda(manager, organizadorId);
        const sobrepostos = await this.sobrepostos(
          manager,
          organizadorId,
          inicio,
          fim,
          null,
        );
        const convidados = [...dados.apadrinhadoIds].sort((a, b) => a - b);
        const repetido = sobrepostos.find(
          (outro) =>
            outro.pucstop_id === pucstopId &&
            outro.inicio.getTime() === inicio.getTime() &&
            outro.fim.getTime() === fim.getTime() &&
            outro.descricao === descricao &&
            outro.convidados.join(',') === convidados.join(','),
        );
        // Reenvio do mesmo agendamento (toque duplo, nova tentativa após
        // falha de rede): devolve o encontro já criado, sem novo aviso.
        if (repetido) {
          return {
            encontro: await this.detalhe(organizadorId, repetido.id, manager),
            repetido: true,
          };
        }
        this.exigirSemSobreposicao(sobrepostos);
        const [criado] = (await manager.query(
          `INSERT INTO ${u}."encontros" ` +
            `("programa", "organizador_id", "pucstop_id", "inicio", "fim", "descricao") ` +
            `VALUES ($1, $2, $3, $4, $5, $6) RETURNING "id"`,
          [programa, organizadorId, pucstopId, inicio, fim, descricao],
        )) as Array<{ id: string }>;
        const valores = dados.apadrinhadoIds
          .map((_, i) => `($1, $${i + 2})`)
          .join(', ');
        await manager.query(
          `INSERT INTO ${u}."encontro_convites" ("encontro_id", "apadrinhado_id") VALUES ${valores}`,
          [criado.id, ...dados.apadrinhadoIds],
        );
        const novo = await this.detalhe(organizadorId, criado.id, manager);
        await this.avisar(
          manager,
          novo,
          dados.apadrinhadoIds,
          notificacaoConviteEncontro,
        );
        return { encontro: novo, repetido: false };
      },
    );

    this.logger.log(
      repetido
        ? `agendamento repetido id=${encontro.id} organizador=${organizadorId}`
        : `encontro criado id=${encontro.id} organizador=${organizadorId} convidados=${dados.apadrinhadoIds.length}`,
    );
    return encontro;
  }

  async listar(
    usuarioId: number,
    quando: 'futuros' | 'anteriores' = 'futuros',
  ): Promise<EncontroDto[]> {
    const futuros = quando === 'futuros';
    // Para quem perdeu o vínculo o encontro aparece como era (o horário
    // atual pode ser outro): esses entram sempre e são filtrados depois.
    const linhas = (await this.dataSource.query(
      `${this.selecao()} WHERE ${this.filtroParticipante()} ` +
        `AND (e."fim" ${futuros ? '>=' : '<'} now() OR (e."organizador_id" <> $1 ` +
        `AND NOT ${sqlVinculadoAoOrganizador(this.u, '$1::int')})) ` +
        `ORDER BY e."inicio" ${futuros ? 'ASC' : 'DESC'}`,
      [usuarioId],
    )) as LinhaEncontro[];
    const agora = Date.now();
    return linhas
      .map((linha) => this.paraDto(linha, usuarioId))
      .filter((encontro) => Date.parse(encontro.fim) >= agora === futuros)
      .sort((a, b) =>
        futuros
          ? Date.parse(a.inicio) - Date.parse(b.inicio)
          : Date.parse(b.inicio) - Date.parse(a.inicio),
      );
  }

  async detalhe(
    usuarioId: number,
    id: string,
    executor: Pick<EntityManager, 'query'> = this.dataSource,
  ): Promise<EncontroDto> {
    if (!ID_ENCONTRO.test(id)) {
      throw new NotFoundException('Encontro não encontrado.');
    }
    const [linha] = (await executor.query(
      `${this.selecao()} WHERE e."id" = $2 AND ${this.filtroParticipante()}`,
      [usuarioId, id],
    )) as LinhaEncontro[];
    if (!linha) throw new NotFoundException('Encontro não encontrado.');
    return this.paraDto(linha, usuarioId);
  }

  private async travarAgenda(
    manager: Pick<EntityManager, 'query'>,
    organizadorId: number,
  ): Promise<void> {
    await manager.query(`SELECT pg_advisory_xact_lock($1, $2)`, [
      TRAVA_AGENDA_ORGANIZADOR,
      organizadorId,
    ]);
  }

  /** Encontros agendados do organizador que se sobrepõem ao período. */
  private async sobrepostos(
    manager: Pick<EntityManager, 'query'>,
    organizadorId: number,
    inicio: Date,
    fim: Date,
    ignorar: string | null,
  ): Promise<EncontroSobreposto[]> {
    const u = this.u;
    return (await manager.query(
      `SELECT e."id", e."pucstop_id", e."inicio", e."fim", e."descricao", ` +
        `ARRAY(SELECT c."apadrinhado_id" FROM ${u}."encontro_convites" c ` +
        `WHERE c."encontro_id" = e."id" ORDER BY c."apadrinhado_id") AS "convidados" ` +
        `FROM ${u}."encontros" e WHERE e."organizador_id" = $1 AND e."status" = 'agendado' ` +
        `AND tstzrange(e."inicio", e."fim") && tstzrange($2, $3) ` +
        `AND e."id" IS DISTINCT FROM $4::uuid ORDER BY e."inicio"`,
      [organizadorId, inicio, fim, ignorar],
    )) as EncontroSobreposto[];
  }

  /**
   * Um padrinho não está em dois encontros ao mesmo tempo. Sem isso, um
   * agendamento repetido viraria dois encontros, cada um com crédito próprio.
   */
  private exigirSemSobreposicao(sobrepostos: EncontroSobreposto[]): void {
    if (!sobrepostos.length) return;
    throw recusa(
      'encontro-sobreposto',
      'Você já tem um encontro marcado neste horário. Edite esse encontro ou escolha outro horário.',
      { encontroId: sobrepostos[0].id },
    );
  }

  /**
   * Só quem ainda está vinculado recebe as alterações. Quem perdeu o vínculo
   * fica marcado no convite na primeira alteração, como alternativa quando
   * o horário de encerramento do vínculo estiver ausente. A marca usa o
   * instante da alteração gravada sob a trava do encontro.
   */
  private async vinculadosEntre(
    manager: Pick<EntityManager, 'query'>,
    encontro: { id: string; organizadorId: number; programa: string },
    convidados: number[],
  ): Promise<number[]> {
    const vinculados = (
      await this.apadrinhadosVinculados(
        encontro.organizadorId,
        encontro.programa,
        manager,
      )
    ).map((aluno) => aluno.id);
    await manager.query(
      `UPDATE ${this.u}."encontro_convites" SET "vinculo_encerrado_em" = CASE ` +
        `WHEN "apadrinhado_id" = ANY($2::int[]) THEN NULL ` +
        `ELSE COALESCE("vinculo_encerrado_em", (SELECT a."criado_em" ` +
        `FROM ${this.u}."encontro_alteracoes" a WHERE a."encontro_id" = $1 ` +
        `ORDER BY a."id" DESC LIMIT 1)) END WHERE "encontro_id" = $1`,
      [encontro.id, vinculados],
    );
    return convidados.filter((id) => vinculados.includes(id));
  }

  private async travarComoOrganizador(
    manager: EntityManager,
    usuarioId: number,
    id: string,
  ): Promise<EncontroTravado> {
    if (!ID_ENCONTRO.test(id)) {
      throw new NotFoundException('Encontro não encontrado.');
    }
    const u = this.u;
    const [encontro] = (await manager.query(
      `SELECT "id", "programa", "organizador_id", "pucstop_id", "inicio", "fim", "descricao", "status" ` +
        `FROM ${u}."encontros" WHERE "id" = $1 FOR UPDATE`,
      [id],
    )) as EncontroTravado[];
    if (!encontro) throw new NotFoundException('Encontro não encontrado.');
    if (encontro.organizador_id !== usuarioId) {
      const [convite] = (await manager.query(
        `SELECT 1 FROM ${u}."encontro_convites" WHERE "encontro_id" = $1 AND "apadrinhado_id" = $2`,
        [id, usuarioId],
      )) as unknown[];
      if (!convite) throw new NotFoundException('Encontro não encontrado.');
      throw new ForbiddenException('Só o organizador altera este encontro.');
    }
    if (encontro.status === 'cancelado') {
      throw recusa('encontro-cancelado', 'Este encontro foi cancelado.');
    }
    await travarProgramaDoEncontro(manager, u, encontro.programa);
    const [permissao] = (await manager.query(
      `SELECT ${sqlOrganizadorAtivo(u)} AS "organizador_ativo" FROM ${u}."encontros" e WHERE e."id" = $1`,
      [id],
    )) as Array<{ organizador_ativo: boolean }>;
    if (!permissao?.organizador_ativo) {
      throw recusa(
        'organizador-inativo',
        'Só o organizador que ainda é padrinho ativo no programa pode alterar este encontro.',
      );
    }
    const agora = Date.now();
    if (encontroEncerrado(encontro.fim, agora)) {
      throw recusa(
        'encontro-encerrado',
        'Este encontro já terminou: não dá mais para editar nem cancelar.',
      );
    }
    if (encontro.inicio.getTime() <= agora) {
      throw recusa(
        'encontro-em-andamento',
        'Este encontro já começou: só encontros futuros podem ser editados ou cancelados.',
      );
    }
    return encontro;
  }

  private async estadoAtual(
    manager: EntityManager,
    id: string,
  ): Promise<{ estado: EstadoSalvo; respostas: unknown[] }> {
    const u = this.u;
    const [linha] = (await manager.query(
      `SELECT ${ESTADO_DO_ENCONTRO} AS "estado", ` +
        `(SELECT COALESCE(jsonb_agg(jsonb_build_object('usuarioId', uc."id", 'nome', uc."nome", ` +
        `'resposta', c."resposta", 'respondidoEm', c."respondido_em") ORDER BY uc."id"), '[]'::jsonb) ` +
        `FROM ${u}."encontro_convites" c JOIN ${u}."usuarios" uc ON uc."id" = c."apadrinhado_id" ` +
        `WHERE c."encontro_id" = e."id" AND c."resposta" <> 'pendente') AS "respostas" ` +
        `FROM ${u}."encontros" e WHERE e."id" = $1`,
      [id],
    )) as Array<{ estado: EstadoSalvo; respostas: unknown[] }>;
    return linha;
  }

  private async registrarAlteracao(
    manager: EntityManager,
    id: string,
    tipo: TipoAlteracaoEncontro,
    autorId: number,
    anterior: EstadoSalvo,
    respostas: unknown[],
  ): Promise<void> {
    await manager.query(
      `INSERT INTO ${this.u}."encontro_alteracoes" ` +
        `("encontro_id", "tipo", "autor_id", "anterior", "novo", "respostas_anteriores", "criado_em") ` +
        `SELECT e."id", $2::varchar, $3, $4::jsonb, ` +
        `CASE WHEN $2::varchar = 'cancelamento' THEN NULL ELSE ${ESTADO_DO_ENCONTRO} END, $5::jsonb, clock_timestamp() ` +
        `FROM ${this.u}."encontros" e WHERE e."id" = $1`,
      [id, tipo, autorId, JSON.stringify(anterior), JSON.stringify(respostas)],
    );
  }

  private async temPresenca(
    executor: Pick<EntityManager, 'query'>,
    encontroId: string,
  ): Promise<boolean> {
    const [linha] = (await executor.query(
      `SELECT 1 FROM ${this.u}."encontro_presencas" WHERE "encontro_id" = $1 LIMIT 1`,
      [encontroId],
    )) as unknown[];
    return Boolean(linha);
  }

  async editar(
    usuarioId: number,
    id: string,
    dados: EditarEncontroDto,
  ): Promise<EncontroDto> {
    const u = this.u;
    const { encontro, reabriu } = await this.dataSource.transaction(
      async (manager) => {
        const encontro = await this.travarComoOrganizador(
          manager,
          usuarioId,
          id,
        );
        const inicioIso = dados.inicio ?? encontro.inicio.toISOString();
        const fimIso = dados.fim ?? encontro.fim.toISOString();
        const [inicio, fim] = this.exigirPeriodo(
          inicioIso,
          fimIso,
          encontro.programa,
        );
        const pucstopId = dados.pucstopId
          ? await this.exigirPucStopAtivo(manager, dados.pucstopId)
          : encontro.pucstop_id;

        const mudouQuandoOuOnde =
          inicio.getTime() !== encontro.inicio.getTime() ||
          fim.getTime() !== encontro.fim.getTime() ||
          pucstopId !== encontro.pucstop_id;
        if (mudouQuandoOuOnde && (await this.temPresenca(manager, id))) {
          throw recusa(
            'encontro-com-presenca',
            'Alguém já confirmou presença: não dá para mudar data ou local. Cancele e marque outro.',
          );
        }
        if (mudouQuandoOuOnde) {
          await this.travarAgenda(manager, encontro.organizador_id);
          this.exigirSemSobreposicao(
            await this.sobrepostos(
              manager,
              encontro.organizador_id,
              inicio,
              fim,
              id,
            ),
          );
        }

        const agora = Date.now();
        if (encontro.inicio.getTime() <= agora) {
          throw recusa('encontro-em-andamento', 'Este encontro já começou.');
        }
        if (inicio.getTime() <= agora) {
          throw recusa(
            'periodo-invalido',
            'Escolha um horário de início futuro para o encontro.',
          );
        }

        const descricao =
          dados.descricao === undefined
            ? encontro.descricao
            : dados.descricao?.trim() || null;
        const antes = await this.estadoAtual(manager, id);
        await manager.query(
          `UPDATE ${u}."encontros" SET "inicio" = $2, "fim" = $3, "pucstop_id" = $4, ` +
            `"descricao" = $5, "atualizado_em" = now() WHERE "id" = $1`,
          [id, inicio, fim, pucstopId, descricao],
        );
        if (mudouQuandoOuOnde) {
          await manager.query(
            `UPDATE ${u}."encontro_convites" SET "resposta" = 'pendente', "respondido_em" = NULL ` +
              `WHERE "encontro_id" = $1 AND "resposta" <> 'pendente'`,
            [id],
          );
        }
        const mudouDescricao = descricao !== encontro.descricao;
        if (mudouQuandoOuOnde || mudouDescricao) {
          await this.registrarAlteracao(
            manager,
            id,
            mudouQuandoOuOnde ? 'remarcacao' : 'edicao',
            usuarioId,
            antes.estado,
            mudouQuandoOuOnde ? antes.respostas : [],
          );
        }
        const atualizado = await this.detalhe(usuarioId, id, manager);
        if (mudouQuandoOuOnde || mudouDescricao) {
          const operacao = randomUUID();
          await this.avisar(
            manager,
            atualizado,
            await this.vinculadosEntre(
              manager,
              {
                id,
                organizadorId: encontro.organizador_id,
                programa: encontro.programa,
              },
              atualizado.convites.map((c) => c.usuarioId),
            ),
            (aviso) =>
              mudouQuandoOuOnde
                ? notificacaoEncontroAlterado(aviso, operacao, {
                    inicio: new Date(antes.estado.inicio),
                    local: antes.estado.local,
                  })
                : notificacaoEncontroEditado(aviso, operacao),
          );
        }
        return { encontro: atualizado, reabriu: mudouQuandoOuOnde };
      },
    );

    this.logger.log(`encontro editado id=${id} reabriu=${reabriu}`);
    return encontro;
  }

  async cancelar(
    usuarioId: number,
    id: string,
    email: string,
  ): Promise<EncontroDto> {
    const encontro = await this.dataSource.transaction(async (manager) => {
      const travado = await this.travarComoOrganizador(manager, usuarioId, id);
      const [realizacao] = (await manager.query(
        `SELECT 1 FROM ${this.u}."encontro_realizacoes" WHERE "encontro_id" = $1`,
        [id],
      )) as unknown[];
      if (realizacao) {
        throw recusa(
          'encontro-realizado',
          'Este encontro já foi realizado e não pode mais ser cancelado.',
        );
      }
      const antes = await this.estadoAtual(manager, id);
      await this.registrarAlteracao(
        manager,
        id,
        'cancelamento',
        usuarioId,
        antes.estado,
        antes.respostas,
      );
      await manager.query(
        `UPDATE ${this.u}."encontros" SET "status" = 'cancelado', "cancelado_em" = now(), ` +
          `"cancelado_por" = $2, "atualizado_em" = now() WHERE "id" = $1`,
        [id, email],
      );
      const cancelado = await this.detalhe(usuarioId, id, manager);
      await this.avisar(
        manager,
        cancelado,
        await this.vinculadosEntre(
          manager,
          {
            id,
            organizadorId: travado.organizador_id,
            programa: travado.programa,
          },
          cancelado.convites.map((c) => c.usuarioId),
        ),
        notificacaoEncontroCancelado,
      );
      return cancelado;
    });
    this.logger.log(`encontro cancelado id=${id} por=${email}`);
    return encontro;
  }

  async responder(
    usuarioId: number,
    id: string,
    dados: ResponderConviteDto,
  ): Promise<EncontroDto> {
    if (!ID_ENCONTRO.test(id)) {
      throw new NotFoundException('Encontro não encontrado.');
    }
    const u = this.u;
    await this.dataSource.transaction(async (manager) => {
      const [travado] = (await manager.query(
        `SELECT "programa" FROM ${u}."encontros" WHERE "id" = $1 FOR UPDATE`,
        [id],
      )) as Array<{ programa: string }>;
      if (!travado) throw new NotFoundException('Encontro não encontrado.');
      await travarProgramaDoEncontro(manager, u, travado.programa);
      const [encontro] = (await manager.query(
        `SELECT e."status", e."inicio", e."fim", e."pucstop_id", c."resposta", ` +
          `${sqlContagemDeRemarcacoes(u)} AS "remarcacoes", ` +
          `(SELECT 1 FROM ${u}."encontro_presencas" p ` +
          `WHERE p."encontro_id" = e."id" AND p."usuario_id" = $2) AS "presenca", ` +
          `${sqlVinculadoAoOrganizador(u, '$2::int')} AS "vinculado" ` +
          `FROM ${u}."encontros" e ` +
          `JOIN ${u}."encontro_convites" c ON c."encontro_id" = e."id" AND c."apadrinhado_id" = $2 ` +
          `WHERE e."id" = $1`,
        [id, usuarioId],
      )) as Array<{
        status: StatusEncontro;
        inicio: Date;
        fim: Date;
        pucstop_id: string;
        remarcacoes: number;
        resposta: string;
        presenca: number | null;
        vinculado: boolean;
      }>;
      if (!encontro) throw new NotFoundException('Encontro não encontrado.');
      if (encontro.status === 'cancelado') {
        throw recusa('encontro-cancelado', 'Este encontro foi cancelado.');
      }
      if (encontro.presenca !== null) {
        throw recusa(
          'encontro-em-andamento',
          'Você já confirmou presença neste encontro: a resposta não muda mais.',
        );
      }
      // O convite salvo não basta: quem perdeu o vínculo guarda o histórico,
      // mas não responde mais (o check-in já recusaria a presença).
      if (!encontro.vinculado) {
        throw recusa(
          'nao-vinculado',
          'Seu vínculo com quem marcou este encontro terminou: o convite não aceita mais resposta.',
        );
      }
      // Prazo de resposta (F30 deixou em aberto): até a janela de check-in
      // fechar. Depois disso aceitar não permite mais confirmar presença.
      if (Date.now() > fimDoCheckin(encontro.fim).getTime()) {
        throw recusa(
          'encontro-encerrado',
          'A confirmação de presença deste encontro já fechou: não dá mais para responder ao convite.',
        );
      }
      const agenda = versaoDaAgenda(
        encontro.inicio,
        encontro.fim,
        encontro.pucstop_id,
        encontro.remarcacoes,
      );
      if (dados.agenda !== agenda) {
        throw recusa(
          'agenda-alterada',
          'O encontro foi remarcado. Confira a nova data e o local antes de responder.',
          { agenda },
        );
      }
      await manager.query(
        `UPDATE ${u}."encontro_convites" SET "resposta" = $3, "respondido_em" = now() ` +
          `WHERE "encontro_id" = $1 AND "apadrinhado_id" = $2`,
        [id, usuarioId, dados.resposta],
      );
    });
    this.logger.log(
      `convite respondido encontro=${id} usuario=${usuarioId} resposta=${dados.resposta}`,
    );
    return this.detalhe(usuarioId, id);
  }

  private async avisar(
    executor: Pick<EntityManager, 'query'>,
    encontro: EncontroDto,
    destinatarios: number[],
    monta: (aviso: {
      id: string;
      inicio: Date;
      local: string;
      programa: string;
    }) => NovaNotificacao,
  ): Promise<void> {
    if (!this.notificacoes || !destinatarios.length) return;
    const aviso = monta({
      id: encontro.id,
      inicio: new Date(encontro.inicio),
      local: encontro.local.nome,
      programa: encontro.programa,
    });
    await this.notificacoes.criarParaUsuarios(executor, destinatarios, aviso);
  }
}
