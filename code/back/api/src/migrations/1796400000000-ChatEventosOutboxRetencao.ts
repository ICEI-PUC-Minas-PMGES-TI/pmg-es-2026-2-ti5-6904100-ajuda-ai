import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ChatEventosOutboxRetencao1796400000000
  implements MigrationInterface
{
  name = 'ChatEventosOutboxRetencao1796400000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const schema = `"${((queryRunner.connection.options as { schema?: string }).schema ?? 'feed').replaceAll('"', '""')}"`;
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_chat_event_outbox_criado" ` +
        `ON ${schema}."chat_event_outbox" ("criado_em")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const schema = `"${((queryRunner.connection.options as { schema?: string }).schema ?? 'feed').replaceAll('"', '""')}"`;
    await queryRunner.query(
      `DROP INDEX IF EXISTS ${schema}."idx_chat_event_outbox_criado"`,
    );
  }
}
