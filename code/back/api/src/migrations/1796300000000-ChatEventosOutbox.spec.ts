import type { QueryRunner } from 'typeorm';
import { ChatEventosOutbox1796300000000 } from './1796300000000-ChatEventosOutbox.js';

function queryRunner(respostas: unknown[] = []) {
  const query = vi.fn(
    async (_sql: string, _parametros?: unknown[]) => respostas.shift() ?? [],
  );
  return {
    queryRunner: {
      connection: { options: { schema: 'feed' } },
      query,
    } as unknown as QueryRunner,
    query,
  };
}

describe('ChatEventosOutbox', () => {
  const migration = new ChatEventosOutbox1796300000000();

  it('cria tabela e índice com segurança em uma repetição', async () => {
    const { queryRunner: runner, query } = queryRunner();

    await migration.up(runner);

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain(
      'CREATE TABLE IF NOT EXISTS "feed"."chat_event_outbox"',
    );
    expect(query.mock.calls[0][0]).toContain(
      'CREATE INDEX IF NOT EXISTS "idx_chat_event_outbox_pendente"',
    );
  });

  it('permite rollback idempotente quando a tabela já não existe', async () => {
    const { queryRunner: runner, query } = queryRunner([[]]);

    await migration.down(runner);

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain('information_schema.tables');
  });

  it('remove a outbox com eventos pendentes durante rollback', async () => {
    const { queryRunner: runner, query } = queryRunner([[{ '?column?': 1 }]]);

    await migration.down(runner);

    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][0]).toContain(
      'DROP TABLE IF EXISTS "feed"."chat_event_outbox"',
    );
  });
});
