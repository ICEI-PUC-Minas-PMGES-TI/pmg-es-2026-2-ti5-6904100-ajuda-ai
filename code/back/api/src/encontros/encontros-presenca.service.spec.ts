import type { DataSource } from 'typeorm';
import {
  CHECKIN_ANTECEDENCIA_MIN,
  RAIO_EVENTO_METROS,
} from '../gamificacao/missoes/missoes.js';
import { PRECISAO_MAXIMA_METROS } from '../gamificacao/pucstops/pucstops.service.js';
import type { RegrasXpService } from '../gamificacao/regras-xp/regras-xp.service.js';
import { EncontrosPresencaService } from './encontros-presenca.service.js';
import {
  ACAO_XP_ENCONTRO,
  codigoDePresenca,
  janelaDoCodigo,
  versaoDaAgenda,
} from './encontros.js';

const ENCONTRO = '6f1c2b0e-3d7a-4c61-9a52-1b8e0f4d2a77';
const PADRINHO = 7;
const APADRINHADO = 9;
const PUCSTOP = '5e0e31cc-6588-4e44-90c7-a87b1fcd8f21';
const AGORA = Date.now();
const INICIO = new Date(AGORA - 10 * 60_000);
const FIM = new Date(AGORA + 50 * 60_000);
const AGENDA = versaoDaAgenda(INICIO, FIM, PUCSTOP, 0);

const SEGREDO = 'segredo-de-teste-do-encontro';
const codigoAtual = (instante = Date.now()) =>
  codigoDePresenca(SEGREDO, ENCONTRO, janelaDoCodigo(instante));

/** Leitura do check-in; o código é o da tela do padrinho neste minuto. */
const leitura = {
  latitude: -19.92,
  longitude: -43.99,
  accuracy: 10,
  agenda: AGENDA,
  get codigo() {
    return codigoAtual();
  },
};

const regraVigente = {
  regraId: 1,
  versao: 1,
  valorXp: 20,
  elegibilidade: 'todos' as 'todos' | 'padrinho' | 'apadrinhado',
  limiteRepeticoes: null as number | null,
};

function encontroAgora(extra: Record<string, unknown> = {}) {
  return {
    id: ENCONTRO,
    programa: '2026/2',
    organizador_id: PADRINHO,
    inicio: INICIO,
    fim: FIM,
    pucstop_id: PUCSTOP,
    remarcacoes: 0,
    status: 'agendado',
    convidado: false,
    aceito: false,
    distancia: 12,
    dentro: true,
    vinculado: true,
    segredo_presenca: SEGREDO,
    ...extra,
  };
}

interface Cenario {
  encontro?: Record<string, unknown>;
  regra?: typeof regraVigente | null;
  presentes?: number[];
  jaCreditados?: number[];
  creditosNoCiclo?: number;
  missoesCumpridas?: unknown[];
  ganhoDaMissao?: { xp: number; moedas: number } | null;
  jaRealizado?: boolean;
  /** Encontro sobreposto em que a pessoa já tem presença. */
  outraPresenca?: string;
  /** Códigos errados já registrados para a pessoa neste encontro. */
  errosDeCodigo?: number;
  /** Ações com que a regra de encontro declara combinação. */
  combinavelCom?: string[];
  organizadorPresente?: boolean;
  convidadoPresente?: boolean;
  realizacaoNova?: boolean;
}

