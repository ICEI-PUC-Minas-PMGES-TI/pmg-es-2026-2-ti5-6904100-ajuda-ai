import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource, QueryFailedError, type QueryRunner } from 'typeorm';
import { nivelDe, type NivelDto } from '../gamificacao/economia.js';
import {
  SCHEMA_GAMIFICACAO,
  schemaUsuarios,
  travarCarteira,
} from '../gamificacao/gamificacao.js';
import {
  creditarGanho,
  usoDoCiclo,
  type GanhoCreditado,
} from '../gamificacao/ganhos.js';
import {
  CHECKIN_ANTECEDENCIA_MIN,
  RAIO_EVENTO_METROS,
  semanaDe,
  TRAVA_CATALOGO_MISSOES,
  xpPrevisto,
} from '../gamificacao/missoes/missoes.js';
import { MissoesService } from '../gamificacao/missoes/missoes.service.js';
import { PRECISAO_MAXIMA_METROS } from '../gamificacao/pucstops/pucstops.service.js';
import { RegrasXpService } from '../gamificacao/regras-xp/regras-xp.service.js';
import { SRID, schemaPostgis } from '../mapa/postgis.js';
import { notificacaoNivel } from '../notificacoes/notificacoes.js';
import { NotificacoesService } from '../notificacoes/notificacoes.service.js';
import type {
  ConfirmarPresencaDto,
  LocalizacaoEncontroDto,
} from './encontros.dto.js';
import {
  ACAO_XP_ENCONTRO,
  CODIGO_PRESENCA_PERIODO_S,
  codigoConfere,
  codigoDePresenca,
  fimDoCheckin,
  ID_ENCONTRO,
  JANELA_TENTATIVAS_CODIGO_PRESENCA,
  janelaDoCodigo,
  periodoNoCiclo,
  TENTATIVAS_CODIGO_PRESENCA,
  recusa,
  sqlContagemDeRemarcacoes,
  sqlCorteDoHistorico,
  sqlOcorrenciaVisivel,
  TOLERANCIA_FIM_ENCONTRO_MIN,
  TRAVA_PRESENCA_PARTICIPANTE,
  travarProgramaDoEncontro,
  versaoDaAgenda,
} from './encontros.js';

const g = `"${SCHEMA_GAMIFICACAO}"`;
const ACAO_XP_MISSAO = 'MISSAO_ENCONTRO';

function sqlParticipanteAtivo(u: string, usuario: string): string {
  const participacao = (alias: string, papel: string, id: string) =>
    `JOIN ${u}."usuarios" ${alias}u ON ${alias}u."id" = ${id} ` +
    `JOIN ${u}."participacoes" ${alias} ON lower(${alias}."usuario_id") = lower(${alias}u."email") ` +
    `AND ${alias}."programa" = e."programa" AND ${alias}."papel" = '${papel}' AND ${alias}."termino_em" IS NULL`;
  return (
    `EXISTS (SELECT 1 FROM ${u}."programas" pg ` +
    `${participacao('pp', 'padrinho', 'e."organizador_id"')} ` +
    `WHERE pg."codigo" = e."programa" AND pg."etapa_atual" <> 'encerramento' ` +
    `AND (${usuario} = e."organizador_id" OR EXISTS (SELECT 1 FROM ${u}."matching_vinculos" mv ` +
    `${participacao('pa', 'apadrinhado', usuario)} ` +
    `WHERE mv."padrinho_participacao_id" = pp."id" AND mv."apadrinhado_participacao_id" = pa."id" ` +
    `AND mv."ativo" AND mv."programa_id" = pg."id")))`
  );
}

export interface PresencaDto {
  encontroId: string;
  confirmadoEm: string;
  distanciaMetros: number;
  encontroRealizado: boolean;
  /** Tudo o que esta presença rendeu: encontro e missão concluída. */
  xpGanho: number;
  moedasGanhas: number;
  /** Parte de xpGanho que veio da missão concluída no check-in. */
  xpMissao: number;
  xpConfigurado: number;
  limiteAtingido: boolean;
  moedas: number;
  xpAcumulado: number;
  nivel: NivelDto;
  subiuDeNivel: boolean;
}

interface SubidaDeNivel {
  usuarioId: number;
  xpAcumulado: number;
}

type RegraDeEncontro = Awaited<
  ReturnType<RegrasXpService['configuracoesVigentes']>
>[number];

