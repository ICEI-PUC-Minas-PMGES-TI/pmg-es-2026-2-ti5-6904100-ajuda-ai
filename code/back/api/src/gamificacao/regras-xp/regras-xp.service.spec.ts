import type { DataSource } from 'typeorm';
import { LIMITES } from '../economia.js';
import { RegrasXpService } from './regras-xp.service.js';

const autor = 'renata@pucminas.edu.br';
const encontro = 'ENCONTRO_REALIZADO';
const visita = 'VISITA_PUCSTOP';
const missao = 'MISSAO_PUCSTOPS';
const valores = { valorXp: 30, elegibilidade: 'todos' } as const;

function prepararServico() {
  const query = vi.fn();
  const manager = { query };
  const dados = {
    query,
    manager,
    transaction: vi.fn(async (executar: (m: typeof manager) => unknown) =>
      executar(manager),
    ),
  };
  return {
    query,
    servico: new RegrasXpService(dados as unknown as DataSource),
  };
}

describe(RegrasXpService.name, () => {
  it('insere nova versão e altera só o ponteiro do catálogo', async () => {
    const { query, servico } = prepararServico();
    const anterior = {
      id: 10,
      regra_id: 1,
      versao: 1,
      valor_xp: 30,
      elegibilidade: 'todos',
      limite_repeticoes: 2,
      combinavel_com: ['MISSAO_ENCONTRO'],
      criado_por: autor,
      criado_em: '2026-11-22T12:00:00.000Z',
    };
    const nova = { ...anterior, id: 11, versao: 2, valor_xp: 50 };
    query
      .mockResolvedValueOnce([{ id: 1, acao: encontro, versao_atual: 1 }])
      .mockResolvedValueOnce([anterior])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 1, versaoAtual: 2, versao: nova, versoes: [nova, anterior] },
      ]);

    const regra = await servico.atualizar(
      1,
      { ...valores, valorXp: 50 },
      autor,
    );

    expect(query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('FOR UPDATE'),
      [1],
    );
    expect(query).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining('INSERT INTO "gamificacao"."regras_xp_versoes"'),
      [1, 2, 50, 'todos', 2, JSON.stringify(['MISSAO_ENCONTRO']), autor],
    );
    expect(query).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining(
        'UPDATE "gamificacao"."regras_xp" SET "versao_atual"',
      ),
      [1, 2],
    );
    expect(query.mock.calls.map(([sql]) => sql).join('\n')).not.toMatch(
      /(?:UPDATE|DELETE FROM) "gamificacao"\."regras_xp_versoes"/,
    );
    expect(regra.versaoAtual).toBe(2);
    expect(regra.versoes).toMatchObject([
      { versao: 2, valorXp: 50 },
      {
        versao: 1,
        valorXp: 30,
        limiteRepeticoes: 2,
        combinavelCom: ['MISSAO_ENCONTRO'],
      },
    ]);
  });

  it.each([
    ['ação ativa', [{ id: 1, ativo: true, versao_atual: 1 }]],
    ['violação do UNIQUE em criação concorrente', []],
  ])('retorna 409 acao-duplicada para %s', async (_, existentes) => {
    const { query, servico } = prepararServico();
    query.mockResolvedValueOnce(existentes).mockRejectedValueOnce({
      driverError: { code: '23505', constraint: 'uq_regras_xp_acao_programa' },
    });

    await expect(
      servico.criar({ acao: encontro, ...valores }, autor),
    ).rejects.toMatchObject({
      response: { statusCode: 409, motivo: 'acao-duplicada' },
    });
  });

  it('propaga violações de unicidade que não são da ação', async () => {
    const { query, servico } = prepararServico();
    const erro = { code: '23505', constraint: 'uq_regras_xp_versao' };
    query.mockResolvedValueOnce([]).mockRejectedValueOnce(erro);

    await expect(
      servico.criar({ acao: encontro, ...valores }, autor),
    ).rejects.toBe(erro);
  });

  it.each([
    { configuracao: [], xp: 70 },
    { configuracao: [encontro], xp: 70 },
    { configuracao: [visita], xp: 100 },
  ])(
    'seleciona $xp XP para visita e missão com configuração $configuracao',
    async ({ configuracao, xp }) => {
      const { query, servico } = prepararServico();
      const regras = [
        { acao: visita, regraId: 1, versao: 1, ...valores, combinavelCom: [] },
        {
          acao: missao,
          regraId: 2,
          versao: 3,
          ...valores,
          valorXp: 70,
          combinavelCom: configuracao,
        },
      ];
      query
        .mockResolvedValueOnce([...regras])
        .mockResolvedValueOnce([...regras].reverse());

      const ganhos = await servico.selecionarGanhosDoEvento([visita, missao]);
      expect(
        ganhos.reduce((total, ganho) => total + (ganho.valorXp ?? 0), 0),
      ).toBe(xp);
      expect(ganhos[0]).toMatchObject({ acao: missao, regraId: 2, versao: 3 });
      expect(await servico.selecionarGanhosDoEvento([missao, visita])).toEqual(
        ganhos,
      );
    },
  );

  it.each([
    [
      'valor em ação sem valor próprio',
      { acao: missao, ...valores },
      'MISSAO_PUCSTOPS não usa valorXp: a missão paga o XP com que foi publicada',
    ],
    [
      'valor na visita a PucStop',
      { acao: visita, valorXp: 10 },
      'VISITA_PUCSTOP não usa valorXp: cada PucStop paga o próprio XP',
    ],
    [
      'elegibilidade na visita a PucStop',
      { acao: visita, elegibilidade: 'padrinho' as const },
      'VISITA_PUCSTOP só configura a combinação com outras ações: sem elegibilidade nem limite de repetições',
    ],
    [
      'limite na visita a PucStop',
      { acao: visita, limiteRepeticoes: 3 },
      'VISITA_PUCSTOP só configura a combinação com outras ações: sem elegibilidade nem limite de repetições',
    ],
    [
      'encontro sem valor',
      { acao: encontro, elegibilidade: 'todos' as const },
      'valorXp é obrigatório para ENCONTRO_REALIZADO',
    ],
  ])('recusa %s antes de tocar no banco', async (_, dados, mensagem) => {
    const { query, servico } = prepararServico();

    await expect(servico.criar(dados, autor)).rejects.toMatchObject({
      status: 400,
      response: { message: [mensagem] },
    });
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    [visita, 'MISSAO_ENCONTRO', 'MISSAO_PUCSTOPS'],
    [encontro, 'VISITA_PUCSTOP', 'MISSAO_ENCONTRO'],
    [missao, 'ENCONTRO_REALIZADO', 'VISITA_PUCSTOP'],
  ])(
    '%s recusa combinar com %s, que o cálculo não consulta',
    async (acao, invalida, valida) => {
      const { query, servico } = prepararServico();
      const base = acao === encontro ? { valorXp: 10 } : {};

      await expect(
        servico.criar({ acao, ...base, combinavelCom: [invalida] }, autor),
      ).rejects.toMatchObject({
        status: 400,
        response: {
          message: [
            `${acao} só combina com ${valida}: a combinação com ${invalida} não é consultada`,
          ],
        },
      });
      expect(query).not.toHaveBeenCalled();

      query.mockResolvedValueOnce([{ id: 1, acao, versao_atual: 1 }]);
      await expect(
        servico.atualizar(1, { ...base, combinavelCom: [invalida] }, autor),
      ).rejects.toMatchObject({ status: 400 });
    },
  );

  describe('edição parcial', () => {
    function editar(acao: string, atual: Record<string, unknown>) {
      const { query, servico } = prepararServico();
      query
        .mockResolvedValueOnce([{ id: 1, acao, versao_atual: 1 }])
        .mockResolvedValueOnce([atual])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ versao: {}, versoes: [] }]);
      const inserida = () =>
        query.mock.calls.find(([sql]) =>
          String(sql).includes('INSERT INTO "gamificacao"."regras_xp_versoes"'),
        )?.[1];
      return { servico, inserida };
    }

    it('não copia da versão atual o que a visita não usa nem a combinação que o cálculo ignora', async () => {
      const { servico, inserida } = editar(visita, {
        valor_xp: 10,
        elegibilidade: 'padrinho',
        limite_repeticoes: 3,
        combinavel_com: ['MISSAO_ENCONTRO', 'MISSAO_PUCSTOPS'],
      });

      await servico.atualizar(1, {}, autor);

      expect(inserida()).toEqual([
        1,
        2,
        null,
        'todos',
        null,
        JSON.stringify(['MISSAO_PUCSTOPS']),
        autor,
      ]);
    });

    it('mantém valor, elegibilidade e combinação omitidos no encontro', async () => {
      const { servico, inserida } = editar(encontro, {
        valor_xp: 40,
        elegibilidade: 'padrinho',
        limite_repeticoes: 2,
        combinavel_com: ['MISSAO_ENCONTRO'],
      });

      await servico.atualizar(1, { limiteRepeticoes: 5 }, autor);

      expect(inserida()).toEqual([
        1,
        2,
        40,
        'padrinho',
        5,
        JSON.stringify(['MISSAO_ENCONTRO']),
        autor,
      ]);
    });

    it('descarta o valor antigo de uma regra de missão e mantém a elegibilidade', async () => {
      const { servico, inserida } = editar(missao, {
        valor_xp: 12,
        elegibilidade: 'padrinho',
        limite_repeticoes: 1,
        combinavel_com: [],
      });

      await servico.atualizar(1, { limiteRepeticoes: null }, autor);

      expect(inserida()).toEqual([1, 2, null, 'padrinho', null, '[]', autor]);
    });

    it('recusa tirar o valor do encontro', async () => {
      const { servico, inserida } = editar(encontro, {
        valor_xp: 40,
        elegibilidade: 'todos',
        limite_repeticoes: null,
        combinavel_com: [],
      });

      await expect(
        servico.atualizar(1, { valorXp: null }, autor),
      ).rejects.toMatchObject({
        status: 400,
        response: {
          message: ['valorXp é obrigatório para ENCONTRO_REALIZADO'],
        },
      });
      expect(inserida()).toBeUndefined();
    });
  });

  it('grava a regra de missão sem valor: a missão paga o XP publicado', async () => {
    const { query, servico } = prepararServico();
    query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 1 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ versao: {}, versoes: [] }]);

    await servico.criar(
      { acao: missao, elegibilidade: 'padrinho', limiteRepeticoes: 2 },
      autor,
    );

    expect(query).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining('INSERT INTO "gamificacao"."regras_xp_versoes"'),
      [1, 1, null, 'padrinho', 2, '[]', autor],
    );
  });

  it.each([[encontro, LIMITES.geralPorCiclo]])(
    'aplica teto de %s na criação e na atualização',
    async (acao, teto) => {
      const { query, servico } = prepararServico();
      const acima = { ...valores, valorXp: teto + 1 };

      await expect(
        servico.criar({ acao, ...acima }, autor),
      ).rejects.toMatchObject({ status: 400 });
      expect(query).not.toHaveBeenCalled();

      query.mockResolvedValueOnce([{ id: 1, acao, versao_atual: 1 }]);
      await expect(servico.atualizar(1, acima, autor)).rejects.toMatchObject({
        status: 400,
      });
      expect(query).toHaveBeenCalledTimes(1);

      query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 1 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ versao: {}, versoes: [] }]);
      await servico.criar({ acao, ...valores, valorXp: teto }, autor);
      expect(query).toHaveBeenNthCalledWith(
        4,
        expect.stringContaining(
          'INSERT INTO "gamificacao"."regras_xp_versoes"',
        ),
        [1, 1, teto, 'todos', null, '[]', autor],
      );
    },
  );

  it('busca só a versão atual da regra ativa e devolve o contrato de valorVigente', async () => {
    const { query, servico } = prepararServico();
    query
      .mockResolvedValueOnce([
        {
          acao: encontro,
          regraId: 1,
          versao: 2,
          ...valores,
          combinavelCom: [missao],
        },
      ])
      .mockResolvedValueOnce([]);

    await expect(
      servico.valorVigente(encontro, undefined, '2026/2'),
    ).resolves.toEqual({
      regraId: 1,
      versao: 2,
      ...valores,
    });
    expect(query).toHaveBeenNthCalledWith(
      1,
      expect.stringMatching(/v\."versao" = r\."versao_atual" WHERE r\."ativo"/),
      [[encontro], '2026/2'],
    );
    expect(query.mock.calls[0][0]).toMatch(
      /DISTINCT ON \(r\."acao"\)[\s\S]*r\."programa" IS NULL OR r\."programa" = \$2[\s\S]*ORDER BY r\."acao", \(r\."programa" IS NULL\)/,
    );
    await expect(servico.valorVigente('SEM_REGRA_ATIVA')).resolves.toBeNull();
  });
});
