import type { MigrationInterface, QueryRunner } from 'typeorm';
import {
  diferencasDeEstrutura,
  marcaCriadoPor,
  migrationRegistrada,
  tabelasExistentes,
} from '../database/estrutura-migrations.js';

const NOME = 'CriaConquistas1796000000000';
/** Nome anterior, antes da renomeação para depois da Sprint-6. */
const LEGADA = 'CriaConquistas1795300000000';
const SCHEMA = 'gamificacao';
const g = `"${SCHEMA}"`;
const TABELAS = ['conquistas', 'conquistas_desbloqueios'] as const;

/**
 * Regras congeladas nesta migration: valores da época, de propósito sem
 * importar as constantes do app. Se `conquistas.ts` ou `LIMITES` mudarem
 * (ex.: o teto de XP por conquista), a DDL desta migration e a conferência
 * dos bancos que já a rodaram continuam as mesmas; a mudança exige uma
 * migration nova. `migrations/conquistas.spec.ts` acusa a divergência.
 */
export const REGRAS_CRIA_CONQUISTAS = {
  nomeMax: 80,
  descricaoMax: 500,
  imagemMax: 500,
  publicos: ['TODOS', 'PADRINHOS', 'APADRINHADOS'],
  metas: {
    MISSOES_CONCLUIDAS: [1, 50],
    PUCSTOPS_COLETADOS: [1, 50],
    FEED_PUBLICACOES: [1, 50],
    FEED_COMENTARIOS: [1, 50],
    NIVEL_ALCANCADO: [2, 10],
  },
  xpMax: 50,
} as const;

/** Tipos do ledger antes e depois desta migration. */
export const TIPOS_LEDGER_ANTES = [
  'PUCSTOP_CLAIM',
  'RECOMPENSA',
  'AJUSTE_ADMIN',
  'MISSAO',
] as const;
export const TIPOS_LEDGER_DEPOIS = [
  ...TIPOS_LEDGER_ANTES,
  'CONQUISTA',
] as const;

const lista = (valores: readonly string[]) =>
  valores.map((v) => `'${v}'`).join(', ');

/**
 * Conquistas (F32), no schema `gamificacao`:
 *
 * - `conquistas`: definições da coordenação. Estado igual ao das missões
 *   (`ativa` + `publicada_em`). `programa_codigo` nulo vale para todos os
 *   ciclos; com valor, referencia `programas` (RESTRICT). CHECK da meta por
 *   critério e do XP (0 a 50).
 * - `conquistas_desbloqueios`: só de inserção (UPDATE, DELETE e TRUNCATE
 *   barrados), UNIQUE (conquista, usuário, contexto): o mesmo aluno nunca
 *   desbloqueia duas vezes no mesmo semestre (ou na carreira, `GERAL`).
 *   Guarda a meta e o XP da época: arquivar ou editar a definição não muda
 *   o que o aluno já obteve.
 * - Ledger: tipo `CONQUISTA` no CHECK de `xp_movimentacoes`.
 *
 * Era `1795300000000`, o mesmo timestamp de `OperacaoExecucaoMatching` da
 * Sprint-6, e ficava antes de `CelebracoesNivel` (`1795500000000`) e
 * `ReivindicacaoCelebracoesNivel` (`1795600000000`): num banco que já tinha a
 * Sprint-6, rodaria fora de ordem. Renomeada para depois de todas elas.
 * Estados aceitos pelo `up`:
 * - nenhuma das tabelas: inclui `CONQUISTA` no ledger (se ainda não estiver),
 *   cria tudo e marca como desta migration;
 * - as duas, idênticas à DDL abaixo (colunas, tipos, nulidade, defaults,
 *   PK/UNIQUE/FK/CHECK com definição, índices e gatilhos) e o ledger já com
 *   `CONQUISTA`: adota (criadas pela versão antiga), sem mudar nada;
 * - qualquer outra coisa (só uma tabela, estrutura diferente, CHECK do
 *   ledger com outros tipos): recusa explicando o problema, sem alterar nada.
 *
 * O `down` só desfaz o que esta migration criou (marca no COMMENT ou, sem
 * marca, sem registro da versão antiga). O que foi adotado fica.
 */
export class CriaConquistas1796000000000 implements MigrationInterface {
  name = NOME;