interface EncontroParaPresenca {
  id: string;
  programa: string;
  organizador_id: number;
  inicio: Date;
  fim: Date;
  pucstop_id: string;
  remarcacoes: number;
  status: string;
  convidado: boolean;
  aceito: boolean;
  distancia: number | null;
  dentro: boolean;
  presenca: boolean;
  /**
   * Presença de apadrinhado gravada antes do código, que ainda não contou:
   * não vale para a realização e pode ser refeita com o código.
   */
  presenca_sem_codigo: boolean;
  vinculado: boolean;
  segredo_presenca: string;
}

@Injectable()
export class EncontrosPresencaService {
  private readonly logger = new Logger('EncontrosPresenca');
  private geo?: Promise<string>;

  constructor(
    private readonly dataSource: DataSource,
    private readonly regrasXp: RegrasXpService,
    private readonly notificacoes: NotificacoesService,
    private readonly missoes: MissoesService,
  ) {}

  private get u(): string {
    return schemaUsuarios(this.dataSource);
  }

  private schemaGeo(): Promise<string> {
    return (this.geo ??= schemaPostgis((sql, p) =>
      this.dataSource.query(sql, p),
    ).catch((erro: unknown) => {
      this.geo = undefined;
      throw erro;
    }));
  }

  async verificarChegada(
    usuarioId: number,
    id: string,
    leitura: LocalizacaoEncontroDto,
  ): Promise<{ distanciaMetros: number; raioMetros: number }> {
    if (!ID_ENCONTRO.test(id)) {
      throw new NotFoundException('Encontro não encontrado.');
    }
    const geo = await this.schemaGeo();
    const encontro = await this.carregar(
      this.dataSource,
      geo,
      usuarioId,
      id,
      leitura,
    );
    return {
      distanciaMetros: this.validarChegada(encontro, leitura, new Date()),
      raioMetros: RAIO_EVENTO_METROS,
    };
  }

  async confirmar(
    usuarioId: number,
    id: string,
    leitura: ConfirmarPresencaDto,
  ): Promise<PresencaDto> {
    if (!ID_ENCONTRO.test(id)) {
      throw new NotFoundException('Encontro não encontrado.');
    }
    const geo = await this.schemaGeo();
    const qr = this.dataSource.createQueryRunner();
    await qr.connect();
    const niveis: SubidaDeNivel[] = [];
    let confirmou = false;
    try {
      await qr.startTransaction();
      await this.travarEncontro(qr, id);
      const encontro = await this.carregar(qr, geo, usuarioId, id, leitura);
      if (encontro.presenca && !encontro.presenca_sem_codigo) {
        return await this.jaConfirmada(qr, usuarioId, id);
      }
      await qr.query(`SELECT pg_advisory_xact_lock($1, $2)`, [
        TRAVA_PRESENCA_PARTICIPANTE,
        usuarioId,
      ]);
      // Publicações no ciclo terminam antes de fixar o horário da presença
      // ou aguardam a contabilização das missões neste check-in.
      await qr.query(
        'SELECT pg_advisory_xact_lock_shared($1, hashtext($2))',
        [TRAVA_CATALOGO_MISSOES, encontro.programa],
      );
      // O relógio é lido depois das travas, para uma requisição que esperou
      // não usar a janela ou a semana anterior.
      const agora = new Date();
      const distanciaMetros = this.validarChegada(encontro, leitura, agora);
      await this.exigirSemOutraPresenca(qr, usuarioId, id);
      // O apadrinhado prova que está com o padrinho digitando o código que o
      // app dele mostra; o padrinho é quem tem o código.
      const porCodigo = usuarioId !== encontro.organizador_id;
      if (porCodigo) {
        await this.exigirCodigo(qr, encontro, usuarioId, leitura.codigo, agora);
      }

      const { saldo: saldoAntes, xpAcumulado: xpAntes } = await this.carteira(
        qr,
        usuarioId,
      );

      const [presenca] = (await qr.query(
        `INSERT INTO ${this.u}."encontro_presencas" ` +
          `("encontro_id", "usuario_id", "distancia_metros", "confirmada_por_codigo", "confirmado_em") ` +
          `VALUES ($1, $2, $3, $4, $5) ` +
          // Presença antiga sem código (e que não contou) vira presença
          // conferida; qualquer outra já existente fica como está.
          `ON CONFLICT ("encontro_id", "usuario_id") DO UPDATE SET "confirmada_por_codigo" = true, ` +
          `"distancia_metros" = EXCLUDED."distancia_metros", "confirmado_em" = EXCLUDED."confirmado_em" ` +
          `WHERE NOT "encontro_presencas"."confirmada_por_codigo" AND "encontro_presencas"."contabilizada_em" IS NULL ` +
          `AND EXCLUDED."confirmada_por_codigo" RETURNING "confirmado_em"`,
        [id, usuarioId, distanciaMetros, porCodigo, agora],
      )) as Array<{ confirmado_em: Date }>;
      if (!presenca) {
        return await this.jaConfirmada(qr, usuarioId, id);
      }

      const { realizado, contabilizar } = await this.registrarRealizacao(
        qr,
        encontro,
        usuarioId,
        agora,
      );
      const ganho = realizado
        ? await this.creditarPresentes(
            qr,
            encontro,
            usuarioId,
            contabilizar,
            niveis,
            agora,
          )
        : null;

      await qr.commitTransaction();
      confirmou = true;
      this.logger.log(
        `presenca encontro=${id} usuario=${usuarioId} distancia=${distanciaMetros} realizado=${realizado}`,
      );
      const xpAcumulado = ganho?.xpAcumulado ?? xpAntes;
      const moedas = ganho?.saldo ?? saldoAntes;
      const nivel = nivelDe(xpAcumulado);
      const subiuDeNivel = niveis.some(
        (subida) => subida.usuarioId === usuarioId,
      );
      return {
        encontroId: id,
        confirmadoEm: presenca.confirmado_em.toISOString(),
        distanciaMetros,
        encontroRealizado: realizado,
        xpGanho: (ganho?.encontro?.xp ?? 0) + (ganho?.missao?.xp ?? 0),
        moedasGanhas:
          (ganho?.encontro?.moedas ?? 0) + (ganho?.missao?.moedas ?? 0),
        xpMissao: ganho?.missao?.xp ?? 0,
        xpConfigurado: ganho?.xpConfigurado ?? 0,
        limiteAtingido: ganho?.limiteAtingido ?? false,
        moedas,
        xpAcumulado,
        nivel,
        subiuDeNivel,
      };
    } finally {
      try {
        if (qr.isTransactionActive) await qr.rollbackTransaction();
      } finally {
        await qr.release();
      }
      for (const subida of confirmou ? niveis : []) {
        await this.notificacoes.criar(
          subida.usuarioId,
          notificacaoNivel(subida.xpAcumulado),
        );
      }
    }
  }

