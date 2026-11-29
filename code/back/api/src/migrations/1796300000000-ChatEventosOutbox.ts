import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ChatEventosOutbox1796300000000 implements MigrationInterface {
  name = 'ChatEventosOutbox1796300000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const schema =
      `"${((queryRunner.connection.options as { schema?: string }).schema ?? 'feed').replaceAll('"', '""')}"`;
    await queryRunner.query(`
      CREATE TABLE ${schema}."chat_event_outbox" (
        "id" uuid NOT NULL,
        "chat_id" integer NOT NULL,
        "revisao" integer NOT NULL,
        "criado_em" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "publicado_em" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "pk_chat_event_outbox" PRIMARY KEY ("id"),
        CONSTRAINT "ck_chat_event_outbox_revisao" CHECK ("revisao" >= 0),
        CONSTRAINT "fk_chat_event_outbox_chat" FOREIGN KEY ("chat_id")
          REFERENCES ${schema}."chats"("id") ON DELETE CASCADE
      );
      CREATE INDEX "idx_chat_event_outbox_pendente"
        ON ${schema}."chat_event_outbox" ("publicado_em", "criado_em");
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const schemaNome =
      (queryRunner.connection.options as { schema?: string }).schema ?? 'feed';
    const schema = `"${schemaNome.replaceAll('"', '""')}"`;
    const [{ pendentes }] = (await queryRunner.query(
      `SELECT count(*)::int AS pendentes FROM ${schema}."chat_event_outbox" WHERE "publicado_em" IS NULL`,
    )) as Array<{ pendentes: number }>;
    if (pendentes)
      throw new Error(
        `Rollback recusado: ${pendentes} evento(s) de chat ainda aguardam publicação.`,
      );
    await queryRunner.query(
      `DROP INDEX ${schema}."idx_chat_event_outbox_pendente"; DROP TABLE ${schema}."chat_event_outbox"`,
    );
  }
}