  async up(qr: QueryRunner): Promise<void> {
    const u = schemaUsuarios(qr);
    const criar = (alvo: string) => criarTabelas(qr, `"${alvo}"`, u);
    const tipos = await tiposDoLedger(qr);
    const antes = mesmosTipos(tipos, TIPOS_LEDGER_ANTES);
    const depois = mesmosTipos(tipos, TIPOS_LEDGER_DEPOIS);

    const existentes = await tabelasExistentes(qr, SCHEMA, TABELAS);
    if (existentes.length === 0) {
      if (!antes && !depois) throw ledgerInesperado(tipos);
      // `depois` sem tabelas: uma execução anterior parou no meio (sem
      // transação). O CHECK já está certo; segue criando as tabelas.
      if (antes) await qr.query(checkDoLedger(TIPOS_LEDGER_DEPOIS));
      await criar(SCHEMA);
      for (const tabela of TABELAS) {
        await qr.query(
          `COMMENT ON TABLE ${g}."${tabela}" IS '${marcaCriadoPor(NOME)}'`,
        );
      }
      return;
    }
    if (existentes.length < TABELAS.length) {
      const faltam = TABELAS.filter((t) => !existentes.includes(t));
      throw new Error(
        `${NOME}: estado parcial em ${SCHEMA}: existe ${existentes.join(', ')}, falta ${faltam.join(', ')}. ` +
          'Nada foi alterado; corrija o banco antes de rodar a migration.',
      );
    }
    const diferencas = await diferencasDeEstrutura(qr, SCHEMA, TABELAS, criar);
    if (diferencas.length > 0) {
      throw new Error(
        `${NOME}: estrutura existente em ${SCHEMA} difere da esperada; nada foi alterado:\n- ${diferencas.join('\n- ')}`,
      );
    }
    // Tabelas idênticas, mas sem `CONQUISTA` no ledger: não foi a versão
    // antiga desta migration que deixou o banco assim.
    if (!depois) throw ledgerInesperado(tipos);
    // Criadas pela versão antiga desta migration: adota sem marca.
  }

  async down(qr: QueryRunner): Promise<void> {
    const existentes = await tabelasExistentes(qr, SCHEMA, TABELAS);
    if (existentes.length === 0) return;
    const legadaRegistrada = await migrationRegistrada(qr, LEGADA);
    const comentarios = (await qr.query(
      `SELECT c.relname AS tabela, obj_description(c.oid, 'pg_class') AS comentario ` +
        `FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace ` +
        `WHERE n.nspname = $1 AND c.relname = ANY($2::text[])`,
      [SCHEMA, existentes],
    )) as Array<{ tabela: string; comentario: string | null }>;
    const desta = comentarios.filter(
      (c) =>
        c.comentario === marcaCriadoPor(NOME) ||
        (c.comentario === null && !legadaRegistrada),
    );
    // Adotadas da versão antiga: ficam, junto com o tipo no ledger.
    if (desta.length === 0) return;
    if (desta.length < existentes.length) {
      throw new Error(
        `${NOME}: rollback recusado: só parte das tabelas foi criada por esta migration; nada foi alterado.`,
      );
    }

    const [{ desbloqueios, creditos }] = (await qr.query(
      `SELECT (SELECT count(*) FROM ${g}."conquistas_desbloqueios")::int AS desbloqueios, ` +
        `(SELECT count(*) FROM ${g}."xp_movimentacoes" WHERE "tipo" = 'CONQUISTA')::int AS creditos`,
    )) as Array<{ desbloqueios: number; creditos: number }>;
    if (Number(desbloqueios) > 0 || Number(creditos) > 0) {
      throw new Error(
        'Rollback recusado: já existem conquistas desbloqueadas ou XP de conquista no extrato.',
      );
    }
    await qr.query(`DROP TABLE ${g}."conquistas_desbloqueios"`);
    await qr.query(`DROP TABLE ${g}."conquistas"`);
    // Só volta o CHECK se ele ainda é o que esta migration deixou.
    if (mesmosTipos(await tiposDoLedger(qr), TIPOS_LEDGER_DEPOIS)) {
      await qr.query(checkDoLedger(TIPOS_LEDGER_ANTES));
    }
  }
}

/** Schema configurado no DataSource (DB_SCHEMA; padrão `feed`), já entre aspas. */
function schemaUsuarios(qr: QueryRunner): string {
  const options = qr.connection.options as { schema?: string };
  return `"${(options.schema ?? 'feed').replaceAll('"', '""')}"`;
}