  private async carteira(
    qr: QueryRunner,
    usuarioId: number,
  ): Promise<{ saldo: number; xpAcumulado: number }> {
    const [linha] = (await qr.query(
      `SELECT "saldo", "xp_acumulado" FROM ${g}."xp_carteiras" WHERE "usuario_id" = $1`,
      [usuarioId],
    )) as Array<{ saldo: number; xp_acumulado: number }>;
    return {
      saldo: linha?.saldo ?? 0,
      xpAcumulado: linha?.xp_acumulado ?? 0,
    };
  }

  private exigirLocalizacao(leitura: LocalizacaoEncontroDto): void {
    const numero = (v: unknown): v is number =>
      typeof v === 'number' && Number.isFinite(v);
    if (!numero(leitura.latitude) || !numero(leitura.longitude)) {
      throw recusa(
        'localizacao-obrigatoria',
        'Envie sua localização para confirmar presença.',
      );
    }
    if (!numero(leitura.accuracy)) {
      throw recusa(
        'localizacao-obrigatoria',
        'Envie a precisão da localização para confirmar presença.',
      );
    }
    if (leitura.accuracy > PRECISAO_MAXIMA_METROS) {
      throw recusa(
        'precisao-insuficiente',
        'Localização imprecisa demais. Tente de novo ao ar livre.',
      );
    }
  }

  private async travarEncontro(qr: QueryRunner, id: string): Promise<void> {
    const u = this.u;
    const [travado] = (await qr.query(
      `SELECT "programa" FROM ${u}."encontros" WHERE "id" = $1 FOR UPDATE`,
      [id],
    )) as Array<{ programa: string }>;
    if (!travado) throw new NotFoundException('Encontro não encontrado.');
    await travarProgramaDoEncontro(qr, u, travado.programa);
  }

