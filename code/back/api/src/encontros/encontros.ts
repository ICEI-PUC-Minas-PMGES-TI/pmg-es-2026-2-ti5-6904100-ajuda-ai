import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { cicloDaData } from '../gamificacao/economia.js';

export const DESCRICAO_ENCONTRO_MAX = 1000;

export const CONVIDADOS_MAX = 20;

export const DURACAO_ENCONTRO_MAX_HORAS = 12;

export const TOLERANCIA_FIM_ENCONTRO_MIN = 60;

export const ACAO_XP_ENCONTRO = 'ENCONTRO_REALIZADO';

/**
 * Chaves de pg_advisory_xact_lock (namespace, id). A agenda do organizador
 * serializa criar e remarcar (sem isso, dois envios iguais criariam dois
 * encontros); a do participante serializa os check-ins dele (sem isso, dois
 * encontros no mesmo horário poderiam receber a presença ao mesmo tempo).
 */
export const TRAVA_AGENDA_ORGANIZADOR = 73_011;
export const TRAVA_PRESENCA_PARTICIPANTE = 73_012;

// Matching e revogação travam o programa antes de alterar a elegibilidade.
export async function travarProgramaDoEncontro(
  executor: Pick<DataSource, 'query'>,
  schema: string,
  programa: string,
): Promise<void> {
  await executor.query(
    `SELECT 1 FROM ${schema}."programas" WHERE "codigo" = $1 FOR SHARE`,
    [programa],
  );
}

/** O código do padrinho muda a cada minuto; vale o atual e o anterior. */
export const CODIGO_PRESENCA_PERIODO_S = 60;
export const CODIGO_PRESENCA_DIGITOS = 6;
/** Códigos errados por pessoa e encontro antes de bloquear (contra chute). */
export const TENTATIVAS_CODIGO_PRESENCA = 5;
export const JANELA_TENTATIVAS_CODIGO_PRESENCA = '15 minutes';

export function janelaDoCodigo(instante: number): number {
  return Math.floor(instante / (CODIGO_PRESENCA_PERIODO_S * 1000));
}

/**
 * Código de presença da janela: HMAC-SHA256 do segredo do encontro, truncado
 * como no TOTP (RFC 6238) em 6 dígitos. O segredo fica só no servidor; o app
 * do padrinho recebe o código pronto.
 */
export function codigoDePresenca(
  segredo: string,
  encontroId: string,
  janela: number,
): string {
  const hmac = createHmac('sha256', segredo)
    .update(`${encontroId}:${janela}`)
    .digest();
  const deslocamento = hmac[hmac.length - 1] & 0x0f;
  const numero =
    (hmac.readUInt32BE(deslocamento) & 0x7fffffff) %
    10 ** CODIGO_PRESENCA_DIGITOS;
  return numero.toString().padStart(CODIGO_PRESENCA_DIGITOS, '0');
}

/** Confere o código digitado na janela atual ou na anterior. */
export function codigoConfere(
  segredo: string,
  encontroId: string,
  digitado: string,
  instante: number,
): boolean {
  const codigo = digitado.replace(/\s/g, '');
  if (!new RegExp(`^\\d{${CODIGO_PRESENCA_DIGITOS}}$`).test(codigo))
    return false;
  const janela = janelaDoCodigo(instante);
  return [janela, janela - 1].some((j) =>
    timingSafeEqual(
      Buffer.from(codigoDePresenca(segredo, encontroId, j)),
      Buffer.from(codigo),
    ),
  );
}

/** Vínculos da dupla no ciclo do encontro, referenciado pelo alias `e`. */
function sqlVinculosAoOrganizador(u: string, usuario: string): string {
  return (
    `FROM ${u}."participacoes" vpp ` +
    `JOIN ${u}."usuarios" vup ON lower(vpp."usuario_id") = lower(vup."email") ` +
    `JOIN ${u}."programas" vpg ON vpg."codigo" = vpp."programa" ` +
    `JOIN ${u}."matching_vinculos" vmv ON vmv."padrinho_participacao_id" = vpp."id" ` +
    `AND vmv."programa_id" = vpg."id" ` +
    `JOIN ${u}."participacoes" vpa ON vpa."id" = vmv."apadrinhado_participacao_id" ` +
    `JOIN ${u}."usuarios" vua ON lower(vpa."usuario_id") = lower(vua."email") ` +
    `WHERE vup."id" = e."organizador_id" AND vpp."programa" = e."programa" ` +
    `AND vpp."papel" = 'padrinho' AND vua."id" = ${usuario}`
  );
}

/** Mesma elegibilidade de `apadrinhadosVinculados` para o encontro. */
export function sqlVinculadoAoOrganizador(u: string, usuario: string): string {
  return (
    `EXISTS (SELECT 1 ${sqlVinculosAoOrganizador(u, usuario)} ` +
    `AND vmv."ativo" AND vpp."termino_em" IS NULL AND vpa."termino_em" IS NULL)`
  );
}

/** Fim do vínculo mais recente da dupla, incluindo o término de participação. */
function sqlFimDoVinculoAoOrganizador(
  u: string,
  usuario: string,
): string {
  return (
    `(SELECT max(LEAST(vmv."encerrado_em", vpp."termino_em", vpa."termino_em")) ` +
    `${sqlVinculosAoOrganizador(u, usuario)})`
  );
}

/** O encontro usa o alias e e o convite do leitor usa o alias meu. */
export function sqlCorteDoHistorico(u: string) {
  return (
    `LEFT JOIN LATERAL (SELECT ${sqlVinculadoAoOrganizador(u, '$1::int')} AS "ativo" ` +
    `WHERE meu."apadrinhado_id" IS NOT NULL) vinculo ON true ` +
    `LEFT JOIN LATERAL (SELECT COALESCE(${sqlFimDoVinculoAoOrganizador(u, '$1::int')}, ` +
    `meu."vinculo_encerrado_em") AS "em" WHERE vinculo."ativo" IS FALSE) corte ON true `
  );
}