/** Tipos aceitos hoje pelo CHECK `ck_xp_movimentacoes_tipo` (vazio se não houver). */
async function tiposDoLedger(qr: QueryRunner): Promise<string[]> {
  const [linha] = (await qr.query(
    `SELECT pg_get_constraintdef(c.oid) AS definicao FROM pg_constraint c ` +
      `JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace ` +
      `WHERE n.nspname = $1 AND t.relname = 'xp_movimentacoes' AND c.conname = 'ck_xp_movimentacoes_tipo'`,
    [SCHEMA],
  )) as Array<{ definicao: string }>;
  return [...(linha?.definicao ?? '').matchAll(/'([A-Z_]+)'/g)]
    .map((m) => m[1])
    .sort();
}

/** Mesmo conjunto de tipos, em qualquer ordem. */
function mesmosTipos(
  atuais: readonly string[],
  esperados: readonly string[],
): boolean {
  const a = [...new Set(atuais)].sort();
  const b = [...new Set(esperados)].sort();
  return a.length === b.length && a.every((t, i) => t === b[i]);
}

function checkDoLedger(tipos: readonly string[]): string {
  return (
    `ALTER TABLE ${g}."xp_movimentacoes" DROP CONSTRAINT "ck_xp_movimentacoes_tipo", ` +
    `ADD CONSTRAINT "ck_xp_movimentacoes_tipo" CHECK ("tipo" IN (${lista(tipos)}))`
  );
}

function ledgerInesperado(tipos: readonly string[]): Error {
  return new Error(
    `${NOME}: o CHECK ck_xp_movimentacoes_tipo aceita [${tipos.join(', ')}]; ` +
      `esperado [${TIPOS_LEDGER_ANTES.join(', ')}], com ou sem CONQUISTA. ` +
      'Outra migration mudou os tipos do ledger: nada foi alterado.',
  );
}

/**
 * DDL única: cria no schema `s` (o real ou o temporário da conferência). As
 * referências a outras tabelas apontam sempre para as reais (`g`, `u`): na
 * conferência, a definição de cada FK sai igual à do banco comparado.
 */
