import type { QueryRunner } from 'typeorm';
import { ChatImagemUploads1797600000000 } from './1797600000000-ChatImagemUploads.js';

function queryRunner(respostas: unknown[] = []) {
  const query = vi.fn(
    async (_sql: string, _parametros?: unknown[]) => respostas.shift() ?? [],
  );
  return {
    runner: {
      connection: { options: { schema: 'feed' } },
      query,
    } as unknown as QueryRunner,
    query,
  };
}

describe('ChatImagemUploads', () => {
  const migration = new ChatImagemUploads1797600000000();

  it('cria tabela e índice de forma idempotente', async () => {
    const { runner, query } = queryRunner();

    await migration.up(runner);

    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toContain(
      'CREATE TABLE IF NOT EXISTS "feed"."chat_imagens_uploads"',
    );
    expect(query.mock.calls[1][0]).toContain(
      'CREATE INDEX IF NOT EXISTS "idx_chat_imagem_upload_atualizado"',
    );
  });

  it('não faz nada no rollback quando a tabela já não existe', async () => {
    const { runner, query } = queryRunner([[]]);

    await migration.down(runner);

    expect(query).toHaveBeenCalledTimes(1);
  });

  it('recusa rollback com uploads pendentes', async () => {
    const { runner } = queryRunner([[{ '?column?': 1 }], [{ total: 2 }]]);

    await expect(migration.down(runner)).rejects.toThrow(/Rollback recusado/);
  });

  it('remove a tabela vazia no rollback', async () => {
    const { runner, query } = queryRunner([[{ '?column?': 1 }], [{ total: 0 }]]);

    await migration.down(runner);

    expect(query.mock.calls[2][0]).toBe(
      'DROP TABLE IF EXISTS "feed"."chat_imagens_uploads"',
    );
  });
});
