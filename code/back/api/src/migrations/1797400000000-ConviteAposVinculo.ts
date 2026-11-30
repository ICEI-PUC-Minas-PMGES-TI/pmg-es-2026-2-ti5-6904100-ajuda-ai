import type { MigrationInterface, QueryRunner } from 'typeorm';
import { schemaUsuarios } from '../gamificacao/gamificacao.js';

/**
 * Quem perdeu o vínculo guarda o histórico do encontro, mas não vê o que muda
 * depois. Quando o encerramento em `matching_vinculos` não tem data, o
 * convite guarda o instante da primeira alteração que detectou o fim do vínculo.
 */
export class ConviteAposVinculo1797400000000 implements MigrationInterface {
  name = 'ConviteAposVinculo1797400000000';

  async up(qr: QueryRunner): Promise<void> {
    const u = schemaUsuarios(qr.connection);
    await qr.query(
      `ALTER TABLE ${u}."encontro_convites" ADD COLUMN "vinculo_encerrado_em" TIMESTAMP WITH TIME ZONE`,
    );
  }

  async down(qr: QueryRunner): Promise<void> {
    const u = schemaUsuarios(qr.connection);
    const [{ marcados }] = (await qr.query(
      `SELECT EXISTS (SELECT 1 FROM ${u}."encontro_convites" WHERE "vinculo_encerrado_em" IS NOT NULL) AS marcados`,
    )) as Array<{ marcados: boolean }>;
    if (marcados && process.env.MIGRATION_DOWN_DESCARTAR_DADOS !== 'true') {
      throw new Error(
        'Rollback recusado: ex-apadrinhados voltariam a ver alterações feitas depois do fim do vínculo.',
      );
    }
    await qr.query(
      `ALTER TABLE ${u}."encontro_convites" DROP COLUMN "vinculo_encerrado_em"`,
    );
  }
}
