import type { MigrationInterface, QueryRunner } from 'typeorm';

/** F01: sessões positivas; JWTs anteriores sem sid exigem novo login. */
export class SessoesRevogaveis1797900000000 implements MigrationInterface {
  name = 'SessoesRevogaveis1797900000000';

  async up(qr: QueryRunner): Promise<void> {
    const schema = String(
      (qr.connection.options as { schema?: string }).schema ?? 'feed',
    ).replace(/"/g, '""');
    await qr.query(`CREATE TABLE "${schema}"."auth_sessoes" (
      "id" uuid PRIMARY KEY,
      "email" varchar(255) NOT NULL,
      "criado_em" timestamptz NOT NULL,
      "expira_em" timestamptz NOT NULL,
      "revogado_em" timestamptz,
      CONSTRAINT "ck_auth_sessoes_prazo" CHECK ("expira_em" > "criado_em")
    )`);
    await qr.query(
      `CREATE INDEX "idx_auth_sessoes_expira_em" ON "${schema}"."auth_sessoes" ("expira_em")`,
    );
  }

  async down(qr: QueryRunner): Promise<void> {
    const schema = String(
      (qr.connection.options as { schema?: string }).schema ?? 'feed',
    ).replace(/"/g, '""');
    await qr.query(`DROP TABLE "${schema}"."auth_sessoes"`);
  }
}