function prepararServico(cenario: Cenario = {}) {
  const {
    encontro = encontroAgora(),
    regra = regraVigente,
    presentes = [PADRINHO],
    jaCreditados = [],
    creditosNoCiclo = 0,
    missoesCumpridas = [],
    ganhoDaMissao = null,
    jaRealizado = false,
    outraPresenca,
    errosDeCodigo = 0,
    combinavelCom = [],
    organizadorPresente = true,
    convidadoPresente = false,
    realizacaoNova = true,
  } = cenario;

  const creditados: number[] = [];
  const travadas: number[] = [];
  const query = vi.fn(async (sql: string, parametros: unknown[] = []) => {
    const tem = (trecho: string) => sql.includes(trecho);
    if (tem('FROM "feed"."encontros" WHERE "id" = $1 FOR UPDATE')) {
      return [{ programa: encontro.programa }];
    }
    if (tem('ST_DWithin')) return [encontro];
    if (tem('xp_carteiras') && tem('INSERT INTO')) return [];
    if (tem('xp_carteiras') && tem('FOR UPDATE')) {
      travadas.push(parametros[0] as number);
      return [{ saldo: 0 }];
    }
    if (tem('AS "moedas"')) {
      return [
        {
          confirmado_em: new Date('2026-12-01T12:00:00.000Z'),
          distancia_metros: 12,
          realizado: false,
          moedas: 0,
          xp_acumulado: 0,
        },
      ];
    }
    if (tem('xp_carteiras') && tem('UPDATE')) return [{ xp_acumulado: 60 }];
    if (tem('"xp_acumulado"') && tem('SELECT')) {
      return [{ saldo: 0, xp_acumulado: 0 }];
    }
    if (tem('encontro_presencas') && tem('INSERT INTO')) {
      return [{ confirmado_em: new Date() }];
    }
    if (tem('AS erros')) return [{ erros: errosDeCodigo }];
    if (tem('segredo_presenca') && !tem('ST_DWithin')) return [encontro];
    if (tem('o."encontro_id" <> $1')) {
      return outraPresenca ? [{ encontro_id: outraPresenca }] : [];
    }
    if (tem('SELECT 1 FROM "feed"."encontro_realizacoes"')) {
      return jaRealizado ? [{ '?column?': 1 }] : [];
    }
    if (tem('AS "organizador"')) {
      // Presenças elegíveis neste instante: decidem a realização e o crédito.
      const convidados = presentes.filter((id) => id !== PADRINHO);
      return [
        ...(organizadorPresente ? [PADRINHO] : []),
        ...(convidadoPresente
          ? convidados.length
            ? convidados
            : [APADRINHADO]
          : []),
      ].map((usuario_id) => ({
        usuario_id,
        organizador: usuario_id === PADRINHO,
      }));
    }
    if (tem('encontro_realizacoes') && tem('INSERT INTO')) {
      return realizacaoNova ? [{ encontro_id: ENCONTRO }] : [];
    }
    if (tem('"chave_idempotencia" = $1')) {
      const chave = String(parametros[0]);
      return jaCreditados.some((id) => chave.endsWith(`usuario:${id}`))
        ? [{ existe: 1 }]
        : [];
    }
    if (tem('AS creditados')) return [{ creditados: creditosNoCiclo }];
    if (tem('AS totens')) return [{ totens: 0, geral: 0, semana: 0 }];
    if (tem('xp_movimentacoes') && tem('INSERT INTO')) {
      creditados.push(parametros[0] as number);
      return [{ id: '1', criado_em: new Date() }];
    }
    return [];
  });

  const qr = {
    connect: vi.fn(async () => undefined),
    startTransaction: vi.fn(async () => undefined),
    commitTransaction: vi.fn(async () => undefined),
    rollbackTransaction: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
    isTransactionActive: true,
    query,
  };
  const configuracoesVigentes = vi.fn(async () =>
    regra ? [{ ...regra, acao: ACAO_XP_ENCONTRO, combinavelCom }] : [],
  );
  const avisos: number[] = [];
  const missoes = {
    travarMissoesAtivasDeEncontro: vi.fn(async () => ['missao-ativa']),
    missoesCumpridasPorEncontro: vi.fn(async () => missoesCumpridas),
    registrarMissoesDeEncontro: vi.fn(async (...args: unknown[]) =>
      Number(args[4]) > 0 ? ganhoDaMissao : null,
    ),
  };
  const servico = new EncontrosPresencaService(
    {
      options: { schema: 'feed' },
      createQueryRunner: () => qr,
      query,
    } as unknown as DataSource,
    { configuracoesVigentes } as unknown as RegrasXpService,
    {
      criar: vi.fn(async (usuarioId: number) => {
        avisos.push(usuarioId);
      }),
    } as never,
    missoes as never,
  );
  (servico as unknown as { geo: Promise<string> }).geo =
    Promise.resolve('"public"');
  return {
    query,
    qr,
    creditados,
    travadas,
    avisos,
    configuracoesVigentes,
    missoes,
    servico,
  };
}