  private async carregar(
    executor: Pick<DataSource, 'query'>,
    geo: string,
    usuarioId: number,
    id: string,
    leitura: LocalizacaoEncontroDto,
  ): Promise<EncontroParaPresenca> {
    const u = this.u;
    const ponto = `${geo}.ST_SetSRID(${geo}.ST_MakePoint($3, $4), ${SRID})::${geo}.geography`;
    const [encontro] = (await executor
      .query(
        `SELECT e."id", e."programa", e."organizador_id", e."inicio", e."fim", e."pucstop_id", e."status", e."segredo_presenca", ` +
          `${sqlContagemDeRemarcacoes(u)} AS "remarcacoes", ` +
          `(c."encontro_id" IS NOT NULL) AS "convidado", ` +
          `(c."resposta" = 'aceito') AS "aceito", ` +
          `EXISTS (SELECT 1 FROM ${u}."encontro_presencas" p WHERE p."encontro_id" = e."id" AND p."usuario_id" = $2) AS "presenca", ` +
          `EXISTS (SELECT 1 FROM ${u}."encontro_presencas" p WHERE p."encontro_id" = e."id" AND p."usuario_id" = $2 ` +
          `AND e."organizador_id" <> $2 AND NOT p."confirmada_por_codigo" AND p."contabilizada_em" IS NULL) AS "presenca_sem_codigo", ` +
          `${sqlParticipanteAtivo(u, '$2::int')} AS "vinculado", ` +
          `${geo}.ST_Distance(e."local_posicao"::${geo}.geography, ${ponto}) AS "distancia", ` +
          `${geo}.ST_DWithin(e."local_posicao"::${geo}.geography, ${ponto}, $5) AS "dentro" ` +
          `FROM ${u}."encontros" e ` +
          `LEFT JOIN ${u}."encontro_convites" c ON c."encontro_id" = e."id" ` +
          `AND c."apadrinhado_id" = $2 ` +
          `WHERE e."id" = $1`,
        [
          id,
          usuarioId,
          leitura.longitude ?? null,
          leitura.latitude ?? null,
          RAIO_EVENTO_METROS,
        ],
      )
      .catch((erro: unknown) => {
        if (!(erro instanceof QueryFailedError)) throw erro;
        this.logger.warn('Consulta de geofence indisponível.');
        throw new ServiceUnavailableException(
          'Não foi possível validar a localização agora. Tente de novo.',
        );
      })) as EncontroParaPresenca[];
    if (!encontro) throw new NotFoundException('Encontro não encontrado.');
    if (encontro.organizador_id !== usuarioId && !encontro.convidado) {
      throw new NotFoundException('Encontro não encontrado.');
    }
    if (encontro.status === 'cancelado') {
      throw recusa('encontro-cancelado', 'Este encontro foi cancelado.');
    }
    return encontro;
  }

  private validarChegada(
    encontro: EncontroParaPresenca,
    leitura: LocalizacaoEncontroDto,
    agora: Date,
  ): number {
    this.exigirElegivel(encontro, agora);
    this.exigirLocalizacao(leitura);
    if (!leitura.agenda) {
      throw recusa(
        'agenda-obrigatoria',
        'Abra o detalhe do encontro para verificar a agenda antes de continuar.',
      );
    }
    const agenda = versaoDaAgenda(
      encontro.inicio,
      encontro.fim,
      encontro.pucstop_id,
      encontro.remarcacoes,
    );
    if (leitura.agenda !== agenda) {
      throw recusa(
        'agenda-alterada',
        'O encontro foi remarcado. Confira a nova data e o local antes de registrar presença.',
      );
    }
    return this.exigirDistancia(encontro);
  }

  private exigirElegivel(encontro: EncontroParaPresenca, agora: Date): void {
    if (
      !encontro.vinculado ||
      !periodoNoCiclo(encontro.programa, encontro.inicio, encontro.fim)
    ) {
      throw recusa(
        'nao-vinculado',
        'Sua participação ou o vínculo deste encontro foi encerrado: a presença não pode mais ser confirmada.',
      );
    }
    if (encontro.convidado && !encontro.aceito) {
      throw recusa(
        'convite-nao-aceito',
        'Aceite o convite antes de confirmar presença.',
      );
    }
    const abre = encontro.inicio.getTime() - CHECKIN_ANTECEDENCIA_MIN * 60_000;
    const fecha = fimDoCheckin(encontro.fim).getTime();
    if (agora.getTime() < abre || agora.getTime() > fecha) {
      throw recusa(
        'fora-da-janela',
        `A confirmação abre ${CHECKIN_ANTECEDENCIA_MIN} minutos antes do encontro e fecha ${TOLERANCIA_FIM_ENCONTRO_MIN} minutos depois do fim.`,
        {
          inicio: encontro.inicio.toISOString(),
          fim: encontro.fim.toISOString(),
        },
      );
    }
  }