export function sqlOcorrenciaVisivel(data: string) {
  return `(e."organizador_id" = $1 OR vinculo."ativo" OR ${data} < corte."em")`;
}

export function sqlContagemDeRemarcacoes(u: string) {
  return (
    `(SELECT count(*)::int FROM ${u}."encontro_alteracoes" a ` +
    `WHERE a."encontro_id" = e."id" AND a."tipo" = 'remarcacao')`
  );
}

/**
 * Fim da janela de check-in. Também é o prazo para responder ao convite:
 * quem chega atrasado ainda precisa aceitar para confirmar presença, e depois
 * disso a resposta não muda mais nada.
 */
export function fimDoCheckin(fim: Date): Date {
  return new Date(fim.getTime() + TOLERANCIA_FIM_ENCONTRO_MIN * 60_000);
}

export function periodoNoCiclo(programa: string, inicio: Date, fim: Date) {
  return cicloDaData(inicio) === programa && cicloDaData(fim) === programa;
}

/** Mesmo corte da lista de futuros: o encontro sai dela quando o fim passa. */
export function encontroEncerrado(fim: Date, agora = Date.now()): boolean {
  return fim.getTime() < agora;
}

/**
 * Identifica a agenda exibida no app. A resposta ao convite e o check-in
 * levam este valor para detectar se o encontro foi remarcado. Entra o número
 * de remarcações, e não só data e local: remarcar de A para B e voltar para A
 * gera uma versão nova, e um aceite dado antes não volta a valer.
 */
export function versaoDaAgenda(
  inicio: Date,
  fim: Date,
  pucstopId: string,
  remarcacoes: number,
): string {
  return createHash('sha256')
    .update(
      `${inicio.toISOString()}|${fim.toISOString()}|${pucstopId}|${remarcacoes}`,
    )
    .digest('base64url')
    .slice(0, 22);
}

export const ID_ENCONTRO =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type StatusEncontro = 'agendado' | 'cancelado';
export type RespostaConvite = 'pendente' | 'aceito' | 'recusado';

export type MotivoEncontro =
  | 'nao-vinculado'
  | 'pucstop-inativo'
  | 'encontro-cancelado'
  | 'encontro-realizado'
  | 'encontro-com-presenca'
  | 'encontro-em-andamento'
  | 'encontro-encerrado'
  | 'agenda-alterada'
  | 'agenda-obrigatoria'
  | 'encontro-sobreposto'
  | 'presenca-em-outro-encontro'
  | 'codigo-obrigatorio'
  | 'codigo-invalido'
  | 'muitas-tentativas'
  | 'periodo-invalido'
  | 'convite-nao-aceito'
  | 'fora-da-janela'
  | 'fora-do-local'
  | 'localizacao-obrigatoria'
  | 'organizador-inativo'
  | 'precisao-insuficiente';

export function recusa(
  motivo: MotivoEncontro,
  message: string,
  extra: Record<string, unknown> = {},
): HttpException {
  const status =
    motivo === 'nao-vinculado' || motivo === 'organizador-inativo'
      ? HttpStatus.FORBIDDEN
      : motivo === 'muitas-tentativas'
        ? HttpStatus.TOO_MANY_REQUESTS
        : motivo === 'encontro-cancelado' ||
            motivo === 'encontro-realizado' ||
            motivo === 'encontro-com-presenca' ||
            motivo === 'encontro-em-andamento' ||
            motivo === 'encontro-encerrado' ||
            motivo === 'agenda-alterada' ||
            motivo === 'encontro-sobreposto' ||
            motivo === 'presenca-em-outro-encontro' ||
            motivo === 'convite-nao-aceito'
          ? HttpStatus.CONFLICT
          : HttpStatus.UNPROCESSABLE_ENTITY;
  return new HttpException(
    { statusCode: status, message, motivo, ...extra },
    status,
  );
}

export interface ConviteDto {
  usuarioId: number;
  nome: string;
  resposta: RespostaConvite;
  respondidoEm: string | null;
  presenteEm: string | null;
}

export type TipoAlteracaoEncontro = 'remarcacao' | 'edicao' | 'cancelamento';

export interface EstadoEncontroDto {
  inicio: string;
  fim: string;
  local: { pucstopId: string; nome: string };
  descricao: string | null;
}

export interface AlteracaoEncontroDto {
  tipo: TipoAlteracaoEncontro;
  autor: { usuarioId: number; nome: string };
  em: string;
  anterior: EstadoEncontroDto;
  novo: EstadoEncontroDto | null;
  respostasAnteriores: Array<{
    usuarioId: number;
    nome: string;
    resposta: RespostaConvite;
    respondidoEm: string | null;
  }>;
}

export interface EncontroDto {
  id: string;
  programa: string;
  organizador: { usuarioId: number; nome: string; presenteEm: string | null };
  local: {
    pucstopId: string;
    nome: string;
    ativo: boolean;
  };
  inicio: string;
  fim: string;
  agenda: string;
  descricao: string | null;
  status: StatusEncontro;
  canceladoEm: string | null;
  convites: ConviteDto[];
  realizado: boolean;
  historico: AlteracaoEncontroDto[];
  meuConvite: ConviteDto | null;
  checkinAbre: string;
  checkinFecha: string;
  podeConfirmarPresenca: boolean;
  podeResponder: boolean;
  podeRemarcar: boolean;
  podeAlterar: boolean;
  souOrganizador: boolean;
}
