import { HTTP_CODE_METADATA } from '@nestjs/common/constants.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { DataSource } from 'typeorm';
import type { NotificacoesService } from '../notificacoes/notificacoes.service.js';
import { EncontrosController } from './encontros.controller.js';
import { CriarEncontroDto, EditarEncontroDto } from './encontros.dto.js';
import {
  codigoConfere,
  codigoDePresenca,
  recusa,
  versaoDaAgenda,
} from './encontros.js';
import { EncontrosService } from './encontros.service.js';

const PUCSTOP = '8f14e45f-ceea-467a-9c35-1b0b9c3f1a2b';
const ENCONTRO = '6f1c2b0e-3d7a-4c61-9a52-1b8e0f4d2a77';
const PADRINHO = 7;
const APADRINHADO = 9;

const inicio = new Date('2026-12-03T18:00:00.000Z');
const fim = new Date('2026-12-03T19:00:00.000Z');

interface Cenario {
  /** Encontros agendados do organizador que se sobrepõem ao período. */
  sobrepostos?: unknown[];
  /** Apadrinhados ainda vinculados ao organizador. */
  vinculados?: Array<{ id: number; nome: string }>;
}

function prepararServico(cenario: Cenario = {}) {
  const query = vi.fn();
  const marcacoes: unknown[] = [];
  // Na transação, trava de agenda, busca de sobrepostos e de vinculados
  // respondem pelo cenário; o resto segue a sequência de cada teste.
  const infra = vi.fn(async (sql: string, parametros?: unknown[]) => {
    if (sql.includes('pg_advisory_xact_lock')) return [];
    if (sql.includes('"programas" WHERE "codigo" = $1 FOR SHARE')) return [];
    if (
      sql.startsWith('SELECT EXISTS (') &&
      sql.includes('AS "organizador_ativo"')
    )
      return [{ organizador_ativo: true }];
    if (sql.includes('"vinculo_encerrado_em" = CASE')) {
      marcacoes.push(parametros);
      return [];
    }
    if (sql.includes('AS "convidados"')) return cenario.sobrepostos ?? [];
    if (sql.includes('DISTINCT ua."id"')) {
      return cenario.vinculados ?? [{ id: APADRINHADO, nome: 'Camila' }];
    }
    return query(sql, parametros);
  });
  const manager = { query: infra };
  const criar = vi.fn(async (_id: number, _aviso: unknown) => undefined);
  const dados = {
    options: { schema: 'feed' },
    query,
    manager,
    transaction: vi.fn(async (executar: (m: typeof manager) => unknown) =>
      executar(manager),
    ),
  };
  return {
    query,
    infra,
    marcacoes,
    criar,
    servico: new EncontrosService(
      dados as unknown as DataSource,
      {
        criarParaUsuarios: async (
          _executor: unknown,
          usuarios: number[],
          aviso: unknown,
        ) => {
          for (const id of usuarios) await criar(id, aviso);
        },
      } as unknown as NotificacoesService,
    ),
  };
}

function linhaEncontro(extra: Record<string, unknown> = {}) {
  return {
    id: ENCONTRO,
    programa: '2026/2',
    organizador_id: PADRINHO,
    organizador_nome: 'Thiago',
    organizador_presenca: null,
    organizador_ativo: true,
    pucstop_id: PUCSTOP,
    pucstop_nome: 'Totem da Praça',
    pucstop_ativo: true,
    pucstop_anterior_ativo: null,
    inicio,
    fim,
    descricao: null,
    status: 'agendado',
    cancelado_em: null,
    realizado: false,
    convites: [
      {
        usuarioId: APADRINHADO,
        nome: 'Camila',
        resposta: 'aceito',
        respondidoEm: '2026-12-01T12:00:00.000Z',
        presenteEm: null,
      },
    ],
    historico: [],
    vinculado: true,
    ...extra,
  };
}

const estadoSalvo = {
  estado: {
    inicio: '2026-12-03T15:00:00-03:00',
    fim: '2026-12-03T16:00:00-03:00',
    pucstopId: PUCSTOP,
    local: 'Totem da Praça',
    descricao: null,
  },
  respostas: [
    {
      usuarioId: APADRINHADO,
      nome: 'Camila',
      resposta: 'aceito',
      respondidoEm: '2026-12-01T09:00:00-03:00',
    },
  ],
};

function insercaoDeHistorico(query: ReturnType<typeof vi.fn>) {
  return query.mock.calls.find(([sql]) =>
    String(sql).includes('INSERT INTO "feed"."encontro_alteracoes"'),
  );
}

const novo = {
  pucstopId: PUCSTOP,
  inicio: inicio.toISOString(),
  fim: fim.toISOString(),
  apadrinhadoIds: [APADRINHADO],
};

function encontroTravado(extra: Record<string, unknown> = {}) {
  return {
    id: ENCONTRO,
    programa: '2026/2',
    organizador_id: PADRINHO,
    pucstop_id: PUCSTOP,
    inicio,
    fim,
    descricao: null,
    status: 'agendado',
    ...extra,
  };
}

const ontem = {
  inicio: new Date('2026-11-30T18:00:00.000Z'),
  fim: new Date('2026-11-30T19:00:00.000Z'),
};