  /**
   * Código do padrinho: obrigatório, com limite de erros por pessoa e
   * encontro. O erro fica gravado mesmo com a recusa (commit antes de lançar),
   * senão bastaria repetir até acertar.
   */
  private async exigirCodigo(
    qr: QueryRunner,
    encontro: EncontroParaPresenca,
    usuarioId: number,
    codigo: string | undefined,
    agora: Date,
  ): Promise<void> {
    if (!codigo?.trim()) {
      throw recusa(
        'codigo-obrigatorio',
        'Digite o código que aparece no app do seu padrinho.',
      );
    }
    const u = this.u;
    const [{ erros }] = (await qr.query(
      `SELECT count(*)::int AS erros FROM ${u}."encontro_tentativas_codigo" ` +
        `WHERE "encontro_id" = $1 AND "usuario_id" = $2 ` +
        `AND "criado_em" > $3::timestamptz - interval '${JANELA_TENTATIVAS_CODIGO_PRESENCA}'`,
      [encontro.id, usuarioId, agora],
    )) as Array<{ erros: number }>;
    if (erros >= TENTATIVAS_CODIGO_PRESENCA) {
      throw recusa(
        'muitas-tentativas',
        'Muitas tentativas com código errado. Espere alguns minutos e peça o código de novo ao seu padrinho.',
      );
    }
    if (
      codigoConfere(
        encontro.segredo_presenca,
        encontro.id,
        codigo,
        agora.getTime(),
      )
    ) {
      return;
    }
    await qr.query(
      `INSERT INTO ${u}."encontro_tentativas_codigo" ("encontro_id", "usuario_id", "criado_em") VALUES ($1, $2, $3)`,
      [encontro.id, usuarioId, agora],
    );
    await qr.commitTransaction();
    throw recusa(
      'codigo-invalido',
      'Código errado ou vencido. Confira o código que está agora na tela do seu padrinho.',
      { tentativasRestantes: TENTATIVAS_CODIGO_PRESENCA - erros - 1 },
    );
  }

  /**
   * Código para o padrinho mostrar. Só ele, com a participação ativa e com a
   * janela de check-in aberta; o segredo nunca sai do servidor.
   */
  async codigoParaApadrinhados(
    usuarioId: number,
    id: string,
  ): Promise<{ codigo: string; validoAte: string; periodoSegundos: number }> {
    if (!ID_ENCONTRO.test(id)) {
      throw new NotFoundException('Encontro não encontrado.');
    }
    const u = this.u;
    const [encontro] = (await this.dataSource.query(
      `SELECT e."id", e."organizador_id", e."inicio", e."fim", e."status", e."segredo_presenca", ` +
        `e."programa", ${sqlParticipanteAtivo(u, '$2::int')} AS "vinculado" ` +
        `FROM ${u}."encontros" e WHERE e."id" = $1`,
      [id, usuarioId],
    )) as Array<{
      id: string;
      organizador_id: number;
      programa: string;
      inicio: Date;
      fim: Date;
      status: string;
      segredo_presenca: string;
      vinculado: boolean;
    }>;
    if (!encontro || encontro.organizador_id !== usuarioId) {
      throw new NotFoundException('Encontro não encontrado.');
    }
    if (encontro.status === 'cancelado') {
      throw recusa('encontro-cancelado', 'Este encontro foi cancelado.');
    }
    if (
      !encontro.vinculado ||
      !periodoNoCiclo(encontro.programa, encontro.inicio, encontro.fim)
    ) {
      throw recusa(
        'nao-vinculado',
        'Sua participação neste ciclo foi encerrada: o código não está disponível.',
      );
    }
    const agora = Date.now();
    const abre = encontro.inicio.getTime() - CHECKIN_ANTECEDENCIA_MIN * 60_000;
    if (agora < abre || agora > fimDoCheckin(encontro.fim).getTime()) {
      throw recusa(
        'fora-da-janela',
        'O código aparece só enquanto a confirmação de presença está aberta.',
        {
          inicio: encontro.inicio.toISOString(),
          fim: encontro.fim.toISOString(),
        },
      );
    }
    const janela = janelaDoCodigo(agora);
    return {
      codigo: codigoDePresenca(encontro.segredo_presenca, encontro.id, janela),
      validoAte: new Date(
        (janela + 1) * CODIGO_PRESENCA_PERIODO_S * 1000,
      ).toISOString(),
      periodoSegundos: CODIGO_PRESENCA_PERIODO_S,
    };
  }