async function criarTabelas(
  qr: QueryRunner,
  s: string,
  u: string,
): Promise<void> {
  const r = REGRAS_CRIA_CONQUISTAS;
  const metas = Object.entries(r.metas)
    .map(
      ([criterio, [min, max]]) =>
        `("criterio" = '${criterio}' AND "meta" BETWEEN ${min} AND ${max})`,
    )
    .join(' OR ');

  await qr.query(
    `CREATE TABLE ${s}."conquistas" (` +
      `"id" uuid NOT NULL DEFAULT gen_random_uuid(), ` +
      `"nome" character varying(${r.nomeMax}) NOT NULL, ` +
      `"descricao" character varying(${r.descricaoMax}) NOT NULL, ` +
      `"imagem_url" character varying(${r.imagemMax}), ` +
      `"criterio" character varying(30) NOT NULL, ` +
      `"meta" integer NOT NULL, ` +
      `"publico" character varying(15) NOT NULL DEFAULT 'TODOS', ` +
      `"programa_codigo" character varying(20), ` +
      `"xp" integer NOT NULL DEFAULT 0, ` +
      `"ativa" boolean NOT NULL DEFAULT false, ` +
      `"publicada_em" TIMESTAMP WITH TIME ZONE, ` +
      `"criado_por" integer, ` +
      `"criado_em" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), ` +
      `"atualizado_em" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), ` +
      `CONSTRAINT "pk_conquistas" PRIMARY KEY ("id"), ` +
      `CONSTRAINT "fk_conquistas_programa" FOREIGN KEY ("programa_codigo") REFERENCES ${u}."programas"("codigo") ON DELETE RESTRICT ON UPDATE RESTRICT, ` +
      `CONSTRAINT "fk_conquistas_criado_por" FOREIGN KEY ("criado_por") REFERENCES ${u}."usuarios"("id") ON DELETE SET NULL, ` +
      `CONSTRAINT "ck_conquistas_nome" CHECK (btrim("nome") <> ''), ` +
      `CONSTRAINT "ck_conquistas_descricao" CHECK (btrim("descricao") <> ''), ` +
      `CONSTRAINT "ck_conquistas_imagem" CHECK ("imagem_url" IS NULL OR "imagem_url" LIKE 'https://%'), ` +
      `CONSTRAINT "ck_conquistas_criterio" CHECK ("criterio" IN (${lista(Object.keys(r.metas))})), ` +
      `CONSTRAINT "ck_conquistas_meta" CHECK (${metas}), ` +
      `CONSTRAINT "ck_conquistas_publico" CHECK ("publico" IN (${lista(r.publicos)})), ` +
      `CONSTRAINT "ck_conquistas_publico_criterio" CHECK (NOT ("publico" = 'APADRINHADOS' AND "criterio" = 'FEED_PUBLICACOES')), ` +
      `CONSTRAINT "ck_conquistas_xp" CHECK ("xp" >= 0 AND "xp" <= ${r.xpMax}), ` +
      `CONSTRAINT "ck_conquistas_publicada" CHECK (NOT "ativa" OR "publicada_em" IS NOT NULL))`,
  );
  await qr.query(
    `CREATE INDEX "idx_conquistas_ativa" ON ${s}."conquistas" ("ativa", "programa_codigo")`,
  );

  await qr.query(
    `CREATE TABLE ${s}."conquistas_desbloqueios" (` +
      `"id" uuid NOT NULL DEFAULT gen_random_uuid(), ` +
      `"conquista_id" uuid NOT NULL, ` +
      `"usuario_id" integer NOT NULL, ` +
      `"contexto" character varying(20) NOT NULL, ` +
      `"meta" integer NOT NULL, ` +
      `"progresso" integer NOT NULL, ` +
      `"xp_configurado" integer NOT NULL, ` +
      `"xp_creditado" integer NOT NULL, ` +
      `"movimentacao_id" bigint, ` +
      `"criado_em" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), ` +
      `CONSTRAINT "pk_conquistas_desbloqueios" PRIMARY KEY ("id"), ` +
      `CONSTRAINT "uq_conquistas_desbloqueios_contexto" UNIQUE ("conquista_id", "usuario_id", "contexto"), ` +
      `CONSTRAINT "uq_conquistas_desbloqueios_movimentacao" UNIQUE ("movimentacao_id"), ` +
      // Sempre a `conquistas` real: na criação é a recém-criada; na
      // conferência, a que está sendo comparada.
      `CONSTRAINT "fk_conquistas_desbloqueios_conquista" FOREIGN KEY ("conquista_id") REFERENCES ${g}."conquistas"("id") ON DELETE RESTRICT, ` +
      `CONSTRAINT "fk_conquistas_desbloqueios_usuario" FOREIGN KEY ("usuario_id") REFERENCES ${u}."usuarios"("id") ON DELETE RESTRICT, ` +
      `CONSTRAINT "fk_conquistas_desbloqueios_movimentacao" FOREIGN KEY ("movimentacao_id") REFERENCES ${g}."xp_movimentacoes"("id") ON DELETE RESTRICT, ` +
      // Só desbloqueia com a meta cumprida (progresso real da época).
      `CONSTRAINT "ck_conquistas_desbloqueios_meta" CHECK ("meta" >= 1 AND "progresso" >= "meta"), ` +
      `CONSTRAINT "ck_conquistas_desbloqueios_xp" CHECK ("xp_creditado" >= 0 AND "xp_creditado" <= "xp_configurado"), ` +
      `CONSTRAINT "ck_conquistas_desbloqueios_movimentacao" CHECK (("xp_creditado" = 0) = ("movimentacao_id" IS NULL)))`,
  );
  await qr.query(
    `CREATE INDEX "idx_conquistas_desbloqueios_usuario" ON ${s}."conquistas_desbloqueios" ("usuario_id", "criado_em")`,
  );
  await qr.query(
    `CREATE TRIGGER "tg_conquistas_desbloqueios_somente_insercao" BEFORE UPDATE OR DELETE ON ${s}."conquistas_desbloqueios" ` +
      `FOR EACH ROW EXECUTE FUNCTION ${g}."somente_insercao"()`,
  );
  await qr.query(
    `CREATE TRIGGER "tg_conquistas_desbloqueios_sem_truncate" BEFORE TRUNCATE ON ${s}."conquistas_desbloqueios" ` +
      `FOR EACH STATEMENT EXECUTE FUNCTION ${g}."somente_insercao"()`,
  );
}
