import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ChatImagemUploads1797600000000 implements MigrationInterface {
  name = 'ChatImagemUploads1797600000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const schema =
      (queryRunner.connection.options as { schema?: string }).schema ?? 'feed';
    const s = `"${schema.replaceAll('"', '""')}"`;
    await queryRunner.query(`CREATE TABLE ${s}."chat_imagens_uploads" (
      "imagem_chave" varchar(1024) PRIMARY KEY,
      "criado_em" timestamptz NOT NULL DEFAULT now(),
      "atualizado_em" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(
      `CREATE INDEX "idx_chat_imagem_upload_atualizado" ` +
        `ON ${s}."chat_imagens_uploads" ("atualizado_em")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const schema =
      (queryRunner.connection.options as { schema?: string }).schema ?? 'feed';
    const s = `"${schema.replaceAll('"', '""')}"`;
    const [{ total }] = (await queryRunner.query(
      `SELECT count(*)::int AS total FROM ${s}."chat_imagens_uploads"`,
    )) as Array<{ total: number }>;
    if (total)
      throw new Error(
        'Rollback recusado: há uploads do chat aguardando confirmação ou limpeza.',
      );
    await queryRunner.query(`DROP TABLE ${s}."chat_imagens_uploads"`);
  }
}
