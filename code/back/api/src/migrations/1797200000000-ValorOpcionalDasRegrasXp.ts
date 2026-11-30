import type { MigrationInterface, QueryRunner } from 'typeorm';
import { SCHEMA_GAMIFICACAO } from '../gamificacao/gamificacao.js';

const g = `"${SCHEMA_GAMIFICACAO}"`;

/**
 * Só ENCONTRO_REALIZADO tem valor próprio. Missões pagam o XP publicado e
 * cada PucStop paga o próprio XP: as regras dessas ações ficam sem valor.
 */
export class ValorOpcionalDasRegrasXp1797200000000 implements MigrationInterface {
  name = 'ValorOpcionalDasRegrasXp1797200000000';

  async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      ALTER TABLE ${g}."regras_xp_versoes" ALTER COLUMN "valor_xp" DROP NOT NULL;
      ALTER TABLE ${g}."regras_xp_versoes" DROP CONSTRAINT "ck_regras_xp_versoes_valor";
      ALTER TABLE ${g}."regras_xp_versoes" ADD CONSTRAINT "ck_regras_xp_versoes_valor"
        CHECK ("valor_xp" IS NULL OR "valor_xp" > 0);
    `);
  }

  async down(qr: QueryRunner): Promise<void> {
    const [{ semValor }] = (await qr.query(
      `SELECT EXISTS (SELECT 1 FROM ${g}."regras_xp_versoes" WHERE "valor_xp" IS NULL) AS "semValor"`,
    )) as Array<{ semValor: boolean }>;
    if (semValor && process.env.MIGRATION_DOWN_DESCARTAR_DADOS !== 'true') {
      throw new Error(
        'Rollback recusado: versões de regras de XP sem valor precisariam de um valor inventado.',
      );
    }
    await qr.query(`
      UPDATE ${g}."regras_xp_versoes" SET "valor_xp" = 1 WHERE "valor_xp" IS NULL;
      ALTER TABLE ${g}."regras_xp_versoes" DROP CONSTRAINT "ck_regras_xp_versoes_valor";
      ALTER TABLE ${g}."regras_xp_versoes" ADD CONSTRAINT "ck_regras_xp_versoes_valor" CHECK ("valor_xp" > 0);
      ALTER TABLE ${g}."regras_xp_versoes" ALTER COLUMN "valor_xp" SET NOT NULL;
    `);
  }
}
