import type { MigrationInterface, QueryRunner } from 'typeorm';
import { schemaUsuarios } from '../gamificacao/gamificacao.js';

/**
 * Prova presencial do encontro: o app do padrinho mostra um código que muda
 * a cada minuto (HMAC do segredo do encontro) e o apadrinhado o digita no
 * check-in, além do GPS. O segredo nunca sai do servidor.
 *
 * - `encontros.segredo_presenca`: 256 bits do gerador seguro do PostgreSQL
 *   (`gen_random_uuid`, PG 13+). Default volátil: cada encontro, inclusive os
 *   existentes, recebe o seu.
 * - `encontro_presencas.confirmada_por_codigo`: evidência de que a presença do
 *   apadrinhado passou pelo código. Presenças anteriores ficam `false`.
 * - `encontro_tentativas_codigo`: códigos errados, para limitar tentativas.
 */
export class CodigoDePresenca1797300000000 implements MigrationInterface {
  name = 'CodigoDePresenca1797300000000';

  async up(qr: QueryRunner): Promise<void> {
    const u = schemaUsuarios(qr.connection);
    await qr.query(
      `ALTER TABLE ${u}."encontros" ADD COLUMN "segredo_presenca" text NOT NULL ` +
        `DEFAULT (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))`,
    );
    await qr.query(
      `ALTER TABLE ${u}."encontro_presencas" ADD COLUMN "confirmada_por_codigo" boolean NOT NULL DEFAULT false`,
    );
    await qr.query(
      `CREATE TABLE ${u}."encontro_tentativas_codigo" (` +
        `"id" bigserial NOT NULL, ` +
        `"encontro_id" uuid NOT NULL, ` +
        `"usuario_id" integer NOT NULL, ` +
        `"criado_em" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "pk_encontro_tentativas_codigo" PRIMARY KEY ("id"), ` +
        `CONSTRAINT "fk_encontro_tentativas_encontro" FOREIGN KEY ("encontro_id") REFERENCES ${u}."encontros"("id") ON DELETE CASCADE, ` +
        `CONSTRAINT "fk_encontro_tentativas_usuario" FOREIGN KEY ("usuario_id") REFERENCES ${u}."usuarios"("id") ON DELETE CASCADE)`,
    );
    await qr.query(
      `CREATE INDEX "idx_encontro_tentativas_codigo" ON ${u}."encontro_tentativas_codigo" ("encontro_id", "usuario_id", "criado_em")`,
    );
  }

  async down(qr: QueryRunner): Promise<void> {
    const u = schemaUsuarios(qr.connection);
    const [{ provas }] = (await qr.query(
      `SELECT EXISTS (SELECT 1 FROM ${u}."encontro_presencas" WHERE "confirmada_por_codigo") AS provas`,
    )) as Array<{ provas: boolean }>;
    if (provas && process.env.MIGRATION_DOWN_DESCARTAR_DADOS !== 'true') {
      throw new Error(
        'Rollback recusado: a evidência de presenças confirmadas por código seria descartada.',
      );
    }
    // Tentativas erradas só servem ao limite de tentativas: podem sair.
    await qr.query(`DROP TABLE ${u}."encontro_tentativas_codigo"`);
    await qr.query(
      `ALTER TABLE ${u}."encontro_presencas" DROP COLUMN "confirmada_por_codigo"`,
    );
    await qr.query(
      `ALTER TABLE ${u}."encontros" DROP COLUMN "segredo_presenca"`,
    );
  }
}