  /**
   * A mesma pessoa não conta duas vezes pelo mesmo horário: se já tem
   * presença num encontro sobreposto (agendado, ou que já contou), a
   * presença aqui é recusada. Cobre encontros repetidos criados antes da
   * trava de agenda. A consulta roda sob a trava do participante.
   */
  private async exigirSemOutraPresenca(
    qr: QueryRunner,
    usuarioId: number,
    id: string,
  ): Promise<void> {
    const u = this.u;
    const [outra] = (await qr.query(
      `SELECT o."encontro_id" FROM ${u}."encontro_presencas" o ` +
        `JOIN ${u}."encontros" eo ON eo."id" = o."encontro_id" ` +
        `JOIN ${u}."encontros" e ON e."id" = $1 ` +
        `WHERE o."usuario_id" = $2 AND o."encontro_id" <> $1 ` +
        `AND (eo."status" = 'agendado' OR o."contabilizada_em" IS NOT NULL) ` +
        `AND tstzrange(eo."inicio", eo."fim") && tstzrange(e."inicio", e."fim") LIMIT 1`,
      [id, usuarioId],
    )) as Array<{ encontro_id: string }>;
    if (outra) {
      throw recusa(
        'presenca-em-outro-encontro',
        'Você já confirmou presença em outro encontro neste mesmo horário.',
        { encontroId: outra.encontro_id },
      );
    }
  }

  private exigirDistancia(encontro: EncontroParaPresenca): number {
    const distanciaMetros = Math.round(encontro.distancia ?? 0);
    if (!encontro.dentro) {
      throw recusa(
        'fora-do-local',
        'Você precisa estar no local do encontro para confirmar presença.',
        {
          distanciaMetros,
          raioMetros: RAIO_EVENTO_METROS,
        },
      );
    }
    return distanciaMetros;
  }

  /** A trava do programa mantém a autorização até o crédito, inclusive no check-in posterior à realização. */
  private async registrarRealizacao(
    qr: QueryRunner,
    encontro: EncontroParaPresenca,
    usuarioAtual: number,
    agora: Date,
  ): Promise<{ realizado: boolean; contabilizar: number[] }> {
    const u = this.u;
    const [jaRealizado] = (await qr.query(
      `SELECT 1 FROM ${u}."encontro_realizacoes" WHERE "encontro_id" = $1`,
      [encontro.id],
    )) as unknown[];
    if (jaRealizado) return { realizado: true, contabilizar: [usuarioAtual] };
    const elegiveis = (await qr.query(
      `SELECT p."usuario_id", (p."usuario_id" = e."organizador_id") AS "organizador" ` +
        `FROM ${u}."encontro_presencas" p ` +
        `JOIN ${u}."encontros" e ON e."id" = p."encontro_id" ` +
        `LEFT JOIN ${u}."encontro_convites" c ON c."encontro_id" = p."encontro_id" ` +
        `AND c."apadrinhado_id" = p."usuario_id" ` +
        `WHERE p."encontro_id" = $1 ` +
        // Apadrinhado só conta com a presença conferida pelo código.
        `AND (p."usuario_id" = e."organizador_id" OR (c."resposta" = 'aceito' AND p."confirmada_por_codigo")) ` +
        `AND ${sqlParticipanteAtivo(u, 'p."usuario_id"')} ` +
        `ORDER BY p."usuario_id"`,
      [encontro.id],
    )) as Array<{ usuario_id: number; organizador: boolean }>;
    const comPadrinho = elegiveis.some((p) => p.organizador);
    const comApadrinhado = elegiveis.some((p) => !p.organizador);
    if (!comPadrinho || !comApadrinhado) {
      return { realizado: false, contabilizar: [] };
    }
    const [nova] = (await qr.query(
      `INSERT INTO ${u}."encontro_realizacoes" ("encontro_id", "realizado_em") VALUES ($1, $2)
       ON CONFLICT ("encontro_id") DO NOTHING RETURNING "encontro_id"`,
      [encontro.id, agora],
    )) as Array<{ encontro_id: string }>;
    return {
      realizado: true,
      contabilizar: nova ? elegiveis.map((p) => p.usuario_id) : [usuarioAtual],
    };
  }