describe(EncontrosPresencaService.name, () => {
  it('indica a chegada do convidado elegível sem confirmar presença ou consultar o código', async () => {
    const { query, qr, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
    });

    await expect(
      servico.verificarChegada(APADRINHADO, ENCONTRO, {
        latitude: leitura.latitude,
        longitude: leitura.longitude,
        accuracy: leitura.accuracy,
        agenda: AGENDA,
      }),
    ).resolves.toEqual({ distanciaMetros: 12, raioMetros: RAIO_EVENTO_METROS });

    expect(query).toHaveBeenCalledTimes(1);
    expect(qr.startTransaction).not.toHaveBeenCalled();
  });

  it.each([
    [{ vinculado: false }, leitura, 'nao-vinculado'],
    [{ convidado: true, aceito: false }, leitura, 'convite-nao-aceito'],
    [{ dentro: false }, leitura, 'fora-do-local'],
    [
      {},
      { ...leitura, accuracy: PRECISAO_MAXIMA_METROS + 1 },
      'precisao-insuficiente',
    ],
  ] as const)(
    'recusa a chegada quando a verificação falha com %j, %j, %s',
    async (estado, posicao, motivo) => {
      const { servico } = prepararServico({ encontro: encontroAgora(estado) });

      await expect(
        servico.verificarChegada(PADRINHO, ENCONTRO, posicao),
      ).rejects.toMatchObject({ response: { motivo } });
    },
  );

  it('recusa leitura com precisão insuficiente antes de gravar presença', async () => {
    const { query, servico } = prepararServico();

    await expect(
      servico.confirmar(PADRINHO, ENCONTRO, {
        ...leitura,
        accuracy: PRECISAO_MAXIMA_METROS + 1,
      }),
    ).rejects.toMatchObject({ response: { motivo: 'precisao-insuficiente' } });
    expect(
      query.mock.calls.some(([sql]) =>
        sql.includes('INSERT INTO "feed"."encontro_presencas"'),
      ),
    ).toBe(false);
  });

  it('recusa quem está fora do raio do PucStop', async () => {
    const { servico } = prepararServico({
      encontro: encontroAgora({ dentro: false, distancia: 240 }),
    });

    await expect(
      servico.confirmar(PADRINHO, ENCONTRO, leitura),
    ).rejects.toMatchObject({
      response: {
        motivo: 'fora-do-local',
        distanciaMetros: 240,
        raioMetros: RAIO_EVENTO_METROS,
      },
    });
  });

  it('recusa confirmação antes da janela abrir', async () => {
    const daquiAPouco = Date.now() + (CHECKIN_ANTECEDENCIA_MIN + 30) * 60_000;
    const { servico } = prepararServico({
      encontro: encontroAgora({
        inicio: new Date(daquiAPouco),
        fim: new Date(daquiAPouco + 3_600_000),
      }),
    });

    await expect(
      servico.confirmar(PADRINHO, ENCONTRO, leitura),
    ).rejects.toMatchObject({ response: { motivo: 'fora-da-janela' } });
  });

  it.each([
    ['padrinho com participação encerrada', PADRINHO, {}],
    [
      'apadrinhado com vínculo encerrado',
      APADRINHADO,
      { convidado: true, aceito: true },
    ],
  ])('recusa %s sem gravar presença', async (_caso, usuario, extra) => {
    const { query, creditados, servico } = prepararServico({
      encontro: encontroAgora({ ...extra, vinculado: false }),
    });

    await expect(
      servico.confirmar(usuario, ENCONTRO, leitura),
    ).rejects.toMatchObject({
      status: 403,
      response: { motivo: 'nao-vinculado' },
    });
    expect(
      query.mock.calls.some(([sql]) =>
        sql.includes('INSERT INTO "feed"."encontro_presencas"'),
      ),
    ).toBe(false);
    expect(creditados).toEqual([]);
  });

  it('decide a realização e o crédito com uma única consulta de elegíveis', async () => {
    const { query, creditados, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
      convidadoPresente: true,
      presentes: [PADRINHO, APADRINHADO],
    });

    await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

    const gravou = query.mock.calls.findIndex(
      ([s]) => s.includes('encontro_presencas') && s.includes('INSERT INTO'),
    );
    const depois = query.mock.calls
      .slice(gravou + 1)
      .filter(([s]) => s.includes('mv."ativo"'));
    expect(depois).toHaveLength(1);
    const [[sql, params]] = depois;
    expect(sql).toContain('AS "organizador"');
    expect(sql).toContain('"termino_em" IS NULL');
    expect(sql).toContain(`"etapa_atual" <> 'encerramento'`);
    expect(params).toEqual([ENCONTRO]);
    expect(creditados).toEqual([PADRINHO, APADRINHADO]);
  });

  it('vínculo encerrado durante o check-in: sem realização, ninguém recebe XP', async () => {
    const { query, creditados, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
      convidadoPresente: false,
      presentes: [PADRINHO, APADRINHADO],
    });

    const presenca = await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

    expect(presenca).toMatchObject({ encontroRealizado: false, xpGanho: 0 });
    expect(creditados).toEqual([]);
    expect(
      query.mock.calls.some(
        ([s]) =>
          s.includes('encontro_realizacoes') && s.includes('INSERT INTO'),
      ),
    ).toBe(false);
    expect(
      query.mock.calls.some(([s]) => s.includes('SET "contabilizada_em"')),
    ).toBe(false);
  });

  it('recusa convidado que não aceitou o convite', async () => {
    const { servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: false }),
    });

    await expect(
      servico.confirmar(APADRINHADO, ENCONTRO, leitura),
    ).rejects.toMatchObject({ response: { motivo: 'convite-nao-aceito' } });
  });

  it('recusa presença em encontro cancelado', async () => {
    const { servico } = prepararServico({
      encontro: encontroAgora({ status: 'cancelado' }),
    });

    await expect(
      servico.confirmar(PADRINHO, ENCONTRO, leitura),
    ).rejects.toMatchObject({ response: { motivo: 'encontro-cancelado' } });
  });

  it('não dá o encontro por realizado só com o padrinho presente', async () => {
    const { configuracoesVigentes, creditados, servico } = prepararServico({
      convidadoPresente: false,
    });

    const presenca = await servico.confirmar(PADRINHO, ENCONTRO, leitura);

    expect(presenca.encontroRealizado).toBe(false);
    expect(presenca.xpGanho).toBe(0);
    expect(creditados).toEqual([]);
    expect(configuracoesVigentes).not.toHaveBeenCalled();
  });

  it('credita padrinho e apadrinhado quando o segundo confirma', async () => {
    const { creditados, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
      convidadoPresente: true,
      presentes: [PADRINHO, APADRINHADO],
    });

    const presenca = await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

    expect(presenca.encontroRealizado).toBe(true);
    expect(creditados).toEqual([PADRINHO, APADRINHADO]);
    expect(presenca.xpGanho).toBe(regraVigente.valorXp);
  });

  it('marca como contabilizadas só as presenças de quem ainda é elegível', async () => {
    const { query, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
      convidadoPresente: true,
      presentes: [PADRINHO, APADRINHADO],
    });

    await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

    const marcacao = query.mock.calls.findIndex(([sql]) =>
      sql.includes('SET "contabilizada_em"'),
    );
    expect(query.mock.calls[marcacao][1]).toEqual([
      ENCONTRO,
      [PADRINHO, APADRINHADO],
      expect.any(Date),
    ]);
    const credito = query.mock.calls.findIndex(
      ([sql]) =>
        sql.includes('xp_movimentacoes') && sql.includes('INSERT INTO'),
    );
    expect(marcacao).toBeLessThan(credito);
  });

  it('presença depois da realização conta só para quem confirmou agora', async () => {
    const { query, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
      jaRealizado: true,
      convidadoPresente: false,
    });

    const presenca = await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

    expect(presenca.encontroRealizado).toBe(true);
    expect(
      query.mock.calls.some(([sql]) => sql.includes('AS "organizador"')),
    ).toBe(false);
    const [, params] = query.mock.calls.find(([sql]) =>
      sql.includes('SET "contabilizada_em"'),
    )!;
    expect(params).toEqual([ENCONTRO, [APADRINHADO], expect.any(Date)]);
  });

  it('marca a presença e calcula a semana da missão com o mesmo instante', async () => {
    const { query, missoes, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
      convidadoPresente: true,
      presentes: [PADRINHO, APADRINHADO],
    });

    await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

    const [, [, , instante]] = query.mock.calls.find(([sql]) =>
      sql.includes('SET "contabilizada_em"'),
    )! as [string, [string, number[], Date]];
    expect(instante).toBeInstanceOf(Date);
    expect(missoes.missoesCumpridasPorEncontro).toHaveBeenCalledTimes(2);
    for (const chamada of missoes.missoesCumpridasPorEncontro.mock.calls) {
      expect((chamada as unknown[])[5]).toBe(instante);
    }
  });

  it('soma ao XP da presença o da missão concluída no check-in', async () => {
    const { servico } = prepararServico({
      regra: null,
      encontro: encontroAgora({ convidado: true, aceito: true }),
      convidadoPresente: true,
      presentes: [PADRINHO, APADRINHADO],
      missoesCumpridas: [
        { id: 'm1', titulo: 'Encontro', tipo: 'UNICA', xp: 17, quantidade: 1 },
      ],
      ganhoDaMissao: { xp: 17, moedas: 17 },
    });

    const presenca = await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

    expect(presenca).toMatchObject({
      xpMissao: 17,
      xpGanho: 17,
      moedasGanhas: 17,
    });
  });

  it('recusa presença de quem já confirmou outro encontro no mesmo horário', async () => {
    const OUTRO = '9a1c2b0e-3d7a-4c61-9a52-1b8e0f4d2a77';
    const { query, creditados, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
      outraPresenca: OUTRO,
    });

    await expect(
      servico.confirmar(APADRINHADO, ENCONTRO, leitura),
    ).rejects.toMatchObject({
      status: 409,
      response: { motivo: 'presenca-em-outro-encontro', encontroId: OUTRO },
    });
    expect(
      query.mock.calls.some(
        ([sql]) =>
          sql.includes('encontro_presencas') && sql.includes('INSERT INTO'),
      ),
    ).toBe(false);
    expect(creditados).toEqual([]);
  });

  it('trava os check-ins da pessoa antes de procurar presença sobreposta', async () => {
    const { query, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
    });

    await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

    const sqls = query.mock.calls.map(([sql]) => sql);
    const trava = sqls.findIndex((sql) =>
      sql.includes('pg_advisory_xact_lock'),
    );
    const busca = sqls.findIndex((sql) =>
      sql.includes('o."encontro_id" <> $1'),
    );
    expect(query.mock.calls[trava][1]).toEqual([73_012, APADRINHADO]);
    expect(trava).toBeLessThan(busca);
    expect(sqls[busca]).toContain(
      `(eo."status" = 'agendado' OR o."contabilizada_em" IS NOT NULL)`,
    );
  });

  it('repassa à missão a regra que autorizou somar encontro e missão', async () => {
    const { missoes, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
      convidadoPresente: true,
      presentes: [PADRINHO, APADRINHADO],
      combinavelCom: ['MISSAO_ENCONTRO'],
    });

    await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

    for (const chamada of missoes.registrarMissoesDeEncontro.mock.calls) {
      expect(chamada[6]).toMatchObject({
        acao: ACAO_XP_ENCONTRO,
        regraId: regraVigente.regraId,
      });
    }
    expect(missoes.registrarMissoesDeEncontro).toHaveBeenCalledTimes(2);
  });

  describe('presença gravada antes do código', () => {
    const insercao = (query: ReturnType<typeof vi.fn>) =>
      query.mock.calls.find(
        ([sql]) =>
          sql.includes('"encontro_presencas"') && sql.includes('INSERT INTO'),
      );

    it('pode ser refeita com o código e passa a contar', async () => {
      const { query, creditados, servico } = prepararServico({
        encontro: encontroAgora({
          convidado: true,
          aceito: true,
          presenca: true,
          presenca_sem_codigo: true,
        }),
        convidadoPresente: true,
        presentes: [PADRINHO, APADRINHADO],
      });

      const presenca = await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

      expect(presenca.encontroRealizado).toBe(true);
      const [sql, params] = insercao(query)!;
      expect(sql).toContain('DO UPDATE SET "confirmada_por_codigo" = true');
      expect(sql).toContain('"encontro_presencas"."contabilizada_em" IS NULL');
      expect(params[3]).toBe(true);
      expect(creditados).toEqual([PADRINHO, APADRINHADO]);
    });

    it('sem o código continua sem valer', async () => {
      const { query, servico } = prepararServico({
        encontro: encontroAgora({
          convidado: true,
          aceito: true,
          presenca: true,
          presenca_sem_codigo: true,
        }),
      });

      await expect(
        servico.confirmar(APADRINHADO, ENCONTRO, {
          latitude: -19.92,
          longitude: -43.99,
          accuracy: 10,
          agenda: AGENDA,
        }),
      ).rejects.toMatchObject({ response: { motivo: 'codigo-obrigatorio' } });
      expect(insercao(query)).toBeUndefined();
    });

    it('presença já conferida devolve a gravada, sem pedir nada de novo', async () => {
      const { query, servico } = prepararServico({
        encontro: encontroAgora({
          convidado: true,
          aceito: true,
          presenca: true,
          presenca_sem_codigo: false,
        }),
      });

      const presenca = await servico.confirmar(APADRINHADO, ENCONTRO, {
        latitude: -19.92,
        longitude: -43.99,
        accuracy: 10,
      });

      expect(presenca.confirmadoEm).toBe('2026-12-01T12:00:00.000Z');
      expect(insercao(query)).toBeUndefined();
    });

    it('a realização só conta apadrinhado com presença conferida pelo código', async () => {
      const { query, servico } = prepararServico({
        encontro: encontroAgora({ convidado: true, aceito: true }),
        convidadoPresente: true,
        presentes: [PADRINHO, APADRINHADO],
      });

      await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

      const [sql] = query.mock.calls.find(([s]) =>
        s.includes('AS "organizador"'),
      )!;
      expect(sql).toContain(
        `(p."usuario_id" = e."organizador_id" OR (c."resposta" = 'aceito' AND p."confirmada_por_codigo"))`,
      );
    });
  });

  describe('código do padrinho', () => {
    const gravouPresenca = (query: ReturnType<typeof vi.fn>) =>
      query.mock.calls.some(
        ([sql]) =>
          sql.includes('"encontro_presencas"') && sql.includes('INSERT INTO'),
      );
    const convidado = () => encontroAgora({ convidado: true, aceito: true });
    const semCodigo = {
      latitude: -19.92,
      longitude: -43.99,
      accuracy: 10,
      agenda: AGENDA,
    };

    it('exige o código do apadrinhado', async () => {
      const { query, servico } = prepararServico({ encontro: convidado() });

      await expect(
        servico.confirmar(APADRINHADO, ENCONTRO, semCodigo),
      ).rejects.toMatchObject({
        status: 422,
        response: { motivo: 'codigo-obrigatorio' },
      });
      expect(gravouPresenca(query)).toBe(false);
    });

    it('código errado grava a tentativa mesmo recusando a presença', async () => {
      const { query, qr, servico } = prepararServico({
        encontro: convidado(),
        errosDeCodigo: 1,
      });
      const errado = codigoAtual() === '000000' ? '000001' : '000000';

      await expect(
        servico.confirmar(APADRINHADO, ENCONTRO, {
          ...semCodigo,
          codigo: errado,
        }),
      ).rejects.toMatchObject({
        status: 422,
        response: { motivo: 'codigo-invalido', tentativasRestantes: 3 },
      });
      const [, parametros] = query.mock.calls.find(([sql]) =>
        sql.includes('INSERT INTO "feed"."encontro_tentativas_codigo"'),
      )!;
      expect(parametros).toEqual([ENCONTRO, APADRINHADO, expect.any(Date)]);
      const [, contagem] = query.mock.calls.find(([sql]) =>
        sql.includes('AS erros'),
      )!;
      expect(contagem).toEqual(parametros);
      expect(qr.commitTransaction).toHaveBeenCalledTimes(1);
      expect(gravouPresenca(query)).toBe(false);
    });

    it('bloqueia depois de muitas tentativas erradas', async () => {
      const { query, servico } = prepararServico({
        encontro: convidado(),
        errosDeCodigo: 5,
      });

      await expect(
        servico.confirmar(APADRINHADO, ENCONTRO, leitura),
      ).rejects.toMatchObject({
        status: 429,
        response: { motivo: 'muitas-tentativas' },
      });
      expect(gravouPresenca(query)).toBe(false);
    });

    it('aceita o código do minuto anterior, mas não o de dois minutos atrás', async () => {
      const anterior = codigoAtual(Date.now() - 60_000);
      const velho = codigoAtual(Date.now() - 120_000);
      const { servico } = prepararServico({ encontro: convidado() });
      await expect(
        servico.confirmar(APADRINHADO, ENCONTRO, {
          ...semCodigo,
          codigo: anterior.replace(/(\d{3})/, '$1 '),
        }),
      ).resolves.toMatchObject({ encontroId: ENCONTRO });

      const outro = prepararServico({ encontro: convidado() });
      if (velho !== codigoAtual() && velho !== anterior) {
        await expect(
          outro.servico.confirmar(APADRINHADO, ENCONTRO, {
            ...semCodigo,
            codigo: velho,
          }),
        ).rejects.toMatchObject({ response: { motivo: 'codigo-invalido' } });
      }
    });

    it('o padrinho confirma sem código; a presença do apadrinhado guarda que passou pelo código', async () => {
      const padrinho = prepararServico();
      await padrinho.servico.confirmar(PADRINHO, ENCONTRO, semCodigo);
      const insercao = (q: ReturnType<typeof vi.fn>) =>
        q.mock.calls.find(
          ([sql]) =>
            sql.includes('"encontro_presencas"') && sql.includes('INSERT INTO'),
        )![1];
      expect(insercao(padrinho.query)[3]).toBe(false);

      const apadrinhado = prepararServico({ encontro: convidado() });
      await apadrinhado.servico.confirmar(APADRINHADO, ENCONTRO, leitura);
      expect(insercao(apadrinhado.query)[3]).toBe(true);
    });

    it('entrega o código ao padrinho enquanto o check-in está aberto', async () => {
      const { servico } = prepararServico();

      const resposta = await servico.codigoParaApadrinhados(PADRINHO, ENCONTRO);

      expect(resposta.codigo).toBe(codigoAtual());
      expect(resposta.periodoSegundos).toBe(60);
      expect(Date.parse(resposta.validoAte) % 60_000).toBe(0);
      expect(Date.parse(resposta.validoAte)).toBeGreaterThan(Date.now());
      expect(JSON.stringify(resposta)).not.toContain(SEGREDO);
    });

    it.each([
      [
        'para o convidado, como se o encontro não existisse',
        APADRINHADO,
        {},
        404,
      ],
      ['com o encontro cancelado', PADRINHO, { status: 'cancelado' }, 409],
      ['sem participação ativa', PADRINHO, { vinculado: false }, 403],
      [
        'antes de abrir o check-in',
        PADRINHO,
        {
          inicio: new Date(Date.now() + 120 * 60_000),
          fim: new Date(Date.now() + 180 * 60_000),
        },
        422,
      ],
    ])('não entrega o código %s', async (_, usuario, extra, status) => {
      const { servico } = prepararServico({ encontro: encontroAgora(extra) });

      await expect(
        servico.codigoParaApadrinhados(usuario, ENCONTRO),
      ).rejects.toMatchObject({ status });
    });
  });

  it('pula quem já recebeu o XP deste encontro', async () => {
    const { creditados, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
      convidadoPresente: true,
      presentes: [PADRINHO, APADRINHADO],
      jaCreditados: [PADRINHO],
    });

    await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

    expect(creditados).toEqual([APADRINHADO]);
  });

  it('não credita ninguém sem regra de XP ativa para a ação', async () => {
    const { creditados, configuracoesVigentes, servico } = prepararServico({
      regra: null,
      convidadoPresente: true,
    });

    const presenca = await servico.confirmar(PADRINHO, ENCONTRO, leitura);

    expect(presenca.encontroRealizado).toBe(true);
    expect(presenca.xpGanho).toBe(0);
    expect(creditados).toEqual([]);
    expect(configuracoesVigentes).toHaveBeenCalledWith(
      [ACAO_XP_ENCONTRO, 'MISSAO_ENCONTRO'],
      expect.objectContaining({ isTransactionActive: true }),
      '2026/2',
    );
  });

  it('exige GPS com motivo, e não um 400 genérico', async () => {
    const { query, servico } = prepararServico();

    await expect(
      servico.confirmar(PADRINHO, ENCONTRO, { accuracy: 10 }),
    ).rejects.toMatchObject({
      status: 422,
      response: { motivo: 'localizacao-obrigatoria' },
    });
    await expect(
      servico.confirmar(PADRINHO, ENCONTRO, {
        latitude: -19.92,
        longitude: -43.99,
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: { motivo: 'localizacao-obrigatoria' },
    });
    expect(
      query.mock.calls.some(([sql]) =>
        sql.includes('INSERT INTO "feed"."encontro_presencas"'),
      ),
    ).toBe(false);
  });

  it('trava o encontro antes de ler a resposta do convite', async () => {
    const { query, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
      convidadoPresente: true,
      presentes: [PADRINHO, APADRINHADO],
    });

    await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

    const trava = query.mock.calls.findIndex(([sql]) =>
      String(sql).includes('FOR UPDATE'),
    );
    const convite = query.mock.calls.findIndex(([sql]) =>
      String(sql).includes(`c."resposta" = 'aceito'`),
    );
    expect(trava).toBeGreaterThanOrEqual(0);
    expect(trava).toBeLessThan(convite);
  });

  it('trava a carteira antes de contar o limite de repetições', async () => {
    const { query, servico } = prepararServico({
      regra: { ...regraVigente, limiteRepeticoes: 1 },
      convidadoPresente: true,
    });

    await servico.confirmar(PADRINHO, ENCONTRO, leitura);

    const trava = query.mock.calls.findIndex(
      ([sql]) =>
        String(sql).includes('xp_carteiras') &&
        String(sql).includes('FOR UPDATE'),
    );
    const contagem = query.mock.calls.findIndex(([sql]) =>
      String(sql).includes('AS creditados'),
    );
    expect(trava).toBeGreaterThanOrEqual(0);
    expect(trava).toBeLessThan(contagem);
  });

  it('respeita o limite de repetições já atingido no ciclo', async () => {
    const { creditados, servico } = prepararServico({
      regra: { ...regraVigente, limiteRepeticoes: 1 },
      convidadoPresente: true,
      creditosNoCiclo: 1,
    });

    const presenca = await servico.confirmar(PADRINHO, ENCONTRO, leitura);

    expect(creditados).toEqual([]);
    expect(presenca).toMatchObject({
      xpGanho: 0,
      xpConfigurado: regraVigente.valorXp,
      limiteAtingido: true,
    });
  });

  it('trava as carteiras sempre na ordem crescente de usuário', async () => {
    const { travadas, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
      convidadoPresente: true,
      presentes: [PADRINHO, APADRINHADO],
    });

    await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

    expect(travadas).toEqual([...travadas].sort((a, b) => a - b));
  });

  it('não credita retroativo quando a realização já existia', async () => {
    const { creditados, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
      convidadoPresente: true,
      presentes: [PADRINHO, APADRINHADO, 11],
      realizacaoNova: false,
    });

    const presenca = await servico.confirmar(11, ENCONTRO, leitura);

    expect(presenca.encontroRealizado).toBe(true);
    expect(creditados).toEqual([11]);
  });

  it('avisa a subida de nível de quem confirmou antes', async () => {
    const { avisos, servico } = prepararServico({
      encontro: encontroAgora({ convidado: true, aceito: true }),
      convidadoPresente: true,
      presentes: [PADRINHO, APADRINHADO],
    });

    await servico.confirmar(APADRINHADO, ENCONTRO, leitura);

    expect(avisos).toEqual([PADRINHO, APADRINHADO]);
  });

  it('respeita a elegibilidade configurada na regra', async () => {
    const { creditados, servico } = prepararServico({
      regra: { ...regraVigente, elegibilidade: 'apadrinhado' },
      convidadoPresente: true,
      presentes: [PADRINHO, APADRINHADO],
    });

    const presenca = await servico.confirmar(PADRINHO, ENCONTRO, leitura);

    expect(presenca.xpGanho).toBe(0);
    expect(creditados).toEqual([APADRINHADO]);
  });
});
