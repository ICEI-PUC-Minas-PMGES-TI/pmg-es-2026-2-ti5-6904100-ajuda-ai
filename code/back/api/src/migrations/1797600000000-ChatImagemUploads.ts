import type { MigrationInterface, QueryRunner } from 'typeorm';

function schemaDe(queryRunner: QueryRunner): string {
  const schema =
    (queryRunner.connection.options as { schema?: string }).schema ?? 'feed';
  return `"${schema.replaceAll('"', '""')}"`;
}

export class ChatImagemUploads1797600000000 implements MigrationInterface {
  name = 'ChatImagemUploads1797600000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const s = schemaDe(queryRunner);
    // Idempotente como as demais migrations do chat: uma execução parcial ou
    // um ambiente já sincronizado não impedem a aplicação.
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS ${s}."chat_imagens_uploads" (
      "imagem_chave" varchar(1024) PRIMARY KEY,
      "criado_em" timestamptz NOT NULL DEFAULT now(),
      "atualizado_em" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_chat_imagem_upload_atualizado" ` +
        `ON ${s}."chat_imagens_uploads" ("atualizado_em")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const schemaNome =
      (queryRunner.connection.options as { schema?: string }).schema ?? 'feed';
    const s = schemaDe(queryRunner);
    const tabela = (await queryRunner.query(
      `SELECT 1 FROM information_schema.tables ` +
        `WHERE table_schema = $1 AND table_name = 'chat_imagens_uploads'`,
      [schemaNome],
    )) as unknown[];
    if (!tabela.length) return;
    const [{ total }] = (await queryRunner.query(
      `SELECT count(*)::int AS total FROM ${s}."chat_imagens_uploads"`,
    )) as Array<{ total: number }>;
    if (total)
      throw new Error(
        'Rollback recusado: há uploads do chat aguardando confirmação ou limpeza.',
      );
    await queryRunner.query(`DROP TABLE IF EXISTS ${s}."chat_imagens_uploads"`);
  }
}