  private async creditarPresentes(
    qr: QueryRunner,
    encontro: EncontroParaPresenca,
    usuarioAtual: number,
    contabilizar: number[],
    niveis: SubidaDeNivel[],
    agora: Date,
  ) {
    const regras = await this.regrasXp.configuracoesVigentes(
      [ACAO_XP_ENCONTRO, ACAO_XP_MISSAO],
      qr,
      encontro.programa,
    );
    const regra = regras.find((r) => r.acao === ACAO_XP_ENCONTRO) ?? null;
    const daMissao = regras.find((r) => r.acao === ACAO_XP_MISSAO);
    // Regra que autoriza somar encontro e missão (fica na evidência da missão).
    const combinacao =
      (regra?.combinavelCom.includes(ACAO_XP_MISSAO) ? regra : null) ??
      (daMissao?.combinavelCom.includes(ACAO_XP_ENCONTRO) ? daMissao : null);
    // Marca quem contou na realização antes de calcular as missões: só
    // essas presenças somam no progresso (requisitos.ts).
    await qr.query(
      `UPDATE ${this.u}."encontro_presencas" SET "contabilizada_em" = $3
        WHERE "encontro_id" = $1 AND "usuario_id" = ANY($2::int[]) AND "contabilizada_em" IS NULL`,
      [encontro.id, contabilizar, agora],
    );
    let meuGanho = null;
    for (const participante of contabilizar) {
      const ganho = await this.creditar(
        qr,
        encontro,
        participante,
        regra,
        daMissao ?? null,
        combinacao,
        niveis,
        agora,
      );
      if (participante === usuarioAtual) meuGanho = ganho;
    }
    return meuGanho;
  }

  private async creditar(
    qr: QueryRunner,
    encontro: EncontroParaPresenca,
    participante: number,
    regra: RegraDeEncontro | null,
    regraMissao: RegraDeEncontro | null,
    combinacao: RegraDeEncontro | null,
    niveis: SubidaDeNivel[],
    agora: Date,
  ) {
    const combinaMissao = combinacao !== null;
    const papel =
      encontro.organizador_id === participante ? 'padrinho' : 'apadrinhado';
    await travarCarteira(qr, participante);
    const antes = await this.carteira(qr, participante);
    const missoes = await this.missoes.missoesCumpridasPorEncontro(
      qr,
      participante,
      encontro.id,
      encontro.programa,
      papel,
      agora,
    );
    const chave = `encontro:${encontro.id}:usuario:${participante}`;
    const configurada =
      regra &&
      (regra.elegibilidade === 'todos' || regra.elegibilidade === papel)
        ? regra
        : null;
    const situacao = configurada
      ? await this.situacaoCredito(
          qr,
          encontro,
          participante,
          chave,
          configurada.limiteRepeticoes,
        )
      : null;
    const xpEncontro =
      situacao === 'disponivel' ? (configurada?.valorXp ?? 0) : 0;
    const uso = missoes.length
      ? await usoDoCiclo(qr, participante, encontro.programa, semanaDe(agora))
      : null;
    const xpDisponivel = uso
      ? xpPrevisto(xpEncontro, 'UNICA', uso)
      : xpEncontro;
    let maxRecompensas = missoes.length;
    if (missoes.length && regraMissao) {
      maxRecompensas =
        regraMissao.elegibilidade === 'todos' ||
        regraMissao.elegibilidade === papel
          ? await this.missoes.repeticoesDisponiveisDaRegra(
              qr,
              participante,
              encontro.programa,
              regraMissao,
            )
          : 0;
    }
    let xpMissoes = 0;
    const candidatas = [...missoes];
    if (uso && maxRecompensas > 0) {
      candidatas.sort(
        (a, b) => xpPrevisto(b.xp, b.tipo, uso) - xpPrevisto(a.xp, a.tipo, uso),
      );
      let recompensas = 0;
      for (const missao of candidatas) {
        if (recompensas >= maxRecompensas) break;
        const xp = xpPrevisto(missao.xp, missao.tipo, uso);
        if (xp > 0) recompensas++;
        xpMissoes += xp;
        uso.geral += xp;
        if (missao.tipo === 'SEMANAL') uso.missoesSemana += xp;
      }
    }
    const pagarEncontro =
      xpEncontro > 0 && (combinaMissao || xpDisponivel >= xpMissoes);
    const pagarMissoes = xpMissoes > 0 && (combinaMissao || !pagarEncontro);
    const ganho: GanhoCreditado | null =
      pagarEncontro && configurada
        ? await creditarGanho(qr, {
            usuarioId: participante,
            fonte: 'ENCONTRO',
            xp: xpEncontro,
            ciclo: encontro.programa,
            referenciaTipo: ACAO_XP_ENCONTRO,
            referenciaId: `${encontro.id}:regra:${configurada.regraId}:v${configurada.versao}`,
            descricao: 'Encontro realizado',
            chaveIdempotencia: chave,
            criadoEm: agora,
          })
        : null;
    const missao = await this.missoes.registrarMissoesDeEncontro(
      qr,
      participante,
      encontro.id,
      candidatas,
      pagarMissoes ? maxRecompensas : 0,
      regraMissao,
      combinacao,
      agora,
    );
    const depois = missao
      ? await this.carteira(qr, participante)
      : {
          saldo: ganho?.movimentacao?.saldo ?? antes.saldo,
          xpAcumulado: ganho?.movimentacao?.xpAcumulado ?? antes.xpAcumulado,
        };
    if (
      nivelDe(depois.xpAcumulado).numero > nivelDe(antes.xpAcumulado).numero
    ) {
      niveis.push({ usuarioId: participante, xpAcumulado: depois.xpAcumulado });
    }
    return {
      ...depois,
      encontro: ganho,
      missao,
      xpConfigurado: configurada?.valorXp ?? 0,
      limiteAtingido: situacao === 'repeticoes' || ganho?.limitado === true,
    };
  }

