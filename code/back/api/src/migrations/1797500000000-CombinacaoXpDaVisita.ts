import type { MigrationInterface, QueryRunner } from 'typeorm';
import { SCHEMA_GAMIFICACAO } from '../gamificacao/gamificacao.js';

const tabela = `"${SCHEMA_GAMIFICACAO}"."pucstop_coletas"`;

export class CombinacaoXpDaVisita1797500000000 implements MigrationInterface {
  name = 'CombinacaoXpDaVisita1797500000000';

  async up(qr: QueryRunner): Promise<void> {
    await qr.query(`ALTER TABLE ${tabela} ADD COLUMN "combinacao_xp" jsonb`);
  }

  async down(qr: QueryRunner): Promise<void> {
    const [{ usadas }] = (await qr.query(
      `SELECT EXISTS (SELECT 1 FROM ${tabela} WHERE "combinacao_xp" IS NOT NULL) AS usadas`,
    )) as Array<{ usadas: boolean }>;
    if (usadas && process.env.MIGRATION_DOWN_DESCARTAR_DADOS !== 'true') {
      throw new Error(
        'Rollback recusado: as versões de regras aplicadas às visitas seriam descartadas.',
      );
    }
    await qr.query(`ALTER TABLE ${tabela} DROP COLUMN "combinacao_xp"`);
  }
}
