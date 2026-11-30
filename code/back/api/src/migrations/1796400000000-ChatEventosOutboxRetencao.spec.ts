import type { QueryRunner } from 'typeorm';
import { ChatEventosOutboxRetencao1796400000000 } from './1796400000000-ChatEventosOutboxRetencao.js';

describe('ChatEventosOutboxRetencao', () => {
  const migration = new ChatEventosOutboxRetencao1796400000000();

  it('indexa data de criação para expiração de eventos', async () => {
    const query = vi.fn(async () => []);
    const runner = {
      connection: { options: { schema: 'feed' } },
      query,
    } as unknown as QueryRunner;

    await migration.up(runner);

    expect(query).toHaveBeenCalledWith(
      'CREATE INDEX IF NOT EXISTS "idx_chat_event_outbox_criado" ' +
        'ON "feed"."chat_event_outbox" ("criado_em")',
    );
  });

  it('remove o índice ao reverter a migration', async () => {
    const query = vi.fn(async () => []);
    const runner = {
      connection: { options: { schema: 'feed' } },
      query,
    } as unknown as QueryRunner;

    await migration.down(runner);

    expect(query).toHaveBeenCalledWith(
      'DROP INDEX IF EXISTS "feed"."idx_chat_event_outbox_criado"',
    );
  });
});