describe(EncontrosService.name, () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('recusa convidado sem vínculo ativo com o padrinho', async () => {
    const { infra, query, criar, servico } = prepararServico();

    await expect(
      servico.criar(PADRINHO, { ...novo, apadrinhadoIds: [APADRINHADO, 99] }),
    ).rejects.toMatchObject({
      response: { motivo: 'nao-vinculado', apadrinhadoIds: [99] },
    });
    const sqls = infra.mock.calls.map(([sql]) => sql);
    expect(sqls.findIndex((sql) => sql.includes('FOR SHARE'))).toBeLessThan(
      sqls.findIndex((sql) => sql.includes('matching_vinculos')),
    );
    expect(query).not.toHaveBeenCalled();
    expect(criar).not.toHaveBeenCalled();
  });

  it('recusa PucStop desativado ao marcar o encontro', async () => {
    const { query, servico } = prepararServico();
    query.mockResolvedValueOnce([{ id: PUCSTOP, ativo: false }]);

    await expect(servico.criar(PADRINHO, novo)).rejects.toMatchObject({
      response: { motivo: 'pucstop-inativo' },
    });
  });

  it('recusa período invertido antes de tocar no banco', async () => {
    const { query, servico } = prepararServico();

    await expect(
      servico.criar(PADRINHO, { ...novo, fim: novo.inicio }),
    ).rejects.toMatchObject({ response: { motivo: 'periodo-invalido' } });
    expect(query).not.toHaveBeenCalled();
  });

  it('recusa marcar um encontro que já terminou antes de tocar no banco', async () => {
    const { query, servico } = prepararServico();

    await expect(
      servico.criar(PADRINHO, {
        ...novo,
        inicio: ontem.inicio.toISOString(),
        fim: ontem.fim.toISOString(),
      }),
    ).rejects.toMatchObject({ response: { motivo: 'periodo-invalido' } });
    expect(query).not.toHaveBeenCalled();
  });

  it('avisa os convidados ao criar o encontro', async () => {
    const { query, criar, servico } = prepararServico();
    query
      .mockResolvedValueOnce([{ id: PUCSTOP, ativo: true }])
      .mockResolvedValueOnce([{ id: ENCONTRO }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([linhaEncontro()]);

    const encontro = await servico.criar(PADRINHO, novo);

    expect(encontro.id).toBe(ENCONTRO);
    expect(criar).toHaveBeenCalledWith(
      APADRINHADO,
      expect.objectContaining({
        tipo: 'CONVITE_ENCONTRO',
        chave: `encontro-convite:${ENCONTRO}`,
      }),
    );
  });

  it('reabre os convites e avisa quando o horário muda', async () => {
    const { query, criar, servico } = prepararServico();
    const outroInicio = new Date('2026-12-04T18:00:00.000Z');
    query
      .mockResolvedValueOnce([
        {
          id: ENCONTRO,
          programa: '2026/2',
          organizador_id: PADRINHO,
          pucstop_id: PUCSTOP,
          inicio,
          fim,
          descricao: null,
          status: 'agendado',
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([estadoSalvo])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([linhaEncontro({ inicio: outroInicio })]);

    await servico.editar(PADRINHO, ENCONTRO, {
      inicio: outroInicio.toISOString(),
      fim: new Date('2026-12-04T19:00:00.000Z').toISOString(),
    });

    const reabertura = query.mock.calls.find(([sql]) =>
      String(sql).includes(`SET "resposta" = 'pendente'`),
    );
    expect(reabertura).toBeDefined();
    const [, params] = insercaoDeHistorico(query)!;
    expect(params).toEqual([
      ENCONTRO,
      'remarcacao',
      PADRINHO,
      JSON.stringify(estadoSalvo.estado),
      JSON.stringify(estadoSalvo.respostas),
    ]);
    expect(criar).toHaveBeenCalledWith(
      APADRINHADO,
      expect.objectContaining({
        tipo: 'ENCONTRO_ALTERADO',
        mensagem: expect.stringContaining('de Totem da Praça'),
      }),
    );
  });

  it('não reabre convites e avisa os convidados quando só a descrição muda', async () => {
    const { query, criar, servico } = prepararServico();
    query
      .mockResolvedValueOnce([
        {
          id: ENCONTRO,
          programa: '2026/2',
          organizador_id: PADRINHO,
          pucstop_id: PUCSTOP,
          inicio,
          fim,
          descricao: null,
          status: 'agendado',
        },
      ])
      .mockResolvedValueOnce([estadoSalvo])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([linhaEncontro()]);

    await servico.editar(PADRINHO, ENCONTRO, { descricao: 'Levar caderno' });

    const [, params] = insercaoDeHistorico(query)!;
    expect(params.slice(1, 3)).toEqual(['edicao', PADRINHO]);
    expect(params[4]).toBe('[]');
    expect(
      query.mock.calls.some(([sql]) =>
        String(sql).includes(`SET "resposta" = 'pendente'`),
      ),
    ).toBe(false);
    expect(criar).toHaveBeenCalledTimes(1);
    expect(criar).toHaveBeenCalledWith(
      APADRINHADO,
      expect.objectContaining({
        tipo: 'ENCONTRO_ALTERADO',
        titulo: 'Encontro atualizado',
        mensagem: expect.stringContaining('mudou a descrição'),
        link: `/encontros/${ENCONTRO}?ciclo=2026%2F2`,
        chave: expect.stringMatching(
          new RegExp(`^encontro-editado:${ENCONTRO}:`),
        ),
      }),
    );
  });

  it('não avisa ninguém quando a edição não muda nada', async () => {
    const { query, criar, servico } = prepararServico();
    query
      .mockResolvedValueOnce([encontroTravado({ descricao: 'Levar caderno' })])
      .mockResolvedValueOnce([estadoSalvo])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([linhaEncontro({ descricao: 'Levar caderno' })]);

    await servico.editar(PADRINHO, ENCONTRO, { descricao: 'Levar caderno' });

    expect(insercaoDeHistorico(query)).toBeUndefined();
    expect(criar).not.toHaveBeenCalled();
  });

  it.each([
    [
      'remarcar',
      { inicio: '2026-12-05T18:00:00.000Z', fim: '2026-12-05T19:00:00.000Z' },
    ],
    ['mudar a descrição', { descricao: 'Levar caderno' }],
  ])('não deixa %s de um encontro que já terminou', async (_, dados) => {
    const { query, criar, servico } = prepararServico();
    query.mockResolvedValueOnce([encontroTravado(ontem)]);

    await expect(
      servico.editar(PADRINHO, ENCONTRO, dados),
    ).rejects.toMatchObject({
      status: 409,
      response: { motivo: 'encontro-encerrado' },
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(criar).not.toHaveBeenCalled();
  });

  it('não deixa cancelar um encontro que já terminou', async () => {
    const { query, criar, servico } = prepararServico();
    query.mockResolvedValueOnce([encontroTravado(ontem)]);

    await expect(
      servico.cancelar(PADRINHO, ENCONTRO, 'thiago@pucminas.edu.br'),
    ).rejects.toMatchObject({
      status: 409,
      response: { motivo: 'encontro-encerrado' },
    });
    expect(
      query.mock.calls.some(([sql]) =>
        String(sql).includes(`SET "status" = 'cancelado'`),
      ),
    ).toBe(false);
    expect(criar).not.toHaveBeenCalled();
  });

  it('não deixa remarcar para um horário que já passou', async () => {
    const { query, servico } = prepararServico();
    query.mockResolvedValueOnce([encontroTravado()]);

    await expect(
      servico.editar(PADRINHO, ENCONTRO, {
        inicio: ontem.inicio.toISOString(),
        fim: ontem.fim.toISOString(),
      }),
    ).rejects.toMatchObject({ response: { motivo: 'periodo-invalido' } });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('só oferece editar e cancelar ao organizador enquanto o encontro não terminou', async () => {
    const { query, servico } = prepararServico();
    query.mockResolvedValueOnce([linhaEncontro()]);
    const futuro = await servico.detalhe(PADRINHO, ENCONTRO);
    expect([futuro.podeAlterar, futuro.podeRemarcar]).toEqual([true, true]);

    query.mockResolvedValueOnce([linhaEncontro(ontem)]);
    const encerrado = await servico.detalhe(PADRINHO, ENCONTRO);
    expect([encerrado.podeAlterar, encerrado.podeRemarcar]).toEqual([
      false,
      false,
    ]);

    query.mockResolvedValueOnce([linhaEncontro()]);
    const doConvidado = await servico.detalhe(APADRINHADO, ENCONTRO);
    expect(doConvidado.podeAlterar).toBe(false);
  });

  it('não deixa mudar data ou local depois de alguém confirmar presença', async () => {
    const { query, servico } = prepararServico();
    query
      .mockResolvedValueOnce([
        {
          id: ENCONTRO,
          programa: '2026/2',
          organizador_id: PADRINHO,
          pucstop_id: PUCSTOP,
          inicio,
          fim,
          descricao: null,
          status: 'agendado',
        },
      ])
      .mockResolvedValueOnce([{ '?column?': 1 }]);

    await expect(
      servico.editar(PADRINHO, ENCONTRO, {
        inicio: new Date('2026-12-05T18:00:00.000Z').toISOString(),
        fim: new Date('2026-12-05T19:00:00.000Z').toISOString(),
      }),
    ).rejects.toMatchObject({
      response: { motivo: 'encontro-com-presenca' },
    });
  });

  it('não grava histórico quando nada muda', async () => {
    const { query, servico } = prepararServico();
    query
      .mockResolvedValueOnce([
        {
          id: ENCONTRO,
          programa: '2026/2',
          organizador_id: PADRINHO,
          pucstop_id: PUCSTOP,
          inicio,
          fim,
          descricao: null,
          status: 'agendado',
        },
      ])
      .mockResolvedValueOnce([estadoSalvo])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([linhaEncontro()]);

    await servico.editar(PADRINHO, ENCONTRO, {});

    expect(insercaoDeHistorico(query)).toBeUndefined();
  });

  it('mostra o histórico ao organizador e só a própria resposta ao convidado', async () => {
    const alteracao = {
      tipo: 'remarcacao',
      autorId: PADRINHO,
      autorNome: 'Thiago',
      em: '2026-12-02T10:00:00-03:00',
      anterior: estadoSalvo.estado,
      novo: { ...estadoSalvo.estado, inicio: '2026-12-04T15:00:00-03:00' },
      respostasAnteriores: [
        ...estadoSalvo.respostas,
        {
          usuarioId: 11,
          nome: 'Bruno',
          resposta: 'recusado',
          respondidoEm: '2026-12-01T10:00:00-03:00',
        },
      ],
    };
    const { query, servico } = prepararServico();
    query.mockResolvedValue([linhaEncontro({ historico: [alteracao] })]);

    const doPadrinho = await servico.detalhe(PADRINHO, ENCONTRO);
    expect(doPadrinho.historico).toEqual([
      {
        tipo: 'remarcacao',
        autor: { usuarioId: PADRINHO, nome: 'Thiago' },
        em: '2026-12-02T13:00:00.000Z',
        anterior: {
          inicio: '2026-12-03T18:00:00.000Z',
          fim: '2026-12-03T19:00:00.000Z',
          local: { pucstopId: PUCSTOP, nome: 'Totem da Praça' },
          descricao: null,
        },
        novo: expect.objectContaining({ inicio: '2026-12-04T18:00:00.000Z' }),
        respostasAnteriores: [
          expect.objectContaining({ usuarioId: APADRINHADO }),
          expect.objectContaining({ usuarioId: 11 }),
        ],
      },
    ]);
    const doConvidado = await servico.detalhe(APADRINHADO, ENCONTRO);
    expect(doConvidado.historico[0].respostasAnteriores).toEqual([
      {
        usuarioId: APADRINHADO,
        nome: 'Camila',
        resposta: 'aceito',
        respondidoEm: '2026-12-01T12:00:00.000Z',
      },
    ]);
  });

  it('cancela sem apagar o encontro e avisa os convidados', async () => {
    const { query, criar, servico } = prepararServico();
    query
      .mockResolvedValueOnce([
        {
          id: ENCONTRO,
          programa: '2026/2',
          organizador_id: PADRINHO,
          pucstop_id: PUCSTOP,
          inicio,
          fim,
          descricao: null,
          status: 'agendado',
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([estadoSalvo])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        linhaEncontro({ status: 'cancelado', cancelado_em: new Date() }),
      ]);

    const encontro = await servico.cancelar(
      PADRINHO,
      ENCONTRO,
      'thiago@pucminas.edu.br',
    );

    expect(encontro.status).toBe('cancelado');
    expect(insercaoDeHistorico(query)![1].slice(1, 3)).toEqual([
      'cancelamento',
      PADRINHO,
    ]);
    const update = query.mock.calls.find(([sql]) =>
      String(sql).includes(`SET "status" = 'cancelado'`),
    );
    expect(update).toBeDefined();
    expect(
      query.mock.calls.some(([sql]) => String(sql).includes('DELETE')),
    ).toBe(false);
    expect(criar).toHaveBeenCalledWith(
      APADRINHADO,
      expect.objectContaining({ tipo: 'ENCONTRO_CANCELADO' }),
    );
  });

  it('impede que um convidado altere o encontro do padrinho', async () => {
    const { query, servico } = prepararServico();
    query
      .mockResolvedValueOnce([
        {
          id: ENCONTRO,
          programa: '2026/2',
          organizador_id: PADRINHO,
          pucstop_id: PUCSTOP,
          inicio,
          fim,
          descricao: null,
          status: 'agendado',
        },
      ])
      .mockResolvedValueOnce([{ '?column?': 1 }]);

    await expect(
      servico.editar(APADRINHADO, ENCONTRO, { descricao: 'tentativa' }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('não deixa responder convite depois de confirmar presença', async () => {
    const { query, servico } = prepararServico();
    query
      .mockResolvedValueOnce([{ id: ENCONTRO }])
      .mockResolvedValueOnce([
        { status: 'agendado', resposta: 'aceito', presenca: 1 },
      ]);

    await expect(
      servico.responder(APADRINHADO, ENCONTRO, {
        resposta: 'recusado',
        agenda: 'qualquer',
      }),
    ).rejects.toMatchObject({
      response: { motivo: 'encontro-em-andamento' },
    });
  });

  it('não deixa responder convite de encontro cancelado', async () => {
    const { query, servico } = prepararServico();
    query
      .mockResolvedValueOnce([{ id: ENCONTRO }])
      .mockResolvedValueOnce([
        { status: 'cancelado', resposta: 'pendente', presenca: null },
      ]);

    await expect(
      servico.responder(APADRINHADO, ENCONTRO, {
        resposta: 'aceito',
        agenda: 'qualquer',
      }),
    ).rejects.toMatchObject({ response: { motivo: 'encontro-cancelado' } });
  });

  describe('prazo de resposta ao convite', () => {
    const convite = {
      status: 'agendado',
      inicio,
      fim,
      pucstop_id: PUCSTOP,
      remarcacoes: 0,
      resposta: 'pendente',
      presenca: null,
      vinculado: true,
    };
    const atualizouConvite = (query: ReturnType<typeof vi.fn>) =>
      query.mock.calls.some(([sql]) =>
        String(sql).includes('UPDATE "feed"."encontro_convites"'),
      );

    it('recusa responder depois que a confirmação de presença fecha', async () => {
      vi.setSystemTime(new Date('2026-12-03T20:01:00.000Z'));
      const { query, servico } = prepararServico();
      query
        .mockResolvedValueOnce([{ id: ENCONTRO }])
        .mockResolvedValueOnce([convite]);

      await expect(
        servico.responder(APADRINHADO, ENCONTRO, {
          resposta: 'aceito',
          agenda: versaoDaAgenda(inicio, fim, PUCSTOP, 0),
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: { motivo: 'encontro-encerrado' },
      });
      expect(atualizouConvite(query)).toBe(false);
    });

    it('ainda aceita quem chega atrasado, dentro da tolerância depois do fim', async () => {
      vi.setSystemTime(new Date('2026-12-03T19:30:00.000Z'));
      const { query, servico } = prepararServico();
      query
        .mockResolvedValueOnce([{ id: ENCONTRO }])
        .mockResolvedValueOnce([convite])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([linhaEncontro()]);

      await servico.responder(APADRINHADO, ENCONTRO, {
        resposta: 'aceito',
        agenda: versaoDaAgenda(inicio, fim, PUCSTOP, 0),
      });

      expect(atualizouConvite(query)).toBe(true);
    });

    it.each([
      ['antes do encontro', '2026-12-01T12:00:00.000Z', true],
      ['na tolerância depois do fim', '2026-12-03T20:00:00.000Z', true],
      ['depois que a confirmação fecha', '2026-12-03T20:00:01.000Z', false],
    ])('oferece responder %s: %s', async (_, instante, pode) => {
      vi.setSystemTime(new Date(instante));
      const { query, servico } = prepararServico();
      query.mockResolvedValueOnce([
        linhaEncontro({
          convites: [
            {
              usuarioId: APADRINHADO,
              nome: 'Camila',
              resposta: 'pendente',
              respondidoEm: null,
              presenteEm: null,
            },
          ],
        }),
      ]);

      const visto = await servico.detalhe(APADRINHADO, ENCONTRO);

      expect(visto.podeResponder).toBe(pode);
      expect(visto.checkinFecha).toBe('2026-12-03T20:00:00.000Z');
    });
  });

  it('recusa a resposta dada sobre uma agenda que já foi remarcada', async () => {
    const { query, servico } = prepararServico();
    const vista = versaoDaAgenda(inicio, fim, PUCSTOP, 0);
    const remarcado = new Date('2026-12-04T18:00:00.000Z');
    query.mockResolvedValueOnce([{ id: ENCONTRO }]).mockResolvedValueOnce([
      {
        status: 'agendado',
        inicio: remarcado,
        fim: new Date('2026-12-04T19:00:00.000Z'),
        pucstop_id: PUCSTOP,
        remarcacoes: 1,
        resposta: 'pendente',
        presenca: null,
        vinculado: true,
      },
    ]);

    await expect(
      servico.responder(APADRINHADO, ENCONTRO, {
        resposta: 'aceito',
        agenda: vista,
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        motivo: 'agenda-alterada',
        agenda: versaoDaAgenda(
          remarcado,
          new Date('2026-12-04T19:00:00.000Z'),
          PUCSTOP,
          1,
        ),
      },
    });
    expect(
      query.mock.calls.some(([sql]) =>
        String(sql).includes('UPDATE "feed"."encontro_convites"'),
      ),
    ).toBe(false);
  });

  it('a agenda muda com data, horário, local ou nova remarcação, e o detalhe a devolve', async () => {
    const base = versaoDaAgenda(inicio, fim, PUCSTOP, 0);
    expect(versaoDaAgenda(new Date(inicio), new Date(fim), PUCSTOP, 0)).toBe(
      base,
    );
    expect(
      new Set([
        base,
        versaoDaAgenda(new Date('2026-12-03T18:30:00.000Z'), fim, PUCSTOP, 0),
        versaoDaAgenda(
          inicio,
          new Date('2026-12-03T20:00:00.000Z'),
          PUCSTOP,
          0,
        ),
        versaoDaAgenda(inicio, fim, '1f0e3dad-9990-4ed3-a2b0-3b1a1c2d3e4f', 0),
        // De A para B e de volta para A: mesma data e local, versão nova.
        versaoDaAgenda(inicio, fim, PUCSTOP, 2),
      ]).size,
    ).toBe(5);
    const { query, servico } = prepararServico();
    query.mockResolvedValueOnce([linhaEncontro()]);
    expect((await servico.detalhe(APADRINHADO, ENCONTRO)).agenda).toBe(base);

    const remarcacao = (de: string, para: string) => ({
      tipo: 'remarcacao',
      autorId: PADRINHO,
      autorNome: 'Thiago',
      em: '2026-12-02T10:00:00-03:00',
      anterior: { ...estadoSalvo.estado, inicio: de },
      novo: { ...estadoSalvo.estado, inicio: para },
      respostasAnteriores: [],
    });
    query.mockResolvedValueOnce([
      linhaEncontro({
        historico: [
          remarcacao('2026-12-03T15:00:00-03:00', '2026-12-04T15:00:00-03:00'),
          remarcacao('2026-12-04T15:00:00-03:00', '2026-12-03T15:00:00-03:00'),
        ],
      }),
    ]);
    expect((await servico.detalhe(APADRINHADO, ENCONTRO)).agenda).toBe(
      versaoDaAgenda(inicio, fim, PUCSTOP, 2),
    );
  });

  it('recusa marcar encontro para o semestre seguinte', async () => {
    const { query, servico } = prepararServico();

    await expect(
      servico.criar(PADRINHO, {
        ...novo,
        inicio: '2027-01-12T18:00:00.000Z',
        fim: '2027-01-12T19:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      response: { motivo: 'periodo-invalido', programa: '2026/2' },
    });
    expect(query).not.toHaveBeenCalled();
  });

  it('aceita encontro em 31/12 às 22h de Belo Horizonte, mesmo já sendo 2027 em UTC', async () => {
    vi.setSystemTime(new Date('2026-12-31T20:00:00.000Z'));
    const { query, servico } = prepararServico();
    query
      .mockResolvedValueOnce([{ id: PUCSTOP, ativo: true }])
      .mockResolvedValueOnce([{ id: ENCONTRO }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([linhaEncontro()]);

    await servico.criar(PADRINHO, {
      ...novo,
      inicio: '2027-01-01T01:00:00.000Z',
      fim: '2027-01-01T02:00:00.000Z',
    });

    const insercao = query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO "feed"."encontros"'),
    );
    expect(insercao?.[1]).toEqual(expect.arrayContaining(['2026/2']));
  });

  it('recusa remarcar para fora do semestre do encontro', async () => {
    const { query, servico } = prepararServico();
    query.mockResolvedValueOnce([encontroTravado()]);

    await expect(
      servico.editar(PADRINHO, ENCONTRO, {
        inicio: '2027-02-02T18:00:00.000Z',
        fim: '2027-02-02T19:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      response: { motivo: 'periodo-invalido', programa: '2026/2' },
    });
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe('agenda, vínculo e datas dos encontros', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const inseriu = (query: ReturnType<typeof vi.fn>, tabela: string) =>
    query.mock.calls.some(([sql]) =>
      String(sql).includes(`INSERT INTO "feed"."${tabela}"`),
    );
  const igual = {
    id: ENCONTRO,
    pucstop_id: PUCSTOP,
    inicio,
    fim,
    descricao: null,
    convidados: [APADRINHADO],
  };

  it('reenvio do mesmo agendamento devolve o encontro já criado, sem novo aviso', async () => {
    const { query, criar, servico } = prepararServico({
      sobrepostos: [igual],
    });
    query
      .mockResolvedValueOnce([{ id: PUCSTOP, ativo: true }])
      .mockResolvedValueOnce([linhaEncontro()]);

    const encontro = await servico.criar(PADRINHO, novo);

    expect(encontro.id).toBe(ENCONTRO);
    expect(inseriu(query, 'encontros')).toBe(false);
    expect(inseriu(query, 'encontro_convites')).toBe(false);
    expect(criar).not.toHaveBeenCalled();
  });

  it.each([
    [
      'outro horário que se sobrepõe',
      { inicio: new Date('2026-12-03T18:30:00.000Z') },
    ],
    [
      'outro local no mesmo horário',
      { pucstop_id: '1f0e3dad-9990-4ed3-a2b0-3b1a1c2d3e4f' },
    ],
    ['outros convidados', { convidados: [APADRINHADO, 11] }],
  ])(
    'recusa marcar sobre um encontro já agendado com %s',
    async (_, diferenca) => {
      const { query, criar, servico } = prepararServico({
        sobrepostos: [{ ...igual, ...diferenca }],
      });
      query.mockResolvedValueOnce([{ id: PUCSTOP, ativo: true }]);

      await expect(servico.criar(PADRINHO, novo)).rejects.toMatchObject({
        status: 409,
        response: { motivo: 'encontro-sobreposto', encontroId: ENCONTRO },
      });
      expect(inseriu(query, 'encontros')).toBe(false);
      expect(criar).not.toHaveBeenCalled();
    },
  );

  it('trava a agenda do organizador antes de procurar sobreposição', async () => {
    const { infra, query, servico } = prepararServico();
    query
      .mockResolvedValueOnce([{ id: PUCSTOP, ativo: true }])
      .mockResolvedValueOnce([{ id: ENCONTRO }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([linhaEncontro()]);

    await servico.criar(PADRINHO, novo);

    const sqls = infra.mock.calls.map(([sql]) => String(sql));
    const trava = sqls.findIndex((sql) =>
      sql.includes('pg_advisory_xact_lock'),
    );
    const busca = sqls.findIndex((sql) => sql.includes('AS "convidados"'));
    const insercao = sqls.findIndex((sql) =>
      sql.includes('INSERT INTO "feed"."encontros"'),
    );
    expect(infra.mock.calls[trava][1]).toEqual([73_011, PADRINHO]);
    expect(trava).toBeLessThan(busca);
    expect(busca).toBeLessThan(insercao);
  });

  it('recusa remarcar para cima de outro encontro do organizador', async () => {
    const { query, servico } = prepararServico({
      sobrepostos: [{ ...igual, id: '9a1c2b0e-3d7a-4c61-9a52-1b8e0f4d2a77' }],
    });
    query.mockResolvedValueOnce([encontroTravado()]).mockResolvedValueOnce([]);

    await expect(
      servico.editar(PADRINHO, ENCONTRO, {
        inicio: '2026-12-05T18:00:00.000Z',
        fim: '2026-12-05T19:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      response: {
        motivo: 'encontro-sobreposto',
        encontroId: '9a1c2b0e-3d7a-4c61-9a52-1b8e0f4d2a77',
      },
    });
    expect(
      query.mock.calls.some(([sql]) =>
        String(sql).includes('UPDATE "feed"."encontros"'),
      ),
    ).toBe(false);
  });

  it('remarcação não avisa quem perdeu o vínculo', async () => {
    const { query, criar, servico } = prepararServico({ vinculados: [] });
    query
      .mockResolvedValueOnce([encontroTravado()])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([estadoSalvo])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([linhaEncontro()]);

    await servico.editar(PADRINHO, ENCONTRO, {
      inicio: '2026-12-05T18:00:00.000Z',
      fim: '2026-12-05T19:00:00.000Z',
    });

    expect(criar).not.toHaveBeenCalled();
  });

  it('cancelamento não avisa quem perdeu o vínculo', async () => {
    const { query, criar, servico } = prepararServico({ vinculados: [] });
    query
      .mockResolvedValueOnce([encontroTravado()])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([estadoSalvo])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        linhaEncontro({ status: 'cancelado', cancelado_em: new Date() }),
      ]);

    await servico.cancelar(PADRINHO, ENCONTRO, 'thiago@pucminas.edu.br');

    expect(criar).not.toHaveBeenCalled();
  });

  it('quem perdeu o vínculo não responde mais ao convite', async () => {
    const { query, servico } = prepararServico();
    query.mockResolvedValueOnce([{ id: ENCONTRO }]).mockResolvedValueOnce([
      {
        status: 'agendado',
        inicio,
        fim,
        pucstop_id: PUCSTOP,
        remarcacoes: 0,
        resposta: 'pendente',
        presenca: null,
        vinculado: false,
      },
    ]);

    await expect(
      servico.responder(APADRINHADO, ENCONTRO, {
        resposta: 'aceito',
        agenda: versaoDaAgenda(inicio, fim, PUCSTOP, 0),
      }),
    ).rejects.toMatchObject({
      status: 403,
      response: { motivo: 'nao-vinculado' },
    });
    expect(
      query.mock.calls.some(([sql]) =>
        String(sql).includes('UPDATE "feed"."encontro_convites"'),
      ),
    ).toBe(false);
  });

  it('o detalhe não oferece responder nem confirmar a quem perdeu o vínculo', async () => {
    const { query, servico } = prepararServico();
    query.mockResolvedValueOnce([linhaEncontro({ vinculado: false })]);

    const visto = await servico.detalhe(APADRINHADO, ENCONTRO);

    expect(visto).toMatchObject({
      podeResponder: false,
      podeConfirmarPresenca: false,
    });
    expect(visto.historico).toEqual([]);
  });

  it('data que passa no ISO mas o JavaScript não interpreta vira entrada inválida', async () => {
    const { query, servico } = prepararServico();

    await expect(
      servico.criar(PADRINHO, { ...novo, inicio: '2026-W49-4' }),
    ).rejects.toMatchObject({
      status: 422,
      response: { motivo: 'periodo-invalido' },
    });
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    '2026-W49-4T18:00:00Z',
    '2026-337T18:00:00Z',
    '2026-12-03T18:00:00',
    '2026-12-03',
  ])('o DTO recusa %s', async (valor) => {
    const falhas = await validate(
      plainToInstance(CriarEncontroDto, { ...novo, inicio: valor }),
    );
    expect(falhas.map((f) => f.property)).toContain('inicio');
    const edicao = await validate(
      plainToInstance(EditarEncontroDto, { fim: valor }),
    );
    expect(edicao.map((f) => f.property)).toContain('fim');
  });

  it.each([
    '2026-12-03T18:00:00.000Z',
    '2026-12-03T15:00:00-03:00',
    '2026-12-03T18:00:00.000123Z',
  ])('o DTO aceita %s', async (valor) => {
    const falhas = await validate(
      plainToInstance(CriarEncontroDto, { ...novo, inicio: valor }),
    );
    expect(falhas).toEqual([]);
  });
});

describe('encontro visto por quem perdeu o vínculo', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const estado = (inicioLocal: string, descricao: string | null) => ({
    inicio: inicioLocal,
    fim: inicioLocal.replace('T15:', 'T16:'),
    pucstopId: PUCSTOP,
    local: 'Totem da Praça',
    descricao,
  });
  const alteracao = (
    tipo: string,
    em: string,
    anterior: ReturnType<typeof estado>,
    novo: ReturnType<typeof estado> | null,
    aposVinculo: boolean,
    respostasAnteriores: unknown[] = [],
  ) => ({
    tipo,
    autorId: PADRINHO,
    autorNome: 'Thiago',
    em,
    anterior,
    novo,
    respostasAnteriores,
    aposVinculo,
  });
  const original = estado('2026-12-03T15:00:00-03:00', 'Levar caderno');
  const remarcado = estado('2026-12-10T15:00:00-03:00', 'Levar caderno');
  const editado = estado('2026-12-10T15:00:00-03:00', 'Trazer o notebook');
  const historico = [
    alteracao(
      'edicao',
      '2026-11-28T10:00:00-03:00',
      estado('2026-12-03T15:00:00-03:00', null),
      original,
      false,
    ),
    alteracao(
      'remarcacao',
      '2026-11-30T10:00:00-03:00',
      original,
      remarcado,
      true,
      [
        {
          usuarioId: APADRINHADO,
          nome: 'Camila',
          resposta: 'aceito',
          respondidoEm: '2026-11-29T09:00:00-03:00',
        },
      ],
    ),
    alteracao('edicao', '2026-11-30T11:00:00-03:00', remarcado, editado, true),
  ];
  const atual = () =>
    linhaEncontro({
      inicio: new Date('2026-12-10T18:00:00.000Z'),
      fim: new Date('2026-12-10T19:00:00.000Z'),
      descricao: 'Trazer o notebook',
      vinculado: false,
      convites: [
        {
          usuarioId: APADRINHADO,
          nome: 'Camila',
          resposta: 'pendente',
          respondidoEm: null,
          presenteEm: null,
        },
      ],
      historico,
    });

  it('mostra o encontro como era antes da primeira alteração depois do fim do vínculo', async () => {
    const { query, servico } = prepararServico();
    query.mockResolvedValueOnce([atual()]);

    const visto = await servico.detalhe(APADRINHADO, ENCONTRO);

    expect(visto).toMatchObject({
      inicio: '2026-12-03T18:00:00.000Z',
      fim: '2026-12-03T19:00:00.000Z',
      descricao: 'Levar caderno',
      status: 'agendado',
      podeResponder: false,
      podeConfirmarPresenca: false,
    });
    expect(visto.historico.map((a) => a.em)).toEqual([
      '2026-11-28T13:00:00.000Z',
    ]);
    expect(visto.meuConvite).toMatchObject({
      resposta: 'aceito',
      respondidoEm: '2026-11-29T12:00:00.000Z',
    });
    expect(visto.agenda).toBe(
      versaoDaAgenda(
        new Date('2026-12-03T18:00:00.000Z'),
        new Date('2026-12-03T19:00:00.000Z'),
        PUCSTOP,
        0,
      ),
    );
    expect(JSON.stringify(visto)).not.toContain('aposVinculo');
  });

  it('cancelamento depois do fim do vínculo também não chega a quem saiu', async () => {
    const { query, servico } = prepararServico();
    query.mockResolvedValueOnce([
      linhaEncontro({
        status: 'cancelado',
        cancelado_em: new Date('2026-11-30T15:00:00.000Z'),
        vinculado: false,
        historico: [
          alteracao(
            'cancelamento',
            '2026-11-30T12:00:00-03:00',
            original,
            null,
            true,
          ),
        ],
      }),
    ]);

    const visto = await servico.detalhe(APADRINHADO, ENCONTRO);

    expect(visto).toMatchObject({ status: 'agendado', canceladoEm: null });
    expect(visto.historico).toEqual([]);
  });

  it('quem voltou a ter vínculo e o organizador veem o encontro atual', async () => {
    const { query, servico } = prepararServico();
    query
      .mockResolvedValueOnce([{ ...atual(), vinculado: true }])
      .mockResolvedValueOnce([atual()]);

    const reconectado = await servico.detalhe(APADRINHADO, ENCONTRO);
    const organizador = await servico.detalhe(PADRINHO, ENCONTRO);

    for (const visto of [reconectado, organizador]) {
      expect(visto.descricao).toBe('Trazer o notebook');
      expect(visto.inicio).toBe('2026-12-10T18:00:00.000Z');
      expect(visto.historico).toHaveLength(3);
    }
  });

  it('a agenda de quem saiu usa o horário de antes, inclusive para separar futuros e anteriores', async () => {
    vi.setSystemTime(new Date('2026-12-05T12:00:00.000Z'));
    const { query, servico } = prepararServico();
    query.mockResolvedValue([atual()]);

    const futuros = await servico.listar(APADRINHADO, 'futuros');
    const anteriores = await servico.listar(APADRINHADO, 'anteriores');

    expect(futuros).toEqual([]);
    expect(anteriores.map((e) => e.inicio)).toEqual([
      '2026-12-03T18:00:00.000Z',
    ]);
    const [sql] = query.mock.calls[0] as [string];
    expect(sql).toContain('AND NOT EXISTS');
  });

  it('marca no convite quem perdeu o vínculo ao registrar uma alteração', async () => {
    const { query, marcacoes, servico } = prepararServico({ vinculados: [] });
    query
      .mockResolvedValueOnce([encontroTravado()])
      .mockResolvedValueOnce([estadoSalvo])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([linhaEncontro()]);

    await servico.editar(PADRINHO, ENCONTRO, { descricao: 'Nova instrução' });

    expect(marcacoes).toEqual([[ENCONTRO, []]]);
  });
});

describe('contrato HTTP dos encontros', () => {
  it('cada motivo sai no status que o app espera', () => {
    const status = (motivo: Parameters<typeof recusa>[0]) =>
      recusa(motivo, 'mensagem').getStatus();

    expect(status('nao-vinculado')).toBe(403);
    expect(status('encontro-cancelado')).toBe(409);
    expect(status('encontro-com-presenca')).toBe(409);
    expect(status('encontro-em-andamento')).toBe(409);
    expect(status('encontro-encerrado')).toBe(409);
    expect(status('agenda-alterada')).toBe(409);
    expect(status('encontro-sobreposto')).toBe(409);
    expect(status('presenca-em-outro-encontro')).toBe(409);
    expect(status('codigo-obrigatorio')).toBe(422);
    expect(status('codigo-invalido')).toBe(422);
    expect(status('muitas-tentativas')).toBe(429);
    expect(status('convite-nao-aceito')).toBe(409);
    expect(status('pucstop-inativo')).toBe(422);
    expect(status('fora-da-janela')).toBe(422);
    expect(status('fora-do-local')).toBe(422);
    expect(status('localizacao-obrigatoria')).toBe(422);
  });

  it('o corpo do erro leva o motivo e os detalhes', () => {
    const erro = recusa('fora-do-local', 'longe', {
      distanciaMetros: 240,
      raioMetros: 60,
    });
    expect(erro.getResponse()).toMatchObject({
      statusCode: 422,
      motivo: 'fora-do-local',
      distanciaMetros: 240,
      raioMetros: 60,
    });
  });

  it.each(['cancelar', 'responder', 'confirmarPresenca'])(
    '%s responde 200',
    (metodo) => {
      expect(
        Reflect.getMetadata(
          HTTP_CODE_METADATA,
          EncontrosController.prototype[
            metodo as keyof EncontrosController
          ] as object,
        ),
      ).toBe(200);
    },
  );
});

describe('código de presença', () => {
  const segredo = 'segredo-de-teste';
  const minuto = 29_000_000;
  const instante = minuto * 60_000 + 30_000;

  it('tem 6 dígitos e muda com a janela e com o encontro', () => {
    const codigo = codigoDePresenca(segredo, ENCONTRO, minuto);
    expect(codigo).toMatch(/^\d{6}$/);
    expect(codigoDePresenca(segredo, ENCONTRO, minuto)).toBe(codigo);
    const outros = new Set(
      Array.from({ length: 20 }, (_, i) =>
        codigoDePresenca(segredo, ENCONTRO, minuto + i),
      ),
    );
    expect(outros.size).toBeGreaterThan(15);
    expect(codigoDePresenca('outro-segredo', ENCONTRO, minuto)).not.toBe(
      codigo,
    );
  });

  it('confere o código da janela atual e da anterior, com ou sem espaço', () => {
    const atual = codigoDePresenca(segredo, ENCONTRO, minuto);
    const anterior = codigoDePresenca(segredo, ENCONTRO, minuto - 1);
    const velho = codigoDePresenca(segredo, ENCONTRO, minuto - 2);
    expect(codigoConfere(segredo, ENCONTRO, atual, instante)).toBe(true);
    expect(
      codigoConfere(
        segredo,
        ENCONTRO,
        `${anterior.slice(0, 3)} ${anterior.slice(3)}`,
        instante,
      ),
    ).toBe(true);
    if (velho !== atual && velho !== anterior) {
      expect(codigoConfere(segredo, ENCONTRO, velho, instante)).toBe(false);
    }
    for (const invalido of ['', '12345', '1234567', 'abcdef']) {
      expect(codigoConfere(segredo, ENCONTRO, invalido, instante)).toBe(false);
    }
  });
});
