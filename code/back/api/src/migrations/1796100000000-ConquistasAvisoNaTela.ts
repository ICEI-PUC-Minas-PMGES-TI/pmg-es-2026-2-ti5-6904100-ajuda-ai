import type { MigrationInterface, QueryRunner } from 'typeorm';
import {
  diferencasDeEstrutura,
  marcaCriadoPor,
  migrationRegistrada,
  tabelasExistentes,
} from '../database/estrutura-migrations.js';

const NOME = 'ConquistasAvisoNaTela1796100000000';
/** Nome anterior, antes da renomeação para depois da Sprint-6. */
const LEGADA = 'ConquistasAvisoNaTela1795400000000';
const SCHEMA = 'gamificacao';
const g = `"${SCHEMA}"`;
const TABELA = 'conquistas_desbloqueios_vistos';

/**
 * Aviso na tela das conquistas (F32): `conquistas_desbloqueios_vistos`
 * registra quando o aluno já viu o aviso "Nova!" de um desbloqueio na
 * coleção. Assim o aviso sai mesmo quando o desbloqueio veio de outra rota
 * (feed, missão, totem) e não da consulta à coleção.
 *
 * Tabela à parte, só de inserção, para `conquistas_desbloqueios` continuar
 * imutável. PK no desbloqueio: o aviso é mostrado uma vez só, mesmo com duas
 * consultas simultâneas (`INSERT ... ON CONFLICT DO NOTHING RETURNING`).
 * Desbloqueios anteriores a esta migration ficam como já vistos.
 *
 * Era `1795400000000`, o mesmo timestamp de `RevisaoRecibosChat` da
 * Sprint-6; renomeada para logo depois de `CriaConquistas1796000000000`.
 * Estados aceitos pelo `up`:
 * - sem a tabela: cria, marca como desta migration e faz o backfill;
 * - com a tabela idêntica à DDL abaixo: adota (criada pela versão antiga),
 *   sem refazer o backfill, que a versão antiga já fez;
 * - com estrutura diferente: recusa listando as diferenças, sem alterar nada.
 *
 * O `down` só remove a tabela criada por esta migration; a adotada fica.
 */
export class ConquistasAvisoNaTela1796100000000 implements MigrationInterface {
  name = NOME;

  async up(qr: QueryRunner): Promise<void> {
    const criar = (alvo: string) => criarTabela(qr, `"${alvo}"`);
    if ((await tabelasExistentes(qr, SCHEMA, [TABELA])).length > 0) {
      const diferencas = await diferencasDeEstrutura(
        qr,
        SCHEMA,
        [TABELA],
        criar,
      );
      if (diferencas.length > 0) {
        throw new Error(
          `${NOME}: ${SCHEMA}.${TABELA} já existe com estrutura diferente da esperada; nada foi alterado:\n- ${diferencas.join('\n- ')}`,
        );
      }
      return;
    }
    await criar(SCHEMA);
    await qr.query(
      `COMMENT ON TABLE ${g}."${TABELA}" IS '${marcaCriadoPor(NOME)}'`,
    );
    await qr.query(
      `INSERT INTO ${g}."${TABELA}" ("desbloqueio_id", "visto_em") ` +
        `SELECT "id", "criado_em" FROM ${g}."conquistas_desbloqueios"`,
    );
  }

  async down(qr: QueryRunner): Promise<void> {
    if ((await tabelasExistentes(qr, SCHEMA, [TABELA])).length === 0) return;
    const [linha] = (await qr.query(
      `SELECT obj_description('${SCHEMA}.${TABELA}'::regclass, 'pg_class') AS comentario`,
    )) as Array<{ comentario: string | null }>;
    const criadaPorEsta = linha?.comentario === marcaCriadoPor(NOME);
    // Adotada da versão antiga (registrada com o nome legado): fica.
    if (!criadaPorEsta && (await migrationRegistrada(qr, LEGADA))) return;
    // Só perde a marca de "aviso já visto"; desbloqueios e XP ficam.
    await qr.query(`DROP TABLE ${g}."${TABELA}"`);
  }
}

/** DDL única: cria no schema `s` (o real ou o temporário da conferência). */
async function criarTabela(qr: QueryRunner, s: string): Promise<void> {
  await qr.query(
    `CREATE TABLE ${s}."${TABELA}" (` +
      `"desbloqueio_id" uuid NOT NULL, ` +
      `"visto_em" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), ` +
      `CONSTRAINT "pk_conquistas_desbloqueios_vistos" PRIMARY KEY ("desbloqueio_id"), ` +
      // Sempre o desbloqueio real (na conferência, o mesmo do banco comparado).
      `CONSTRAINT "fk_conquistas_desbloqueios_vistos_desbloqueio" FOREIGN KEY ("desbloqueio_id") ` +
      `REFERENCES ${g}."conquistas_desbloqueios"("id") ON DELETE RESTRICT)`,
  );
  await qr.query(
    `CREATE TRIGGER "tg_conquistas_desbloqueios_vistos_somente_insercao" BEFORE UPDATE OR DELETE ON ${s}."${TABELA}" ` +
      `FOR EACH ROW EXECUTE FUNCTION ${g}."somente_insercao"()`,
  );
}
