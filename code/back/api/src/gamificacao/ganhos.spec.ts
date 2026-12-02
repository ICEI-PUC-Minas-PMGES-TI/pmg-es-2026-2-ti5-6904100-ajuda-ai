import { usoDoCiclo } from './ganhos.js';

describe('usoDoCiclo', () => {
  it('soma o uso semanal pela semana da conclusão, não pelo relógio do banco', async () => {
    const query = vi.fn(async () => [{ totens: 0, geral: 0, semana: 40 }]);

    const uso = await usoDoCiclo({ query }, 7, '2026/2', '2026-11-30');

    expect(uso.missoesSemana).toBe(40);
    const [[sql, params]] = query.mock.calls as unknown as Array<
      [string, unknown[]]
    >;
    expect(sql).toContain(`right(mv."chave_idempotencia", 11) = ':' || $3`);
    expect(sql).not.toContain('now()');
    expect(params).toEqual([7, '2026/2', '2026-11-30']);
  });

  it('sem semana informada usa a semana de agora, calculada na API', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-07T02:30:00.000Z'));
    try {
      const query = vi.fn(async () => [{ totens: 0, geral: 0, semana: 0 }]);
      await usoDoCiclo({ query }, 7, '2026/2');
      // 06/12 às 23h30 em Brasília ainda é a semana que começou em 30/11.
      expect((query.mock.calls[0] as unknown[])[1]).toEqual([
        7,
        '2026/2',
        '2026-11-30',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