  private async situacaoCredito(
    qr: QueryRunner,
    encontro: EncontroParaPresenca,
    participante: number,
    chave: string,
    limite: number | null,
  ): Promise<'disponivel' | 'creditado' | 'repeticoes'> {
    const [ja] = (await qr.query(
      `SELECT 1 FROM ${g}."xp_movimentacoes" WHERE "chave_idempotencia" = $1`,
      [chave],
    )) as unknown[];
    if (ja) return 'creditado';
    if (limite === null) return 'disponivel';
    const [{ creditados }] = (await qr.query(
      `SELECT count(*)::int AS creditados FROM ${g}."xp_movimentacoes"
       WHERE "usuario_id" = $1 AND "ciclo" = $2 AND "referencia_tipo" = $3`,
      [participante, encontro.programa, ACAO_XP_ENCONTRO],
    )) as Array<{ creditados: number }>;
    return creditados < limite ? 'disponivel' : 'repeticoes';
  }

  private async jaConfirmada(
    qr: QueryRunner,
    usuarioId: number,
    id: string,
  ): Promise<PresencaDto> {
    const u = this.u;
    const [linha] = (await qr.query(
      `SELECT p."confirmado_em", p."distancia_metros", ` +
        `(r."encontro_id" IS NOT NULL AND COALESCE(${sqlOcorrenciaVisivel('r."realizado_em"')}, false)) AS "realizado", ` +
        `COALESCE(c."saldo", 0) AS "moedas", COALESCE(c."xp_acumulado", 0) AS "xp_acumulado" ` +
        `FROM ${u}."encontro_presencas" p ` +
        `JOIN ${u}."encontros" e ON e."id" = p."encontro_id" ` +
        `LEFT JOIN ${u}."encontro_convites" meu ON meu."encontro_id" = e."id" AND meu."apadrinhado_id" = $1 ` +
        sqlCorteDoHistorico(u) +
        `LEFT JOIN ${u}."encontro_realizacoes" r ON r."encontro_id" = p."encontro_id" ` +
        `LEFT JOIN ${g}."xp_carteiras" c ON c."usuario_id" = p."usuario_id" ` +
        `WHERE p."encontro_id" = $2 AND p."usuario_id" = $1`,
      [usuarioId, id],
    )) as Array<{
      confirmado_em: Date;
      distancia_metros: number;
      realizado: boolean;
      moedas: number;
      xp_acumulado: number;
    }>;
    if (!linha) throw new NotFoundException('Encontro não encontrado.');
    return {
      encontroId: id,
      confirmadoEm: linha.confirmado_em.toISOString(),
      distanciaMetros: linha.distancia_metros,
      encontroRealizado: linha.realizado,
      xpGanho: 0,
      moedasGanhas: 0,
      xpMissao: 0,
      xpConfigurado: 0,
      limiteAtingido: false,
      moedas: linha.moedas,
      xpAcumulado: linha.xp_acumulado,
      nivel: nivelDe(linha.xp_acumulado),
      subiuDeNivel: false,
    };
  }
}
