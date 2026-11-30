import type { MigrationInterface, QueryRunner } from 'typeorm';
import { schemaUsuarios } from '../gamificacao/gamificacao.js';

/**
 * Marca as presenças que contaram na realização do encontro. Quem fez
 * check-in e perdeu a elegibilidade antes da realização fica sem a marca:
 * a presença continua guardada como evidência, mas não conta para missões.
 * Encontros já realizados mantêm o comportamento anterior (todas contam),
 * porque a elegibilidade daquele momento não foi registrada.
 */
export class PresencaContabilizada1797100000000 implements MigrationInterface {
  name = 'PresencaContabilizada1797100000000';

  async up(qr: QueryRunner): Promise<void> {
    const u = schemaUsuarios(qr.connection);
    await qr.query(
      `ALTER TABLE ${u}."encontro_presencas" ADD COLUMN "contabilizada_em" TIMESTAMP WITH TIME ZONE`,
    );
    await qr.query(
      `UPDATE ${u}."encontro_presencas" p SET "contabilizada_em" = GREATEST(r."realizado_em", p."confirmado_em")
        FROM ${u}."encontro_realizacoes" r WHERE r."encontro_id" = p."encontro_id"`,
    );
  }

  async down(qr: QueryRunner): Promise<void> {
    const u = schemaUsuarios(qr.connection);
    const [{ excluidas }] = (await qr.query(
      `SELECT EXISTS (SELECT 1 FROM ${u}."encontro_presencas" p
        JOIN ${u}."encontro_realizacoes" r ON r."encontro_id" = p."encontro_id"
        WHERE p."contabilizada_em" IS NULL) AS excluidas`,
    )) as Array<{ excluidas: boolean }>;
    if (excluidas && process.env.MIGRATION_DOWN_DESCARTAR_DADOS !== 'true') {
      throw new Error(
        'Rollback recusado: presenças que perderam a elegibilidade voltariam a contar para missões.',
      );
    }
    await qr.query(
      `ALTER TABLE ${u}."encontro_presencas" DROP COLUMN "contabilizada_em"`,
    );
  }
}
