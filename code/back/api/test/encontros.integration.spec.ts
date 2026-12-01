import { SessoesTesteModule } from './helpers/sessoes-teste.module.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import request from 'supertest';
import {
  DataSource,
  type EntityManager,
  getMetadataArgsStorage,
  type MigrationInterface,
} from 'typeorm';
import { EncontrosPresencaService } from '../src/encontros/encontros-presenca.service.js';
import { EncontrosController } from '../src/encontros/encontros.controller.js';
import { EncontrosService } from '../src/encontros/encontros.service.js';
import {
  ACAO_XP_ENCONTRO,
  codigoDePresenca,
  fimDoCheckin,
  janelaDoCodigo,
  TRAVA_PRESENCA_PARTICIPANTE,
} from '../src/encontros/encontros.js';
import {
  SCHEMA_GAMIFICACAO,
  travarCarteira,
} from '../src/gamificacao/gamificacao.js';
import { creditarGanho } from '../src/gamificacao/ganhos.js';
import { MissoesAdminService } from '../src/gamificacao/missoes/missoes-admin.service.js';
import {
  chaveConclusao,
  semanaDe,
  TRAVA_CATALOGO_MISSOES,
} from '../src/gamificacao/missoes/missoes.js';
import { MissoesService } from '../src/gamificacao/missoes/missoes.service.js';
import { PucStopsAdminService } from '../src/gamificacao/pucstops/pucstops-admin.service.js';
import { RegrasXpService } from '../src/gamificacao/regras-xp/regras-xp.service.js';
import { importarSnapshot } from '../src/mapa/importacao/importar-snapshot.js';
import { validarSnapshot } from '../src/mapa/importacao/snapshot.js';
import { schemaPostgis } from '../src/mapa/postgis.js';
import { CriaEncontros1796600000000 } from '../src/migrations/1796600000000-CriaEncontros.js';
import { LocalDoEncontro1796800000000 } from '../src/migrations/1796800000000-LocalDoEncontro.js';
import { HistoricoDosEncontros1796900000000 } from '../src/migrations/1796900000000-HistoricoDosEncontros.js';
import { notificacaoEncontroAlterado } from '../src/notificacoes/notificacoes.js';
import { NotificacoesService } from '../src/notificacoes/notificacoes.service.js';
import { ParticipacoesService } from '../src/participacoes/participacoes.service.js';
import { permissoesPeloToken } from './helpers/permissoes.js';

const URL_TESTE = process.env.MAPA_TEST_DB_URL;
const BANCO = `encontros_api_${process.pid}`;
const CICLO = ParticipacoesService.programaAtual();
const MIN = 60 * 1000;
const COORDENADORA = 'renata@pucminas.edu.br';

const MIGRATIONS = Object.values(
  import.meta.glob<Record<string, unknown>>(
    ['../src/migrations/*.ts', '!../src/migrations/*.spec.ts'],
    { eager: true },
  ),
)
  .flatMap((modulo) =>
    Object.values(modulo).filter(
      (v): v is new () => MigrationInterface =>
        typeof v === 'function' && /\d{13}$/.test(v.name),
    ),
  )
  .sort((a, b) => Number(a.name.slice(-13)) - Number(b.name.slice(-13)));

const ENTIDADES = Object.values(
  import.meta.glob<Record<string, unknown>>('../src/**/*.entity.ts', {
    eager: true,
  }),
)
  .flatMap((modulo) => Object.values(modulo))
  .filter((v): v is Function =>
    getMetadataArgsStorage().tables.some((t) => t.target === v),
  );

const MAPA = validarSnapshot(
  JSON.parse(
    readFileSync(
      resolve(import.meta.dirname, '../scripts/mapa/dados/pucmaps-12.json'),
      'utf8',
    ),
  ),
);

function urlDo(banco: string): string {
  const url = new URL(URL_TESTE!);
  url.pathname = `/${banco}`;
  return url.toString();
}

async function admin(sql: string): Promise<void> {
  const cliente = new pg.Client({ connectionString: URL_TESTE });
  await cliente.connect();
  try {
    await cliente.query(sql);
  } finally {
    await cliente.end();
  }
}

describe.skipIf(!URL_TESTE)('Encontros com banco real', () => {
  let ds: DataSource;
  let encontros: EncontrosService;
  let presencas: EncontrosPresencaService;
  let regras: RegrasXpService;
  let bancoCriado = false;
  let padrinho = 0;
  let apadrinhado = 0;
  let outroAluno = 0;
  let terceiro = 0;
  let totem = { id: '', latitude: 0, longitude: 0 };

  async function novoUsuario(
    nome: string,
    papel: 'padrinho' | 'apadrinhado',
  ): Promise<{ id: number; participacao: number }> {
    const email = `${nome.toLowerCase()}@pucminas.edu.br`;
    const [{ id }] = (await ds.query(
      `INSERT INTO feed.usuarios (nome, email, curso, periodo, tipo_participacao, status_cadastro) ` +
        `VALUES ($1, $2, 'Engenharia de Software', $3, $4, 'aprovado') RETURNING id`,
      [nome, email, papel === 'apadrinhado' ? 1 : 5, papel],
    )) as Array<{ id: number }>;
    const [{ id: participacao }] = (await ds.query(
      `INSERT INTO feed.participacoes (usuario_id, programa, papel, status, respostas) ` +
        `VALUES ($1, $2, $3, 'em_andamento', $4) RETURNING id`,
      [email, CICLO, papel, JSON.stringify({ nome })],
    )) as Array<{ id: number }>;
    return { id, participacao };
  }

  beforeAll(async () => {
    await admin(`CREATE DATABASE ${BANCO}`);
    bancoCriado = true;
    ds = new DataSource({
      type: 'postgres',
      url: urlDo(BANCO),
      schema: 'feed',
      entities: ENTIDADES,
      migrations: MIGRATIONS,
      migrationsTableName: 'migrations',
      installExtensions: false,
    });
    await ds.initialize();
    await ds.query('CREATE EXTENSION IF NOT EXISTS postgis');
    await ds.query('CREATE SCHEMA IF NOT EXISTS feed');
    await ds.runMigrations({ transaction: 'all' });
    await importarSnapshot(ds, MAPA, { ativar: true });

    regras = new RegrasXpService(ds);
    const notificacoes = new NotificacoesService(ds);
    encontros = new EncontrosService(ds, notificacoes);
    presencas = new EncontrosPresencaService(
      ds,
      regras,
      notificacoes,
      new MissoesService(ds, notificacoes),
    );

    const pucstops = new PucStopsAdminService(ds);
    const predio = MAPA.predios[0];
    const [longitude, latitude] = predio.localizacao.coordinates;
    const criado = await pucstops.criar(
      {
        nome: 'PucStop do Encontro',
        latitude,
        longitude,
        xp: 10,
        raioMetros: 30,
      },
      null,
    );
    totem = { id: criado.id, latitude, longitude };

    const p = await novoUsuario('Thiago', 'padrinho');
    const a = await novoUsuario('Camila', 'apadrinhado');
    const o = await novoUsuario('Bruno', 'apadrinhado');
    const t = await novoUsuario('Carla', 'apadrinhado');
    padrinho = p.id;
    apadrinhado = a.id;
    outroAluno = o.id;
    terceiro = t.id;

    const [{ id: programaId }] = (await ds.query(
      `INSERT INTO feed.programas (codigo, titulo, etapa_atual) VALUES ($1, $1, 'andamento') RETURNING id`,
      [CICLO],
    )) as Array<{ id: number }>;
    await ds.query(
      `INSERT INTO feed.matching_vinculos (programa_id, padrinho_participacao_id, apadrinhado_participacao_id, origem) ` +
        `VALUES ($1, $2, $3, 'manual')`,
      [programaId, p.participacao, a.participacao],
    );
    await ds.query(
      `INSERT INTO feed.matching_vinculos (programa_id, padrinho_participacao_id, apadrinhado_participacao_id, origem) ` +
        `VALUES ($1, $2, $3, 'manual')`,
      [programaId, p.participacao, t.participacao],
    );
  });

  async function creditosDoCiclo(usuarioId: number): Promise<number> {
    const [{ total }] = (await ds.query(
      `SELECT count(*)::int AS total FROM "${SCHEMA_GAMIFICACAO}"."xp_movimentacoes" ` +
        `WHERE "usuario_id" = $1 AND "referencia_tipo" = $2`,
      [usuarioId, ACAO_XP_ENCONTRO],
    )) as Array<{ total: number }>;
    return total;
  }

  // Os testes marcam encontros "agora" para o mesmo padrinho. Um padrinho não
  // tem dois encontros no mesmo horário (trava de agenda) nem a mesma pessoa
  // duas presenças sobrepostas: entre um teste e outro, os encontros já
  // usados vão para o passado.
  async function moverParaOPassado(id?: string): Promise<void> {
    await ds.query(
      `UPDATE feed.encontros SET inicio = inicio - interval '400 days', fim = fim - interval '400 days'
        WHERE $1::uuid IS NULL OR id = $1`,
      [id ?? null],
    );
  }

  afterEach(async () => {
    if (ds?.isInitialized) await moverParaOPassado();
  });

  afterAll(async () => {
    if (ds?.isInitialized) await ds.destroy();
    if (bancoCriado) await admin(`DROP DATABASE ${BANCO} WITH (FORCE)`);
  });

  const agora = () => Date.now();
  const noLocal = () => ({
    latitude: totem.latitude,
    longitude: totem.longitude,
    accuracy: 8,
  });

  async function responder(
    aluno: number,
    id: string,
    resposta: 'aceito' | 'recusado',
  ) {
    const { agenda } = await encontros.detalhe(aluno, id);
    return encontros.responder(aluno, id, { resposta, agenda });
  }

  /** Código que o app do padrinho mostra agora (lido do segredo no banco). */
  type Leitura = Parameters<EncontrosPresencaService['confirmar']>[2];

  async function noLocalCom(encontroId: string, leitura: Leitura = noLocal()) {
    const [{ segredo }] = (await ds.query(
      `SELECT segredo_presenca AS segredo FROM feed.encontros WHERE id = $1`,
      [encontroId],
    )) as Array<{ segredo: string }>;
    return {
      ...leitura,
      codigo: codigoDePresenca(segredo, encontroId, janelaDoCodigo(Date.now())),
    };
  }

  /** Check-in como no app: o apadrinhado digita o código do padrinho. */
  async function confirmar(
    usuarioId: number,
    encontroId: string,
    leitura: Leitura = noLocal(),
  ) {
    const posicao =
      usuarioId === padrinho || 'codigo' in leitura
        ? leitura
        : await noLocalCom(encontroId, leitura);
    const agenda =
      posicao.agenda ?? (await encontros.detalhe(usuarioId, encontroId)).agenda;
    return presencas.confirmar(usuarioId, encontroId, { ...posicao, agenda });
  }

  function dadosDoEncontro(deslocamentoMin = -10) {
    const inicio = agora() + deslocamentoMin * MIN;
    return {
      pucstopId: totem.id,
      inicio: new Date(inicio).toISOString(),
      fim: new Date(inicio + 60 * MIN).toISOString(),
      apadrinhadoIds: [apadrinhado],
    };
  }

  async function definirVinculoDoTerceiro(
    ativo: boolean,
    registrarFim = true,
    executor: Pick<EntityManager, 'query'> = ds,
  ) {
    await executor.query(
      `UPDATE feed.matching_vinculos
       SET ativo = $1, encerrado_em = CASE WHEN NOT $1 AND $2 THEN clock_timestamp() END
       WHERE apadrinhado_participacao_id = (
         SELECT p.id FROM feed.participacoes p JOIN feed.usuarios u ON lower(u.email) = lower(p.usuario_id)
         WHERE u.id = $3)`,
      [ativo, registrarFim, terceiro],
    );
  }

  it('protege encontros agendados e seus convites no rollback sem presenças', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro(120));
    const qr = ds.createQueryRunner();
    try {
      await expect(new CriaEncontros1796600000000().down(qr)).rejects.toThrow(
        'encontros e seus convites ou presenças seriam descartados',
      );
      await expect(new LocalDoEncontro1796800000000().down(qr)).rejects.toThrow(
        'locais aceitos nos encontros seriam descartados',
      );
      expect((await encontros.detalhe(padrinho, criado.id)).convites).toEqual([
        expect.objectContaining({ usuarioId: apadrinhado, presenteEm: null }),
      ]);
    } finally {
      await qr.release();
    }
  });

  it('guarda o histórico de remarcações, edições e cancelamento', async () => {
    const criado = await encontros.criar(padrinho, {
      ...dadosDoEncontro(120),
      apadrinhadoIds: [apadrinhado, terceiro],
    });
    await responder(apadrinhado, criado.id, 'aceito');
    await responder(terceiro, criado.id, 'recusado');
    const novoInicio = new Date(Date.parse(criado.inicio) + 24 * 60 * MIN);
    await encontros.editar(padrinho, criado.id, {
      inicio: novoInicio.toISOString(),
      fim: new Date(novoInicio.getTime() + 60 * MIN).toISOString(),
    });
    await encontros.editar(padrinho, criado.id, { descricao: 'Levar caderno' });
    await encontros.editar(padrinho, criado.id, { descricao: 'Levar caderno' });
    await encontros.cancelar(padrinho, criado.id, 'thiago@pucminas.edu.br');

    const visto = await encontros.detalhe(padrinho, criado.id);
    expect(visto.historico.map((a) => a.tipo)).toEqual([
      'remarcacao',
      'edicao',
      'cancelamento',
    ]);
    const [remarcacao, edicao, cancelamento] = visto.historico;
    expect(remarcacao).toMatchObject({
      autor: { usuarioId: padrinho, nome: 'Thiago' },
      anterior: {
        inicio: criado.inicio,
        fim: criado.fim,
        local: { pucstopId: totem.id, nome: criado.local.nome },
        descricao: null,
      },
      novo: { inicio: novoInicio.toISOString() },
    });
    expect(
      remarcacao.respostasAnteriores.map((r) => [r.usuarioId, r.resposta]),
    ).toEqual(
      [
        [apadrinhado, 'aceito'],
        [terceiro, 'recusado'],
      ].sort((a, b) => Number(a[0]) - Number(b[0])),
    );
    expect(edicao).toMatchObject({
      anterior: { descricao: null },
      novo: { descricao: 'Levar caderno' },
      respostasAnteriores: [],
    });
    expect(cancelamento).toMatchObject({
      anterior: {
        inicio: novoInicio.toISOString(),
        descricao: 'Levar caderno',
      },
      novo: null,
    });

    const doConvidado = await encontros.detalhe(apadrinhado, criado.id);
    expect(doConvidado.historico[0].respostasAnteriores).toEqual([
      expect.objectContaining({ usuarioId: apadrinhado, resposta: 'aceito' }),
    ]);
    for (const convidado of [apadrinhado, terceiro]) {
      const avisos = (await ds.query(
        `SELECT titulo, mensagem FROM feed.notificacoes
          WHERE usuario_id = $1 AND tipo = 'ENCONTRO_ALTERADO' AND link = $2
          ORDER BY criado_em`,
        [convidado, `/encontros/${criado.id}`],
      )) as Array<{ titulo: string; mensagem: string }>;
      expect(avisos.map((a) => a.titulo)).toEqual([
        'Encontro remarcado',
        'Encontro atualizado',
      ]);
      expect(avisos[0].mensagem).toContain(`de ${criado.local.nome}`);
      expect(avisos[1].mensagem).toContain('mudou a descrição');
    }

    const qr = ds.createQueryRunner();
    try {
      await expect(
        new HistoricoDosEncontros1796900000000().down(qr),
      ).rejects.toThrow(
        'histórico de alterações dos encontros seria descartado',
      );
    } finally {
      await qr.release();
    }
  });

  it('reenviar o mesmo agendamento não cria outro encontro nem outro aviso', async () => {
    const dados = { ...dadosDoEncontro(120), descricao: 'Revisão de cálculo' };
    const [primeiro, simultaneo] = await Promise.all([
      encontros.criar(padrinho, dados),
      encontros.criar(padrinho, dados),
    ]);
    const repetido = await encontros.criar(padrinho, {
      ...dados,
      descricao: '  Revisão de cálculo  ',
    });

    expect(new Set([primeiro.id, simultaneo.id, repetido.id]).size).toBe(1);
    const [{ total, avisos }] = (await ds.query(
      `SELECT (SELECT count(*)::int FROM feed.encontros
                WHERE organizador_id = $1 AND inicio = $2 AND status = 'agendado') AS total,
              (SELECT count(*)::int FROM feed.notificacoes
                WHERE usuario_id = $3 AND tipo = 'CONVITE_ENCONTRO' AND link = $4) AS avisos`,
      [padrinho, dados.inicio, apadrinhado, `/encontros/${primeiro.id}`],
    )) as Array<{ total: number; avisos: number }>;
    expect({ total, avisos }).toEqual({ total: 1, avisos: 1 });

    await expect(
      encontros.criar(padrinho, {
        ...dadosDoEncontro(150),
        apadrinhadoIds: [apadrinhado, terceiro],
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { motivo: 'encontro-sobreposto', encontroId: primeiro.id },
    });
    await encontros.cancelar(padrinho, primeiro.id, 'teste@pucminas.edu.br');
  });

  it('encontro repetido de antes da trava não deixa a mesma pessoa contar duas vezes', async () => {
    const original = await encontros.criar(padrinho, dadosDoEncontro());
    // Cópia direta no banco, como os encontros duplicados criados antes da
    // trava de agenda.
    const [{ id: copia }] = (await ds.query(
      `INSERT INTO feed.encontros (programa, organizador_id, pucstop_id, local_nome, local_posicao, inicio, fim)
        SELECT programa, organizador_id, pucstop_id, local_nome, local_posicao, inicio, fim
          FROM feed.encontros WHERE id = $1 RETURNING id`,
      [original.id],
    )) as Array<{ id: string }>;
    await ds.query(
      `INSERT INTO feed.encontro_convites (encontro_id, apadrinhado_id) VALUES ($1, $2)`,
      [copia, apadrinhado],
    );
    await responder(apadrinhado, original.id, 'aceito');
    await responder(apadrinhado, copia, 'aceito');
    const antes = await creditosDoCiclo(apadrinhado);

    await confirmar(padrinho, original.id, noLocal());
    const valida = await confirmar(apadrinhado, original.id, noLocal());
    expect(valida.encontroRealizado).toBe(true);
    for (const quem of [padrinho, apadrinhado]) {
      await expect(confirmar(quem, copia, noLocal())).rejects.toMatchObject({
        status: 409,
        response: {
          motivo: 'presenca-em-outro-encontro',
          encontroId: original.id,
        },
      });
    }
    const [{ realizacoes }] = (await ds.query(
      `SELECT count(*)::int AS realizacoes FROM feed.encontro_realizacoes WHERE encontro_id = $1`,
      [copia],
    )) as Array<{ realizacoes: number }>;
    expect(realizacoes).toBe(0);
    expect((await creditosDoCiclo(apadrinhado)) - antes).toBeLessThanOrEqual(1);
  });

  it('quem perdeu o vínculo não recebe remarcação nem responde, mas mantém o histórico', async () => {
    const criado = await encontros.criar(padrinho, {
      ...dadosDoEncontro(120),
      apadrinhadoIds: [apadrinhado, terceiro],
    });
    await responder(terceiro, criado.id, 'aceito');
    const vinculo = `UPDATE feed.matching_vinculos SET ativo = $1
      WHERE apadrinhado_participacao_id = (
        SELECT p.id FROM feed.participacoes p JOIN feed.usuarios u ON lower(u.email) = lower(p.usuario_id)
        WHERE u.id = $2)`;
    const avisosDe = async (usuarioId: number) =>
      (
        (await ds.query(
          `SELECT count(*)::int AS total FROM feed.notificacoes
            WHERE usuario_id = $1 AND tipo = 'ENCONTRO_ALTERADO' AND link = $2`,
          [usuarioId, `/encontros/${criado.id}`],
        )) as Array<{ total: number }>
      )[0].total;
    try {
      await ds.query(vinculo, [false, terceiro]);
      const remarcado = dadosDoEncontro(180);
      await encontros.editar(padrinho, criado.id, {
        inicio: remarcado.inicio,
        fim: remarcado.fim,
      });

      await encontros.editar(padrinho, criado.id, {
        descricao: 'Ponto de encontro mudou',
      });

      expect(await avisosDe(apadrinhado)).toBe(2);
      expect(await avisosDe(terceiro)).toBe(0);
      // Quem saiu vê o encontro como estava quando perdeu o vínculo.
      const visto = await encontros.detalhe(terceiro, criado.id);
      expect(visto).toMatchObject({
        inicio: criado.inicio,
        fim: criado.fim,
        descricao: null,
        podeResponder: false,
        podeConfirmarPresenca: false,
      });
      expect(visto.historico).toEqual([]);
      expect(visto.meuConvite?.resposta).toBe('aceito');
      const naAgenda = (await encontros.listar(terceiro, 'futuros')).find(
        (e) => e.id === criado.id,
      );
      expect(naAgenda).toMatchObject({
        inicio: criado.inicio,
        descricao: null,
      });
      await expect(
        encontros.responder(terceiro, criado.id, {
          resposta: 'aceito',
          agenda: visto.agenda,
        }),
      ).rejects.toMatchObject({
        status: 403,
        response: { motivo: 'nao-vinculado' },
      });
      const marcas = (await ds.query(
        `SELECT apadrinhado_id, vinculo_encerrado_em IS NOT NULL AS marcado
          FROM feed.encontro_convites WHERE encontro_id = $1 ORDER BY apadrinhado_id`,
        [criado.id],
      )) as Array<{ apadrinhado_id: number; marcado: boolean }>;
      expect(
        Object.fromEntries(marcas.map((m) => [m.apadrinhado_id, m.marcado])),
      ).toEqual({ [apadrinhado]: false, [terceiro]: true });

      // Com o vínculo de volta, vê o encontro atual de novo.
      await ds.query(vinculo, [true, terceiro]);
      const deVolta = await encontros.detalhe(terceiro, criado.id);
      expect(deVolta).toMatchObject({
        inicio: remarcado.inicio,
        descricao: 'Ponto de encontro mudou',
        podeResponder: true,
      });
      expect(deVolta.historico.map((a) => a.tipo)).toEqual([
        'remarcacao',
        'edicao',
      ]);
      expect(deVolta.meuConvite?.resposta).toBe('pendente');
    } finally {
      await ds.query(vinculo, [true, terceiro]);
      await encontros.cancelar(padrinho, criado.id, 'teste@pucminas.edu.br');
    }
  });

  it.each([true, false])(
    'o ex-apadrinhado só vê a presença e a realização anteriores ao fim do vínculo (check-in antes: %s)',
    async (checkinAntes) => {
      const encontro = await encontros.criar(padrinho, {
        ...dadosDoEncontro(),
        apadrinhadoIds: [apadrinhado, terceiro],
      });
      await responder(apadrinhado, encontro.id, 'aceito');
      const realizar = async () => {
        await confirmar(padrinho, encontro.id);
        const resultado = await confirmar(apadrinhado, encontro.id);
        expect(resultado.encontroRealizado).toBe(true);
      };
      if (checkinAntes) await realizar();
      const antes = await encontros.detalhe(terceiro, encontro.id);

      await definirVinculoDoTerceiro(false);
      try {
        if (!checkinAntes) await realizar();
        const estadoVisivel = {
          realizado: checkinAntes,
          organizador: { presenteEm: antes.organizador.presenteEm },
          podeConfirmarPresenca: false,
          podeResponder: false,
        };
        const detalhe = await encontros.detalhe(terceiro, encontro.id);
        expect(detalhe).toMatchObject(estadoVisivel);
        const agenda = await encontros.listar(terceiro);
        expect(agenda.find((item) => item.id === encontro.id)).toMatchObject(
          estadoVisivel,
        );
        const atual = await encontros.detalhe(apadrinhado, encontro.id);
        expect(atual.realizado).toBe(true);
        expect(atual.organizador.presenteEm).not.toBeNull();
      } finally {
        await definirVinculoDoTerceiro(true);
      }
    },
  );

  it('ordena o histórico pela gravação e oculta as duas edições após o fim do vínculo', async () => {
    const encontro = await encontros.criar(padrinho, {
      ...dadosDoEncontro(120),
      apadrinhadoIds: [apadrinhado, terceiro],
    });
    await encontros.editar(padrinho, encontro.id, { descricao: 'Original' });
    await definirVinculoDoTerceiro(false, false);

    let liberar!: () => void;
    let avisarInicio!: () => void;
    const continuar = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    const iniciou = new Promise<void>((resolve) => {
      avisarInicio = resolve;
    });
    // A primeira transação começa antes, mas a segunda grava primeiro.
    const transacao = ds.transaction.bind(ds);
    const espera = vi.spyOn(ds, 'transaction').mockImplementationOnce(((
      executar: (manager: EntityManager) => Promise<unknown>,
    ) =>
      transacao(async (manager) => {
        avisarInicio();
        await continuar;
        return executar(manager);
      })) as typeof ds.transaction);
    const primeira = encontros.editar(padrinho, encontro.id, {
      descricao: 'Gravada depois',
    });
    try {
      await Promise.race([iniciou, primeira]);
      await encontros.editar(padrinho, encontro.id, {
        descricao: 'Gravada antes',
      });
      liberar();
      await primeira;

      const atual = await encontros.detalhe(apadrinhado, encontro.id);
      expect(
        atual.historico.map((alteracao) => alteracao.novo?.descricao),
      ).toEqual(['Original', 'Gravada antes', 'Gravada depois']);
      const daEx = await encontros.detalhe(terceiro, encontro.id);
      expect(daEx.descricao).toBe('Original');
      expect(
        daEx.historico.map((alteracao) => alteracao.novo?.descricao),
      ).toEqual(['Original']);
    } finally {
      liberar();
      await Promise.allSettled([primeira]);
      espera.mockRestore();
      await definirVinculoDoTerceiro(true);
    }
  });

  it('bloqueia edição e cancelamento quando o organizador perde a permissão de padrinho', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro(120));
    const participacao = `UPDATE feed.participacoes p SET termino_em = $1
      FROM feed.usuarios u WHERE lower(p.usuario_id) = lower(u.email)
      AND u.id = $2 AND p.programa = $3`;
    const vinculos = `UPDATE feed.matching_vinculos SET ativo = $1
      WHERE padrinho_participacao_id IN (
        SELECT p.id FROM feed.participacoes p JOIN feed.usuarios u ON lower(p.usuario_id) = lower(u.email)
        WHERE u.id = $2 AND p.programa = $3)`;
    const recusa = {
      status: 403,
      response: { motivo: 'organizador-inativo' },
    };

    try {
      expect(criado).toMatchObject({ podeAlterar: true, podeRemarcar: true });
      await ds.query(participacao, [new Date(), padrinho, CICLO]);
      await expect(
        encontros.editar(padrinho, criado.id, { descricao: 'Nova descrição' }),
      ).rejects.toMatchObject(recusa);
      await expect(
        encontros.cancelar(padrinho, criado.id, COORDENADORA),
      ).rejects.toMatchObject(recusa);
      await ds.query(participacao, [null, padrinho, CICLO]);

      await ds.query(vinculos, [false, padrinho, CICLO]);
      await expect(
        encontros.editar(padrinho, criado.id, { descricao: 'Nova descrição' }),
      ).rejects.toMatchObject(recusa);
      await expect(
        encontros.cancelar(padrinho, criado.id, COORDENADORA),
      ).rejects.toMatchObject(recusa);
      expect(await encontros.detalhe(padrinho, criado.id)).toMatchObject({
        souOrganizador: true,
        podeAlterar: false,
        podeRemarcar: false,
        status: 'agendado',
        descricao: null,
        historico: [],
      });
    } finally {
      await ds.query(participacao, [null, padrinho, CICLO]);
      await ds.query(vinculos, [true, padrinho, CICLO]);
    }

    const editado = await encontros.editar(padrinho, criado.id, {
      descricao: 'Nova descrição',
    });
    expect(editado.descricao).toBe('Nova descrição');
    const cancelado = await encontros.cancelar(
      padrinho,
      criado.id,
      COORDENADORA,
    );
    expect(cancelado.status).toBe('cancelado');
  });

  it('recusa convidar quem não tem vínculo com o padrinho', async () => {
    await expect(
      encontros.criar(padrinho, {
        ...dadosDoEncontro(),
        apadrinhadoIds: [outroAluno],
      }),
    ).rejects.toMatchObject({
      response: { motivo: 'nao-vinculado' },
    });
  });

  it('aguarda a revogação concorrente antes de gravar o encontro ou avisar o convidado', async () => {
    const revogacao = ds.createQueryRunner();
    const dados = {
      ...dadosDoEncontro(120),
      apadrinhadoIds: [terceiro],
      descricao: 'Convite com vínculo encerrado',
    };
    const convites = () =>
      ds.query(
        `SELECT count(*)::int AS total FROM feed.notificacoes
       WHERE usuario_id = $1 AND tipo = 'ENCONTRO_CONVITE'`,
        [terceiro],
      );
    const antes = await convites();
    let criacao: ReturnType<EncontrosService['criar']> | undefined;
    await revogacao.startTransaction();
    try {
      await revogacao.query(
        'SELECT id FROM feed.programas WHERE codigo = $1 FOR UPDATE',
        [CICLO],
      );
      await definirVinculoDoTerceiro(false, true, revogacao);
      criacao = encontros.criar(padrinho, dados);
      void criacao.catch(() => undefined);
      await esperarTravaDeEncontro(
        '%"programas" WHERE "codigo" = $1 FOR SHARE%',
      );
      await revogacao.commitTransaction();

      await expect(criacao).rejects.toMatchObject({
        response: { motivo: 'nao-vinculado', apadrinhadoIds: [terceiro] },
      });
      expect(
        await ds.query('SELECT id FROM feed.encontros WHERE descricao = $1', [
          dados.descricao,
        ]),
      ).toEqual([]);
      expect(await convites()).toEqual(antes);
    } finally {
      if (revogacao.isTransactionActive) await revogacao.rollbackTransaction();
      await revogacao.release();
      await Promise.allSettled([criacao]);
      await definirVinculoDoTerceiro(true);
    }
  });

  it('marca, aceita, confirma os dois lados e credita o XP uma única vez', async () => {
    await regras.criar(
      { acao: ACAO_XP_ENCONTRO, valorXp: 25, elegibilidade: 'todos' },
      COORDENADORA,
    );
    const [{ id: regraId }] = (await ds.query(
      `SELECT "id" FROM "${SCHEMA_GAMIFICACAO}"."regras_xp" WHERE "acao" = $1`,
      [ACAO_XP_ENCONTRO],
    )) as Array<{ id: number }>;
    await regras.definirAtivo(regraId, true);

    const criado = await encontros.criar(padrinho, dadosDoEncontro());
    expect(criado.convites).toHaveLength(1);
    expect(criado.convites[0].resposta).toBe('pendente');

    await expect(
      confirmar(apadrinhado, criado.id, noLocal()),
    ).rejects.toMatchObject({ response: { motivo: 'convite-nao-aceito' } });

    await responder(apadrinhado, criado.id, 'aceito');

    const doPadrinho = await confirmar(padrinho, criado.id, noLocal());
    expect(doPadrinho.encontroRealizado).toBe(false);
    expect(doPadrinho.xpGanho).toBe(0);

    const doApadrinhado = await confirmar(apadrinhado, criado.id, noLocal());
    expect(doApadrinhado.encontroRealizado).toBe(true);
    expect(doApadrinhado.xpGanho).toBe(25);

    const movimentacoes = (await ds.query(
      `SELECT "usuario_id", "xp_quantidade" FROM "${SCHEMA_GAMIFICACAO}"."xp_movimentacoes" ` +
        `WHERE "referencia_tipo" = $1 ORDER BY "usuario_id"`,
      [ACAO_XP_ENCONTRO],
    )) as Array<{ usuario_id: number; xp_quantidade: number }>;
    expect(movimentacoes).toEqual([
      { usuario_id: padrinho, xp_quantidade: 25 },
      { usuario_id: apadrinhado, xp_quantidade: 25 },
    ]);

    const repetida = await confirmar(apadrinhado, criado.id, noLocal());
    expect(repetida.encontroRealizado).toBe(true);
    const [{ total }] = (await ds.query(
      `SELECT count(*)::int AS total FROM "${SCHEMA_GAMIFICACAO}"."xp_movimentacoes" ` +
        `WHERE "referencia_tipo" = $1`,
      [ACAO_XP_ENCONTRO],
    )) as Array<{ total: number }>;
    expect(total).toBe(2);
  });

  it('uma única presença trava a remarcação e ainda permite cancelar', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro(5));
    await responder(apadrinhado, criado.id, 'aceito');
    await confirmar(padrinho, criado.id, noLocal());

    await expect(
      encontros.editar(padrinho, criado.id, {
        inicio: new Date(agora() + 2 * 60 * MIN).toISOString(),
        fim: new Date(agora() + 3 * 60 * MIN).toISOString(),
      }),
    ).rejects.toMatchObject({
      response: { motivo: 'encontro-com-presenca' },
    });

    const cancelado = await encontros.cancelar(
      padrinho,
      criado.id,
      'thiago@pucminas.edu.br',
    );
    expect(cancelado.status).toBe('cancelado');
    const [{ total }] = (await ds.query(
      `SELECT count(*)::int AS total FROM feed."encontro_presencas" WHERE "encontro_id" = $1`,
      [criado.id],
    )) as Array<{ total: number }>;
    expect(total).toBe(1);
  });

  it('preserva a realização antecipada e o XP quando o padrinho tenta cancelar', async () => {
    const [regra] = await regras.configuracoesVigentes(
      [ACAO_XP_ENCONTRO],
      ds,
      CICLO,
    );
    if (!regra) {
      const nova = await regras.criar(
        { acao: ACAO_XP_ENCONTRO, valorXp: 25 },
        COORDENADORA,
      );
      await regras.definirAtivo(nova.id, true);
    }
    const criado = await encontros.criar(padrinho, dadosDoEncontro(5));
    await responder(apadrinhado, criado.id, 'aceito');
    await confirmar(padrinho, criado.id);
    const antes = await creditosDoCiclo(apadrinhado);
    await expect(confirmar(apadrinhado, criado.id)).resolves.toMatchObject({
      encontroRealizado: true,
      xpGanho: 25,
    });

    await expect(
      encontros.cancelar(padrinho, criado.id, COORDENADORA),
    ).rejects.toMatchObject({
      status: 409,
      response: { motivo: 'encontro-realizado' },
    });
    expect(await encontros.detalhe(padrinho, criado.id)).toMatchObject({
      status: 'agendado',
      realizado: true,
      historico: [],
    });
    expect(await creditosDoCiclo(apadrinhado)).toBe(antes + 1);
  });

  it('recusa chegada e presença com a agenda anterior à remarcação', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro(5));
    const antiga = { ...noLocal(), agenda: criado.agenda };
    await presencas.verificarChegada(padrinho, criado.id, antiga);
    const remarcado = await encontros.editar(
      padrinho,
      criado.id,
      dadosDoEncontro(10),
    );
    expect(remarcado.agenda).not.toBe(criado.agenda);

    const erro = { status: 409, response: { motivo: 'agenda-alterada' } };
    await expect(
      presencas.verificarChegada(padrinho, criado.id, antiga),
    ).rejects.toMatchObject(erro);
    await expect(
      presencas.confirmar(padrinho, criado.id, antiga),
    ).rejects.toMatchObject(erro);
    expect(
      (await encontros.detalhe(padrinho, criado.id)).organizador.presenteEm,
    ).toBeNull();

    await expect(
      confirmar(padrinho, criado.id, { ...noLocal(), agenda: remarcado.agenda }),
    ).resolves.toMatchObject({ encontroId: criado.id });
  });

  it('bloqueia alterações a partir do início, mesmo sem presenças', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro(120));
    await expect(
      encontros.editar(padrinho, criado.id, dadosDoEncontro(-5)),
    ).rejects.toMatchObject({ response: { motivo: 'periodo-invalido' } });

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(criado.inicio));
      expect(await encontros.detalhe(padrinho, criado.id)).toMatchObject({
        podeAlterar: false,
        podeRemarcar: false,
      });
      for (const dados of [
        { descricao: 'Nova descrição' },
        dadosDoEncontro(120),
      ]) {
        await expect(
          encontros.editar(padrinho, criado.id, dados),
        ).rejects.toMatchObject({
          response: { motivo: 'encontro-em-andamento' },
        });
      }
      await expect(
        encontros.cancelar(padrinho, criado.id, COORDENADORA),
      ).rejects.toMatchObject({
        response: { motivo: 'encontro-em-andamento' },
      });
      expect(await encontros.detalhe(padrinho, criado.id)).toMatchObject({
        status: 'agendado',
        historico: [],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('recusa a resposta dada sobre a agenda anterior à remarcação', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro(120));
    const vista = await encontros.detalhe(apadrinhado, criado.id);
    await encontros.editar(padrinho, criado.id, {
      inicio: new Date(agora() + 180 * MIN).toISOString(),
      fim: new Date(agora() + 240 * MIN).toISOString(),
    });

    await expect(
      encontros.responder(apadrinhado, criado.id, {
        resposta: 'aceito',
        agenda: vista.agenda,
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { motivo: 'agenda-alterada' },
    });
    const atual = await encontros.detalhe(apadrinhado, criado.id);
    expect(atual.agenda).not.toBe(vista.agenda);
    expect(atual.meuConvite?.resposta).toBe('pendente');

    const aceito = await encontros.responder(apadrinhado, criado.id, {
      resposta: 'aceito',
      agenda: atual.agenda,
    });
    expect(aceito.meuConvite?.resposta).toBe('aceito');
    await encontros.editar(padrinho, criado.id, { descricao: 'Levar caderno' });
    const depoisDaDescricao = await encontros.detalhe(apadrinhado, criado.id);
    expect(depoisDaDescricao.agenda).toBe(atual.agenda);
    await encontros.cancelar(padrinho, criado.id, 'teste@pucminas.edu.br');
  });

  it('voltar ao horário original não reaproveita o aceite dado antes', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro(120));
    const original = await encontros.detalhe(apadrinhado, criado.id);
    const outroHorario = dadosDoEncontro(180);
    await encontros.editar(padrinho, criado.id, {
      inicio: outroHorario.inicio,
      fim: outroHorario.fim,
    });
    await encontros.editar(padrinho, criado.id, {
      inicio: criado.inicio,
      fim: criado.fim,
    });

    const devolta = await encontros.detalhe(apadrinhado, criado.id);
    expect([devolta.inicio, devolta.local.pucstopId]).toEqual([
      original.inicio,
      original.local.pucstopId,
    ]);
    expect(devolta.agenda).not.toBe(original.agenda);
    await expect(
      encontros.responder(apadrinhado, criado.id, {
        resposta: 'aceito',
        agenda: original.agenda,
      }),
    ).rejects.toMatchObject({ response: { motivo: 'agenda-alterada' } });
    expect(
      (await encontros.detalhe(apadrinhado, criado.id)).meuConvite?.resposta,
    ).toBe('pendente');
    await encontros.cancelar(padrinho, criado.id, 'teste@pucminas.edu.br');
  });

  it('recusa marcar ou remarcar para fora do semestre do encontro', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro(120));
    const [ano, semestre] = CICLO.split('/').map(Number);
    const proximo =
      semestre === 1
        ? new Date(ano, 6, 2, 15, 0)
        : new Date(ano + 1, 0, 8, 15, 0);
    const foraDoSemestre = {
      inicio: proximo.toISOString(),
      fim: new Date(proximo.getTime() + 60 * MIN).toISOString(),
    };

    await expect(
      encontros.criar(padrinho, { ...dadosDoEncontro(), ...foraDoSemestre }),
    ).rejects.toMatchObject({
      response: { motivo: 'periodo-invalido', programa: CICLO },
    });
    await expect(
      encontros.editar(padrinho, criado.id, foraDoSemestre),
    ).rejects.toMatchObject({
      response: { motivo: 'periodo-invalido', programa: CICLO },
    });
    await encontros.cancelar(padrinho, criado.id, 'teste@pucminas.edu.br');
  });

  it('reabre os convites ao reagendar um encontro ainda sem presença', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro(120));
    await responder(apadrinhado, criado.id, 'aceito');

    const remarcado = await encontros.editar(padrinho, criado.id, {
      inicio: new Date(agora() + 180 * MIN).toISOString(),
      fim: new Date(agora() + 240 * MIN).toISOString(),
    });

    expect(remarcado.convites[0].resposta).toBe('pendente');
    expect(remarcado.convites[0].respondidoEm).toBeNull();
  });

  it('mantém o encontro quando o PucStop é desativado depois', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro(120));
    const pucstops = new PucStopsAdminService(ds);
    await pucstops.definirAtivo(totem.id, false);
    try {
      const visto = await encontros.detalhe(apadrinhado, criado.id);
      expect(visto.local.ativo).toBe(false);
      expect(visto.status).toBe('agendado');
      await expect(
        encontros.criar(padrinho, dadosDoEncontro(120)),
      ).rejects.toMatchObject({ response: { motivo: 'pucstop-inativo' } });
    } finally {
      await pucstops.definirAtivo(totem.id, true);
    }
  });

  it('exibe o status do PucStop anterior no histórico de quem perdeu o vínculo', async () => {
    const criado = await encontros.criar(padrinho, {
      ...dadosDoEncontro(120),
      apadrinhadoIds: [apadrinhado, terceiro],
    });
    const pucstops = new PucStopsAdminService(ds);
    const novo = await pucstops.criar(
      {
        nome: 'Novo local ativo do encontro',
        latitude: totem.latitude,
        longitude: totem.longitude,
        xp: 10,
        raioMetros: 30,
      },
      null,
    );
    await definirVinculoDoTerceiro(false);
    try {
      await encontros.editar(padrinho, criado.id, { pucstopId: novo.id });
      await pucstops.definirAtivo(totem.id, false);

      const localAnterior = { ...criado.local, ativo: false };
      expect((await encontros.detalhe(terceiro, criado.id)).local).toEqual(
        localAnterior,
      );
      expect(
        (await encontros.listar(terceiro)).find((e) => e.id === criado.id)?.local,
      ).toEqual(localAnterior);
      expect((await encontros.detalhe(apadrinhado, criado.id)).local).toEqual({
        pucstopId: novo.id,
        nome: novo.nome,
        ativo: true,
      });
    } finally {
      await pucstops.definirAtivo(totem.id, true);
      await definirVinculoDoTerceiro(true);
    }
  });

  it('mantém o local aceito mesmo se o PucStop for movido antes do check-in', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro());
    await responder(apadrinhado, criado.id, 'aceito');
    const geo = await schemaPostgis((sql, p) => ds.query(sql, p));
    const atualizarLocal = (nome: string, longitude: number) =>
      ds.query(
        `UPDATE mapa.pucstops SET nome = $2, localizacao = ${geo}.ST_SetSRID(${geo}.ST_MakePoint($3, $4), 4326) WHERE id = $1`,
        [totem.id, nome, longitude, totem.latitude],
      );
    try {
      await atualizarLocal('PucStop transferido', totem.longitude + 0.003);
      expect((await encontros.detalhe(apadrinhado, criado.id)).local.nome).toBe(
        criado.local.nome,
      );
      expect(await confirmar(apadrinhado, criado.id, noLocal())).toMatchObject({
        encontroRealizado: false,
        confirmadoEm: expect.any(String),
      });
    } finally {
      await atualizarLocal(criado.local.nome, totem.longitude);
    }
  });

  it('somente o organizador vê respostas e presenças dos outros convidados', async () => {
    const criado = await encontros.criar(padrinho, {
      ...dadosDoEncontro(),
      apadrinhadoIds: [apadrinhado, terceiro],
    });
    await responder(terceiro, criado.id, 'aceito');
    await confirmar(terceiro, criado.id, noLocal());

    const organizador = await encontros.detalhe(padrinho, criado.id);
    expect(organizador.convites).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          usuarioId: apadrinhado,
          resposta: 'pendente',
        }),
        expect.objectContaining({
          usuarioId: terceiro,
          resposta: 'aceito',
          presenteEm: expect.any(String),
        }),
      ]),
    );
    const detalhe = await encontros.detalhe(apadrinhado, criado.id);
    const lista = (await encontros.listar(apadrinhado)).find(
      (e) => e.id === criado.id,
    );
    expect(detalhe.convites).toEqual([
      expect.objectContaining({ usuarioId: apadrinhado, presenteEm: null }),
    ]);
    expect(lista?.convites).toEqual(detalhe.convites);
  });

  it('cada remarcação concorrente retorna e grava o próprio horário', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro(120));
    const primeiraData = dadosDoEncontro(180);
    const segundaData = dadosDoEncontro(240);
    let entrou!: () => void;
    let liberar!: () => void;
    const naLeitura = new Promise<void>((resolve) => {
      entrou = resolve;
    });
    const podeLer = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    const detalhe = encontros.detalhe.bind(encontros);
    const leitura = vi
      .spyOn(encontros, 'detalhe')
      .mockImplementationOnce(async (...args) => {
        entrou();
        await podeLer;
        return detalhe(...args);
      });
    const primeira = encontros.editar(padrinho, criado.id, primeiraData);
    let segunda: typeof primeira | undefined;
    try {
      await Promise.race([naLeitura, primeira]);
      segunda = encontros.editar(padrinho, criado.id, segundaData);
      await esperarTravaDeEncontro();
      liberar();
      const alterados = await Promise.all([primeira, segunda]);
      expect(alterados.map((e) => e.inicio)).toEqual([
        primeiraData.inicio,
        segundaData.inicio,
      ]);
      const avisos = await ds.query(
        `SELECT mensagem, chave FROM feed.notificacoes
         WHERE usuario_id = $1 AND tipo = 'ENCONTRO_ALTERADO' AND link = $2 ORDER BY criado_em`,
        [apadrinhado, `/encontros/${criado.id}`],
      );
      const anteriores = [criado, alterados[0]];
      expect(avisos.map((a: { mensagem: string }) => a.mensagem)).toEqual(
        alterados.map(
          (e, i) =>
            notificacaoEncontroAlterado(
              { id: e.id, inicio: new Date(e.inicio), local: e.local.nome },
              '',
              {
                inicio: new Date(anteriores[i].inicio),
                local: anteriores[i].local.nome,
              },
            ).mensagem,
        ),
      );
      expect(
        (await encontros.detalhe(padrinho, criado.id)).historico.map((a) => [
          a.anterior.inicio,
          a.novo?.inicio,
        ]),
      ).toEqual([
        [criado.inicio, primeiraData.inicio],
        [primeiraData.inicio, segundaData.inicio],
      ]);
      expect(avisos[0].chave).not.toBe(avisos[1].chave);
    } finally {
      liberar();
      await Promise.allSettled([primeira, segunda]);
      leitura.mockRestore();
    }
  });

  it('recusa presença de convite recusado em corrida com a trava', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro());
    await responder(apadrinhado, criado.id, 'aceito');
    const qr = ds.createQueryRunner();
    await qr.startTransaction();
    try {
      await qr.query(`SELECT id FROM feed.encontros WHERE id = $1 FOR UPDATE`, [
        criado.id,
      ]);
      await qr.query(
        `UPDATE feed.encontro_convites SET resposta = 'recusado' WHERE encontro_id = $1`,
        [criado.id],
      );
      const pendente = presencas
        .confirmar(apadrinhado, criado.id, noLocal())
        .catch((erro: unknown) => erro);
      await esperarTravaDeEncontro();
      await qr.commitTransaction();
      expect(await pendente).toMatchObject({
        response: { motivo: 'convite-nao-aceito' },
      });
    } finally {
      if (qr.isTransactionActive) await qr.rollbackTransaction();
      await qr.release();
    }
    const [{ total }] = (await ds.query(
      `SELECT count(*)::int AS total FROM feed."encontro_presencas" WHERE "encontro_id" = $1`,
      [criado.id],
    )) as Array<{ total: number }>;
    expect(total).toBe(0);
  });

  async function esperarTravaDeEncontro(
    consulta = '%"encontros" WHERE "id" = $1 FOR UPDATE%',
  ) {
    for (let tentativa = 0; tentativa < 100; tentativa++) {
      const [{ esperando }] = (await ds.query(
        `SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
            AND wait_event_type = 'Lock' AND query LIKE $1
        ) AS esperando`,
        [consulta],
      )) as Array<{ esperando: boolean }>;
      if (esperando) return;
      await new Promise((resolver) => setTimeout(resolver, 10));
    }
    throw new Error(`A operação não aguardou a trava da consulta ${consulta}.`);
  }

  it('uma recusa iniciada durante a confirmação aguarda e preserva a presença', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro());
    await responder(apadrinhado, criado.id, 'aceito');
    const qr = ds.createQueryRunner();
    await qr.startTransaction();
    try {
      await qr.query(`SELECT id FROM feed.encontros WHERE id = $1 FOR UPDATE`, [
        criado.id,
      ]);
      await qr.query(
        `INSERT INTO feed.encontro_presencas (encontro_id, usuario_id, distancia_metros, confirmada_por_codigo) VALUES ($1, $2, 0, true)`,
        [criado.id, apadrinhado],
      );
      const pendente = responder(apadrinhado, criado.id, 'recusado').catch(
        (erro: unknown) => erro,
      );
      await esperarTravaDeEncontro();
      await qr.commitTransaction();
      expect(await pendente).toMatchObject({
        response: { motivo: 'encontro-em-andamento' },
      });
      const depois = await encontros.detalhe(apadrinhado, criado.id);
      expect(depois.meuConvite).toMatchObject({
        resposta: 'aceito',
        presenteEm: expect.any(String),
      });
    } finally {
      if (qr.isTransactionActive) await qr.rollbackTransaction();
      await qr.release();
    }
  });

  it('confirmações simultâneas da mesma dupla não entram em deadlock', async () => {
    // Dois encontros seguidos (sem sobreposição), ambos com o check-in aberto.
    const a = await encontros.criar(padrinho, dadosDoEncontro(-55));
    const b = await encontros.criar(padrinho, dadosDoEncontro(5));
    for (const encontro of [a, b]) {
      await responder(apadrinhado, encontro.id, 'aceito');
    }
    await confirmar(padrinho, a.id, noLocal());
    await confirmar(apadrinhado, b.id, noLocal());

    const [umA, umB] = await Promise.all([
      confirmar(apadrinhado, a.id, noLocal()),
      confirmar(padrinho, b.id, noLocal()),
    ]);
    expect(umA.encontroRealizado).toBe(true);
    expect(umB.encontroRealizado).toBe(true);
  });

  it('respeita limiteRepeticoes sob confirmações concorrentes', async () => {
    const antes = await creditosDoCiclo(padrinho);
    const [{ id: regraId }] = (await ds.query(
      `SELECT "id" FROM "${SCHEMA_GAMIFICACAO}"."regras_xp" WHERE "acao" = $1`,
      [ACAO_XP_ENCONTRO],
    )) as Array<{ id: number }>;
    await regras.atualizar(
      regraId,
      { valorXp: 25, elegibilidade: 'padrinho', limiteRepeticoes: antes + 1 },
      COORDENADORA,
    );
    // Dois encontros seguidos (sem sobreposição), ambos com o check-in aberto.
    const a = await encontros.criar(padrinho, dadosDoEncontro(-55));
    const b = await encontros.criar(padrinho, {
      ...dadosDoEncontro(5),
      apadrinhadoIds: [terceiro],
    });
    for (const [encontro, aluno] of [
      [a, apadrinhado],
      [b, terceiro],
    ] as const) {
      await responder(aluno, encontro.id, 'aceito');
      await confirmar(padrinho, encontro.id, noLocal());
    }
    await Promise.all([
      confirmar(apadrinhado, a.id, noLocal()),
      confirmar(terceiro, b.id, noLocal()),
    ]);

    expect(await creditosDoCiclo(padrinho)).toBe(antes + 1);
    await regras.atualizar(
      regraId,
      { valorXp: 25, elegibilidade: 'todos', limiteRepeticoes: null },
      COORDENADORA,
    );
  });

  it('ativar a regra depois não paga quem confirmou antes', async () => {
    const [{ id: regraId }] = (await ds.query(
      `SELECT "id" FROM "${SCHEMA_GAMIFICACAO}"."regras_xp" WHERE "acao" = $1`,
      [ACAO_XP_ENCONTRO],
    )) as Array<{ id: number }>;
    await regras.definirAtivo(regraId, false);

    const criado = await encontros.criar(padrinho, {
      ...dadosDoEncontro(),
      apadrinhadoIds: [apadrinhado, terceiro],
    });
    for (const quem of [apadrinhado, terceiro]) {
      await responder(quem, criado.id, 'aceito');
    }
    await confirmar(padrinho, criado.id, noLocal());
    await confirmar(apadrinhado, criado.id, noLocal());

    await regras.definirAtivo(regraId, true);
    const depois = await confirmar(terceiro, criado.id, noLocal());

    expect(depois.xpGanho).toBeGreaterThan(0);
    const pagos = (await ds.query(
      `SELECT "usuario_id" FROM "${SCHEMA_GAMIFICACAO}"."xp_movimentacoes" ` +
        `WHERE "referencia_id" LIKE $1 ORDER BY "usuario_id"`,
      [`${criado.id}%`],
    )) as Array<{ usuario_id: number }>;
    expect(pagos.map((p) => p.usuario_id)).toEqual([terceiro]);
  });

  it('recusa presença fora da janela do encontro', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro(600));
    await responder(apadrinhado, criado.id, 'aceito');

    await expect(
      confirmar(apadrinhado, criado.id, noLocal()),
    ).rejects.toMatchObject({ response: { motivo: 'fora-da-janela' } });
  });

  it('recusa check-in quando o prazo fecha durante a espera pela trava do participante', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro(5));
    const limite = fimDoCheckin(new Date(criado.fim)).getTime();
    const bloqueio = ds.createQueryRunner();
    await bloqueio.startTransaction();
    let checkin: ReturnType<EncontrosPresencaService['confirmar']> | undefined;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await bloqueio.query('SELECT pg_advisory_xact_lock($1, $2)', [
        TRAVA_PRESENCA_PARTICIPANTE,
        padrinho,
      ]);
      vi.setSystemTime(limite - 1000);
      checkin = presencas.confirmar(padrinho, criado.id, {
        ...noLocal(),
        agenda: criado.agenda,
      });
      void checkin.catch(() => undefined);
      await esperarTravaDeEncontro('%pg_advisory_xact_lock($1, $2)%');

      vi.setSystemTime(limite + 1000);
      await bloqueio.commitTransaction();

      await expect(checkin).rejects.toMatchObject({
        status: 422,
        response: { motivo: 'fora-da-janela' },
      });
      expect(
        (await encontros.detalhe(padrinho, criado.id)).organizador.presenteEm,
      ).toBeNull();
    } finally {
      vi.useRealTimers();
      if (bloqueio.isTransactionActive) await bloqueio.rollbackTransaction();
      await bloqueio.release();
      await checkin?.catch(() => undefined);
    }
  });

  it('o apadrinhado confirma com o código que o padrinho recebe da API', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro());
    await responder(apadrinhado, criado.id, 'aceito');
    await expect(
      presencas.codigoParaApadrinhados(apadrinhado, criado.id),
    ).rejects.toMatchObject({ status: 404 });
    await confirmar(padrinho, criado.id);

    const tela = await presencas.codigoParaApadrinhados(padrinho, criado.id);
    expect(tela.codigo).toMatch(/^\d{6}$/);
    const presenca = await presencas.confirmar(apadrinhado, criado.id, {
      ...noLocal(),
      agenda: criado.agenda,
      codigo: `${tela.codigo.slice(0, 3)} ${tela.codigo.slice(3)}`,
    });

    expect(presenca.encontroRealizado).toBe(true);
    const provas = (await ds.query(
      `SELECT usuario_id, confirmada_por_codigo FROM feed.encontro_presencas
        WHERE encontro_id = $1 ORDER BY usuario_id`,
      [criado.id],
    )) as Array<{ usuario_id: number; confirmada_por_codigo: boolean }>;
    expect(provas).toEqual(
      [
        { usuario_id: padrinho, confirmada_por_codigo: false },
        { usuario_id: apadrinhado, confirmada_por_codigo: true },
      ].sort((x, y) => x.usuario_id - y.usuario_id),
    );
  });

  it('presença gravada antes do código não valida o encontro e pode ser refeita com ele', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro());
    await responder(apadrinhado, criado.id, 'aceito');
    // Presença de antes da migration do código (confirmada_por_codigo = false).
    await ds.query(
      `INSERT INTO feed.encontro_presencas (encontro_id, usuario_id, distancia_metros) VALUES ($1, $2, 5)`,
      [criado.id, apadrinhado],
    );

    const doPadrinho = await confirmar(padrinho, criado.id);
    expect(doPadrinho.encontroRealizado).toBe(false);
    const visto = await encontros.detalhe(apadrinhado, criado.id);
    expect(visto).toMatchObject({ podeConfirmarPresenca: true });
    expect(visto.meuConvite?.presenteEm).toBeNull();
    const peloPadrinho = await encontros.detalhe(padrinho, criado.id);
    expect(
      peloPadrinho.convites.find((c) => c.usuarioId === apadrinhado)
        ?.presenteEm,
    ).toBeNull();

    const comCodigo = await confirmar(apadrinhado, criado.id);

    expect(comCodigo.encontroRealizado).toBe(true);
    const linhas = (await ds.query(
      `SELECT usuario_id, confirmada_por_codigo, contabilizada_em IS NOT NULL AS contou
        FROM feed.encontro_presencas WHERE encontro_id = $1 ORDER BY usuario_id`,
      [criado.id],
    )) as Array<{
      usuario_id: number;
      confirmada_por_codigo: boolean;
      contou: boolean;
    }>;
    expect(linhas).toEqual(
      [
        { usuario_id: padrinho, confirmada_por_codigo: false, contou: true },
        { usuario_id: apadrinhado, confirmada_por_codigo: true, contou: true },
      ].sort((x, y) => x.usuario_id - y.usuario_id),
    );
  });

  it('sem o código não há presença, e os erros ficam gravados até bloquear', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro());
    await responder(apadrinhado, criado.id, 'aceito');
    const posicao = { ...noLocal(), agenda: criado.agenda };
    await expect(
      presencas.confirmar(apadrinhado, criado.id, posicao),
    ).rejects.toMatchObject({ response: { motivo: 'codigo-obrigatorio' } });
    const certo = (await noLocalCom(criado.id)).codigo;
    const errado = certo === '000000' ? '111111' : '000000';
    for (let tentativa = 1; tentativa <= 5; tentativa++) {
      await expect(
        presencas.confirmar(apadrinhado, criado.id, {
          ...posicao,
          codigo: errado,
        }),
      ).rejects.toMatchObject({
        response: {
          motivo: 'codigo-invalido',
          tentativasRestantes: 5 - tentativa,
        },
      });
    }
    await expect(
      presencas.confirmar(apadrinhado, criado.id, {
        ...posicao,
        codigo: certo,
      }),
    ).rejects.toMatchObject({
      status: 429,
      response: { motivo: 'muitas-tentativas' },
    });
    const [{ tentativas, presencas: gravadas }] = (await ds.query(
      `SELECT (SELECT count(*)::int FROM feed.encontro_tentativas_codigo
                WHERE encontro_id = $1 AND usuario_id = $2) AS tentativas,
              (SELECT count(*)::int FROM feed.encontro_presencas
                WHERE encontro_id = $1) AS presencas`,
      [criado.id, apadrinhado],
    )) as Array<{ tentativas: number; presencas: number }>;
    expect({ tentativas, gravadas }).toEqual({ tentativas: 5, gravadas: 0 });
  });

  it('recusa presença longe do PucStop', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro());
    await responder(apadrinhado, criado.id, 'aceito');

    await expect(
      confirmar(apadrinhado, criado.id, {
        latitude: totem.latitude + 0.01,
        longitude: totem.longitude,
        accuracy: 8,
      }),
    ).rejects.toMatchObject({ response: { motivo: 'fora-do-local' } });
  });

  it('não dá o encontro por realizado com a presença de quem perdeu o vínculo', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro());
    await responder(apadrinhado, criado.id, 'aceito');
    const vinculo = `UPDATE feed.matching_vinculos SET ativo = $1
      WHERE apadrinhado_participacao_id = (
        SELECT p.id FROM feed.participacoes p JOIN feed.usuarios u ON lower(u.email) = lower(p.usuario_id)
        WHERE u.id = $2)`;
    const antes = await creditosDoCiclo(padrinho);
    try {
      const doApadrinhado = await confirmar(apadrinhado, criado.id, noLocal());
      expect(doApadrinhado.encontroRealizado).toBe(false);
      await ds.query(vinculo, [false, apadrinhado]);

      const doPadrinho = await confirmar(padrinho, criado.id, noLocal());

      expect(doPadrinho.encontroRealizado).toBe(false);
      expect(doPadrinho.xpGanho).toBe(0);
      const [{ total }] = (await ds.query(
        `SELECT count(*)::int AS total FROM feed.encontro_realizacoes WHERE encontro_id = $1`,
        [criado.id],
      )) as Array<{ total: number }>;
      expect(total).toBe(0);
      expect(await creditosDoCiclo(padrinho)).toBe(antes);
      expect((await encontros.detalhe(padrinho, criado.id)).realizado).toBe(
        false,
      );
    } finally {
      await ds.query(vinculo, [true, apadrinhado]);
    }
  });

  it.each([true, false])(
    'reenvia presença antiga com a realização visível no detalhe (realizado antes do fim do vínculo: %s)',
    async (realizadoAntes) => {
      const criado = await encontros.criar(padrinho, {
        ...dadosDoEncontro(5),
        apadrinhadoIds: [apadrinhado, terceiro],
      });
      await responder(apadrinhado, criado.id, 'aceito');
      await responder(terceiro, criado.id, 'aceito');
      const original = await confirmar(terceiro, criado.id);
      const realizar = async () => {
        await confirmar(padrinho, criado.id);
        await confirmar(apadrinhado, criado.id);
      };
      if (realizadoAntes) await realizar();
      await definirVinculoDoTerceiro(false);
      try {
        if (!realizadoAntes) await realizar();
        const detalhe = await encontros.detalhe(terceiro, criado.id);
        expect(detalhe.realizado).toBe(realizadoAntes);
        expect((await encontros.detalhe(padrinho, criado.id)).realizado).toBe(
          true,
        );
        await expect(
          presencas.confirmar(terceiro, criado.id, {}),
        ).resolves.toMatchObject({
          confirmadoEm: original.confirmadoEm,
          encontroRealizado: detalhe.realizado,
          xpGanho: 0,
        });
      } finally {
        await definirVinculoDoTerceiro(true);
      }
    },
  );

  it('um check-in tardio aguarda o encerramento concorrente do vínculo e é recusado', async () => {
    const criado = await encontros.criar(padrinho, {
      ...dadosDoEncontro(),
      apadrinhadoIds: [apadrinhado, terceiro],
    });
    await responder(apadrinhado, criado.id, 'aceito');
    await responder(terceiro, criado.id, 'aceito');
    await confirmar(padrinho, criado.id, noLocal());
    expect(
      (await confirmar(apadrinhado, criado.id, noLocal())).encontroRealizado,
    ).toBe(true);
    const comCodigo = await noLocalCom(criado.id);
    const antes = await creditosDoCiclo(terceiro);
    const revogacao = ds.createQueryRunner();
    await revogacao.startTransaction();
    let tentativa:
      ReturnType<EncontrosPresencaService['confirmar']> | undefined;
    try {
      await revogacao.query(
        'SELECT id FROM feed.programas WHERE codigo = $1 FOR UPDATE',
        [CICLO],
      );
      await definirVinculoDoTerceiro(false, true, revogacao);
      tentativa = presencas.confirmar(terceiro, criado.id, comCodigo);
      void tentativa.catch(() => undefined);
      await esperarTravaDeEncontro(
        '%"programas" WHERE "codigo" = $1 FOR SHARE%',
      );
      await revogacao.commitTransaction();
      await expect(tentativa).rejects.toMatchObject({
        response: { motivo: 'nao-vinculado' },
      });
      const contabilizadas = (await ds.query(
        `SELECT usuario_id FROM feed.encontro_presencas
          WHERE encontro_id = $1 ORDER BY usuario_id`,
        [criado.id],
      )) as Array<{ usuario_id: number }>;
      expect(contabilizadas.map((c) => c.usuario_id)).toEqual(
        [padrinho, apadrinhado].sort((a, b) => a - b),
      );
      expect(await creditosDoCiclo(terceiro)).toBe(antes);
    } finally {
      if (revogacao.isTransactionActive) await revogacao.rollbackTransaction();
      await revogacao.release();
      await Promise.allSettled([tentativa]);
      await definirVinculoDoTerceiro(true);
    }
  });

  it('presença de quem perdeu a elegibilidade antes da realização não conta para missão', async () => {
    const adminMissoes = new MissoesAdminService(ds);
    const missao = await adminMissoes.criar(
      {
        titulo: 'Participe de dois encontros',
        descricao: 'Confirme presença em dois encontros.',
        tipo: 'UNICA',
        xp: 70,
        requisito: 'ENCONTRO',
        quantidade: 2,
        ativar: true,
      },
      null,
    );
    const vinculo = `UPDATE feed.matching_vinculos SET ativo = $1
      WHERE apadrinhado_participacao_id = (
        SELECT p.id FROM feed.participacoes p JOIN feed.usuarios u ON lower(u.email) = lower(p.usuario_id)
        WHERE u.id = $2)`;
    const conclusoes = async (usuarioId: number) =>
      (
        (await ds.query(
          `SELECT count(*)::int AS total FROM gamificacao.missoes_conclusoes
            WHERE missao_id = $1 AND usuario_id = $2`,
          [missao.id, usuarioId],
        )) as Array<{ total: number }>
      )[0].total;
    try {
      const primeiro = await encontros.criar(padrinho, {
        ...dadosDoEncontro(),
        apadrinhadoIds: [apadrinhado, terceiro],
      });
      await responder(apadrinhado, primeiro.id, 'aceito');
      await responder(terceiro, primeiro.id, 'aceito');
      await confirmar(apadrinhado, primeiro.id, noLocal());
      await ds.query(vinculo, [false, apadrinhado]);
      await confirmar(padrinho, primeiro.id, noLocal());
      const validado = await confirmar(terceiro, primeiro.id, noLocal());
      expect(validado.encontroRealizado).toBe(true);
      const [{ contabilizada }] = (await ds.query(
        `SELECT contabilizada_em IS NOT NULL AS contabilizada FROM feed.encontro_presencas
          WHERE encontro_id = $1 AND usuario_id = $2`,
        [primeiro.id, apadrinhado],
      )) as Array<{ contabilizada: boolean }>;
      expect(contabilizada).toBe(false);

      await ds.query(vinculo, [true, apadrinhado]);
      await moverParaOPassado(primeiro.id);
      const segundo = await encontros.criar(padrinho, dadosDoEncontro());
      await responder(apadrinhado, segundo.id, 'aceito');
      await confirmar(padrinho, segundo.id, noLocal());
      const valido = await confirmar(apadrinhado, segundo.id, noLocal());

      expect(valido).toMatchObject({ encontroRealizado: true, xpMissao: 0 });
      expect(await conclusoes(apadrinhado)).toBe(0);
      expect(await conclusoes(padrinho)).toBe(1);
      const missoes = new MissoesService(
        ds,
        new NotificacoesService(ds),
        regras,
      );
      const lista = await missoes.listar(apadrinhado, new Date(), {
        podePublicar: false,
        temPar: true,
        papel: 'apadrinhado',
      });
      expect(lista.missoes.find((m) => m.id === missao.id)?.progresso).toEqual({
        atual: 1,
        meta: 2,
      });
    } finally {
      await ds.query(vinculo, [true, apadrinhado]);
      await adminMissoes.definirAtiva(missao.id, false);
    }
  });

  it('quem confirma na segunda um encontro validado no domingo cumpre a semanal nova', async () => {
    const adminMissoes = new MissoesAdminService(ds);
    const evento = await encontros.criar(padrinho, {
      ...dadosDoEncontro(),
      apadrinhadoIds: [apadrinhado, terceiro],
    });
    await responder(apadrinhado, evento.id, 'aceito');
    await responder(terceiro, evento.id, 'aceito');
    await confirmar(padrinho, evento.id, noLocal());
    const validacao = await confirmar(apadrinhado, evento.id, noLocal());
    expect(validacao.encontroRealizado).toBe(true);
    // Leva a validação para o domingo da semana anterior: padrinho e o
    // primeiro convidado contaram lá; o segundo confirma agora (a "segunda").
    const semana = semanaDe(new Date());
    const domingo = `($2::date::timestamp AT TIME ZONE 'America/Sao_Paulo') - interval '1 hour'`;
    await ds.query(
      `UPDATE feed.encontro_realizacoes SET realizado_em = ${domingo} WHERE encontro_id = $1`,
      [evento.id, semana],
    );
    await ds.query(
      `UPDATE feed.encontro_presencas SET contabilizada_em = ${domingo}
        WHERE encontro_id = $1 AND contabilizada_em IS NOT NULL`,
      [evento.id, semana],
    );
    const semanal = await adminMissoes.criar(
      {
        titulo: 'Encontro desta semana',
        descricao: 'Confirme presença num encontro nesta semana.',
        tipo: 'SEMANAL',
        xp: 40,
        requisito: 'ENCONTRO',
        ativar: true,
      },
      null,
    );
    await ds.query(
      `UPDATE gamificacao.missoes SET publicada_em = ${domingo} - interval '2 days' WHERE id = $1`,
      [semanal.id, semana],
    );
    try {
      const segunda = await confirmar(terceiro, evento.id, noLocal());

      expect(segunda.encontroRealizado).toBe(true);
      expect(segunda.xpMissao).toBeGreaterThan(0);
      const conclusoes = (await ds.query(
        `SELECT usuario_id, to_char(semana, 'YYYY-MM-DD') AS semana, xp_creditado
          FROM gamificacao.missoes_conclusoes WHERE missao_id = $1 ORDER BY usuario_id`,
        [semanal.id],
      )) as Array<{ usuario_id: number; semana: string; xp_creditado: number }>;
      expect(conclusoes).toEqual([
        {
          usuario_id: terceiro,
          semana,
          xp_creditado: segunda.xpMissao,
        },
      ]);
      const missoes = new MissoesService(
        ds,
        new NotificacoesService(ds),
        regras,
      );
      const daSemana = (
        await missoes.listar(terceiro, new Date(), {
          podePublicar: false,
          temPar: true,
          papel: 'apadrinhado',
        })
      ).missoes.find((m) => m.id === semanal.id);
      expect(daSemana).toMatchObject({ progresso: { atual: 1, meta: 1 } });
    } finally {
      await adminMissoes.definirAtiva(semanal.id, false);
    }
  });

  it('conclui a missão que abre enquanto o check-in espera pela trava do encontro', async () => {
    const evento = await encontros.criar(padrinho, dadosDoEncontro(5));
    await responder(apadrinhado, evento.id, 'aceito');
    await confirmar(apadrinhado, evento.id);
    const adminMissoes = new MissoesAdminService(ds);
    const inicio = new Date(Date.now() + 5 * MIN);
    const missao = await adminMissoes.criar(
      {
        titulo: 'Missão que abre durante o check-in',
        descricao: 'Confirme presença no encontro.',
        tipo: 'UNICA',
        xp: 70,
        requisito: 'ENCONTRO',
        inicio: inicio.toISOString(),
        ativar: true,
      },
      null,
    );
    const bloqueio = ds.createQueryRunner();
    await bloqueio.startTransaction();
    let checkin: ReturnType<EncontrosPresencaService['confirmar']> | undefined;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await bloqueio.query(
        'SELECT id FROM feed.encontros WHERE id = $1 FOR UPDATE',
        [evento.id],
      );
      vi.setSystemTime(inicio.getTime() - 1000);
      checkin = presencas.confirmar(padrinho, evento.id, {
        ...noLocal(),
        agenda: evento.agenda,
      });
      void checkin.catch(() => undefined);
      await esperarTravaDeEncontro();

      const instante = new Date(inicio.getTime() + 1000);
      vi.setSystemTime(instante);
      await bloqueio.commitTransaction();

      await expect(checkin).resolves.toMatchObject({
        encontroRealizado: true,
        confirmadoEm: instante.toISOString(),
        xpMissao: 70,
      });
      expect(
        await ds.query(
          `SELECT p.contabilizada_em, c.xp_creditado, r.realizado_em
             FROM feed.encontro_presencas p
             JOIN feed.encontro_realizacoes r USING (encontro_id)
             JOIN gamificacao.missoes_conclusoes c ON c.usuario_id = p.usuario_id
             WHERE p.encontro_id = $1 AND p.usuario_id = $2 AND c.missao_id = $3`,
          [evento.id, padrinho, missao.id],
        ),
      ).toEqual([
        { contabilizada_em: instante, xp_creditado: 70, realizado_em: instante },
      ]);
    } finally {
      vi.useRealTimers();
      if (bloqueio.isTransactionActive) await bloqueio.rollbackTransaction();
      await bloqueio.release();
      await checkin?.catch(() => undefined);
      await adminMissoes.definirAtiva(missao.id, false);
    }
  });

  it('credita missão publicada antes da presença enquanto o check-in aguarda o catálogo', async () => {
    const encontro = await encontros.criar(padrinho, dadosDoEncontro(5));
    await responder(apadrinhado, encontro.id, 'aceito');
    await confirmar(apadrinhado, encontro.id);
    const admin = new MissoesAdminService(ds);
    const dados = {
      descricao: 'Confirme presença no encontro.',
      tipo: 'UNICA',
      xp: 70,
      requisito: 'ENCONTRO',
    } as const;
    const existente = await admin.criar(
      {
        ...dados,
        titulo: 'Missão agendada para outro dia',
        inicio: new Date(agora() + 24 * 60 * MIN).toISOString(),
        ativar: true,
      },
      null,
    );
    const nova = await admin.criar(
      { ...dados, titulo: 'Missão publicada durante a espera' },
      null,
    );
    const publicacao = ds.createQueryRunner();
    await publicacao.startTransaction();
    let checkin: ReturnType<EncontrosPresencaService['confirmar']> | undefined;
    try {
      await publicacao.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [
        TRAVA_CATALOGO_MISSOES,
        CICLO,
      ]);
      // A seleção anterior esperava pela linha da missão já ativa.
      await publicacao.query(
        'SELECT id FROM gamificacao.missoes WHERE id = $1 FOR UPDATE',
        [existente.id],
      );
      checkin = confirmar(padrinho, encontro.id);
      void checkin.catch(() => undefined);
      await esperarTravaDeEncontro('%$1%');

      await publicacao.query(
        `UPDATE gamificacao.missoes
           SET ativa = true, publicada_em = date_trunc('milliseconds', clock_timestamp())
           WHERE id = $1`,
        [nova.id],
      );
      await publicacao.commitTransaction();

      const resultado = await checkin;
      const [{ publicada_em }] = (await ds.query(
        'SELECT publicada_em FROM gamificacao.missoes WHERE id = $1',
        [nova.id],
      )) as Array<{ publicada_em: Date }>;
      expect(Date.parse(resultado.confirmadoEm)).toBeGreaterThanOrEqual(
        publicada_em.getTime(),
      );
      expect(resultado).toMatchObject({ encontroRealizado: true, xpMissao: 70 });
      expect(
        await ds.query(
          'SELECT xp_creditado FROM gamificacao.missoes_conclusoes WHERE missao_id = $1 AND usuario_id = $2',
          [nova.id, padrinho],
        ),
      ).toEqual([{ xp_creditado: 70 }]);
    } finally {
      if (publicacao.isTransactionActive) await publicacao.rollbackTransaction();
      await publicacao.release();
      await checkin?.catch(() => undefined);
      await admin.definirAtiva(existente.id, false);
      await admin.definirAtiva(nova.id, false);
    }
  });

  it.each([
    { operacao: 'arquivar', ativaAoContabilizar: true },
    { operacao: 'reativar', ativaAoContabilizar: false },
    { operacao: 'criar ativa', ativaAoContabilizar: false },
  ])(
    'preserva as missões ativas enquanto o check-in espera pela carteira ($operacao)',
    async ({ operacao, ativaAoContabilizar }) => {
      const encontro = await encontros.criar(padrinho, dadosDoEncontro(5));
      await responder(apadrinhado, encontro.id, 'aceito');
      await confirmar(apadrinhado, encontro.id);
      const admin = new MissoesAdminService(ds);
      const dados = {
        titulo: 'Missão durante a espera pela carteira',
        descricao: 'Confirme presença no encontro.',
        tipo: 'UNICA',
        xp: 70,
        requisito: 'ENCONTRO',
        ativar: true,
      } as const;
      const missao =
        operacao === 'criar ativa' ? null : await admin.criar(dados, null);
      if (missao && !ativaAoContabilizar) {
        await admin.definirAtiva(missao.id, false);
      }
      await ds.query(
        `INSERT INTO gamificacao.xp_carteiras (usuario_id) VALUES ($1) ON CONFLICT DO NOTHING`,
        [padrinho],
      );
      const bloqueio = ds.createQueryRunner();
      await bloqueio.startTransaction();
      let checkin: ReturnType<EncontrosPresencaService['confirmar']> | undefined;
      let alteracao: ReturnType<MissoesAdminService['definirAtiva']> | undefined;
      try {
        await travarCarteira(bloqueio, padrinho);
        checkin = confirmar(padrinho, encontro.id);
        void checkin.catch(() => undefined);
        await esperarTravaDeEncontro(
          '%"xp_carteiras" WHERE "usuario_id" = $1 FOR UPDATE%',
        );

        alteracao = missao
          ? admin.definirAtiva(missao.id, !ativaAoContabilizar)
          : admin.criar(dados, null);
        void alteracao.catch(() => undefined);
        await esperarTravaDeEncontro(
          missao
            ? '%pg_advisory_xact_lock($1, hashtext("ciclo"))%'
            : '%pg_advisory_xact_lock($1, hashtext($2))%',
        );
        await bloqueio.commitTransaction();

        const xpEsperado = ativaAoContabilizar ? 70 : 0;
        await expect(checkin).resolves.toMatchObject({
          encontroRealizado: true,
          xpMissao: xpEsperado,
        });
        const alterada = await alteracao;
        expect(
          await ds.query(
            `SELECT xp_creditado FROM gamificacao.missoes_conclusoes
             WHERE missao_id = $1 AND usuario_id = $2`,
            [alterada.id, padrinho],
          ),
        ).toEqual(ativaAoContabilizar ? [{ xp_creditado: xpEsperado }] : []);
      } finally {
        if (bloqueio.isTransactionActive) await bloqueio.rollbackTransaction();
        await bloqueio.release();
        const [alterada] = await Promise.allSettled([alteracao, checkin]);
        const limpar =
          alterada.status === 'fulfilled' ? (alterada.value ?? missao) : missao;
        if (limpar) await admin.definirAtiva(limpar.id, false);
      }
    },
  );

  it('registra a conclusão e o XP no instante da presença após a espera pela trava', async () => {
    const encontro = await encontros.criar(padrinho, dadosDoEncontro(5));
    await responder(apadrinhado, encontro.id, 'aceito');
    await confirmar(apadrinhado, encontro.id);
    const admin = new MissoesAdminService(ds);
    const missao = await admin.criar(
      {
        titulo: 'Missão para verificar o horário do extrato',
        descricao: 'Confirme presença no encontro.',
        tipo: 'UNICA',
        xp: 70,
        requisito: 'ENCONTRO',
        ativar: true,
      },
      null,
    );
    const bloqueio = ds.createQueryRunner();
    await bloqueio.startTransaction();
    let checkin: ReturnType<EncontrosPresencaService['confirmar']> | undefined;
    try {
      await bloqueio.query(
        'SELECT id FROM feed.encontros WHERE id = $1 FOR UPDATE',
        [encontro.id],
      );
      checkin = confirmar(padrinho, encontro.id);
      void checkin.catch(() => undefined);
      await esperarTravaDeEncontro();
      await new Promise((resolver) => setTimeout(resolver, 60));
      await bloqueio.commitTransaction();

      const resultado = await checkin;
      expect(resultado.xpMissao).toBe(70);
      const instante = new Date(resultado.confirmadoEm);
      expect(
        await ds.query(
          `SELECT p.contabilizada_em, c.criado_em AS concluida_em,
                  xp.criado_em AS creditado_em
           FROM feed.encontro_presencas p
           JOIN gamificacao.missoes_conclusoes c ON c.usuario_id = p.usuario_id
           JOIN gamificacao.xp_movimentacoes xp ON xp.id = c.movimentacao_id
           WHERE p.encontro_id = $1 AND p.usuario_id = $2 AND c.missao_id = $3`,
          [encontro.id, padrinho, missao.id],
        ),
      ).toEqual([
        {
          contabilizada_em: instante,
          concluida_em: instante,
          creditado_em: instante,
        },
      ]);
    } finally {
      if (bloqueio.isTransactionActive) await bloqueio.rollbackTransaction();
      await bloqueio.release();
      await checkin?.catch(() => undefined);
      await admin.definirAtiva(missao.id, false);
    }
  });

  it('recusa presença e XP depois que o vínculo ou a participação termina', async () => {
    const criado = await encontros.criar(padrinho, dadosDoEncontro());
    await responder(apadrinhado, criado.id, 'aceito');
    const vinculo = `UPDATE feed.matching_vinculos SET ativo = $1
      WHERE apadrinhado_participacao_id = (
        SELECT p.id FROM feed.participacoes p JOIN feed.usuarios u ON lower(u.email) = lower(p.usuario_id)
        WHERE u.id = $2)`;
    const termino = `UPDATE feed.participacoes p SET termino_em = $1
      FROM feed.usuarios u WHERE lower(u.email) = lower(p.usuario_id) AND u.id = $2`;
    const etapa = `UPDATE feed.programas SET etapa_atual = $1 WHERE codigo = $2`;
    const antes = await creditosDoCiclo(apadrinhado);
    try {
      await ds.query(etapa, ['encerramento', CICLO]);
      for (const usuario of [padrinho, apadrinhado]) {
        await expect(
          confirmar(usuario, criado.id, noLocal()),
        ).rejects.toMatchObject({ response: { motivo: 'nao-vinculado' } });
      }
      await ds.query(etapa, ['andamento', CICLO]);

      await ds.query(
        `UPDATE feed.encontros SET programa = '2025/2' WHERE id = $1`,
        [criado.id],
      );
      await expect(
        confirmar(padrinho, criado.id, noLocal()),
      ).rejects.toMatchObject({ response: { motivo: 'nao-vinculado' } });
      await ds.query(`UPDATE feed.encontros SET programa = $2 WHERE id = $1`, [
        criado.id,
        CICLO,
      ]);

      await ds.query(termino, [new Date(), padrinho]);
      await expect(
        confirmar(padrinho, criado.id, noLocal()),
      ).rejects.toMatchObject({ response: { motivo: 'nao-vinculado' } });
      await ds.query(termino, [null, padrinho]);

      await confirmar(padrinho, criado.id, noLocal());
      await ds.query(vinculo, [false, apadrinhado]);
      await expect(
        confirmar(apadrinhado, criado.id, noLocal()),
      ).rejects.toMatchObject({
        status: 403,
        response: { motivo: 'nao-vinculado' },
      });
      const [{ total }] = (await ds.query(
        `SELECT count(*)::int AS total FROM feed.encontro_presencas WHERE encontro_id = $1`,
        [criado.id],
      )) as Array<{ total: number }>;
      expect(total).toBe(1);
      expect(await creditosDoCiclo(apadrinhado)).toBe(antes);
    } finally {
      await ds.query(etapa, ['andamento', CICLO]);
      await ds.query(termino, [null, padrinho]);
      await ds.query(vinculo, [true, apadrinhado]);
    }
  });

  it('respeita o contrato HTTP e reenvia a presença gravada após a janela', async () => {
    const modulo = await Test.createTestingModule({
      imports: [SessoesTesteModule, JwtModule.register({ secret: 'segredo-teste-encontros' })],
      controllers: [EncontrosController],
      providers: [
        { provide: DataSource, useValue: ds },
        { provide: EncontrosService, useValue: encontros },
        { provide: EncontrosPresencaService, useValue: presencas },
        permissoesPeloToken(),
      ],
    }).compile();
    const app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }),
    );
    try {
      await app.init();
      const token = modulo.get(JwtService).sign({
        sub: String(padrinho),
        email: 'thiago@pucminas.edu.br',
        perfil: 'padrinho',
      });
      const http = request(app.getHttpServer());
      const autenticado = { Authorization: `Bearer ${token}` };
      const base = '/me/encontros';
      const candidatos = await http
        .get(`${base}/apadrinhados`)
        .set(autenticado)
        .expect(200);
      expect(candidatos.body).toEqual(
        expect.arrayContaining([{ id: apadrinhado, nome: 'Camila' }]),
      );
      await http
        .post(base)
        .set(autenticado)
        .send({ ...dadosDoEncontro(), pucstopId: 'inválido' })
        .expect(400);
      const proibido = await http
        .post(base)
        .set(autenticado)
        .send({
          ...dadosDoEncontro(),
          apadrinhadoIds: [outroAluno],
        })
        .expect(403);
      expect(proibido.body.motivo).toBe('nao-vinculado');
      const criado = await http
        .post(base)
        .set(autenticado)
        .send(dadosDoEncontro(5))
        .expect(201);
      const id = criado.body.id as string;
      expect(criado.body).toMatchObject({
        podeConfirmarPresenca: true,
        podeRemarcar: true,
        podeAlterar: true,
      });
      const rota = `${base}/${id}/presenca`;
      const semGps = await http
        .post(rota)
        .set(autenticado)
        .send({})
        .expect(422);
      expect(semGps.body.motivo).toBe('localizacao-obrigatoria');
      const semAgenda = await http
        .post(rota)
        .set(autenticado)
        .send(noLocal())
        .expect(422);
      expect(semAgenda.body.motivo).toBe('agenda-obrigatoria');
      const alunoForaDoCiclo = (sub: number, email: string) =>
        `Bearer ${modulo.get(JwtService).sign({ sub: String(sub), email, perfil: 'nenhuma' })}`;
      const foraDoCiclo = {
        Authorization: alunoForaDoCiclo(padrinho, 'thiago@pucminas.edu.br'),
      };
      const visitante = {
        Authorization: alunoForaDoCiclo(outroAluno, 'bruno@pucminas.edu.br'),
      };
      const convidado = {
        Authorization: alunoForaDoCiclo(apadrinhado, 'camila@pucminas.edu.br'),
      };
      const rotaChegada = `${base}/${id}/chegada`;
      const chegada = (auth: { Authorization: string }, posicao = noLocal()) =>
        http
          .post(rotaChegada)
          .set(auth)
          .send({ ...posicao, agenda: criado.body.agenda });
      await http.post(rotaChegada).send(noLocal()).expect(401);
      await chegada(visitante).expect(404);
      const pendente = await chegada(convidado).expect(409);
      expect(pendente.body.motivo).toBe('convite-nao-aceito');
      await http.post(rota).set(visitante).send(noLocal()).expect(404);
      const tela = await http
        .get(`${base}/${id}/codigo`)
        .set(autenticado)
        .expect(200);
      expect(tela.body).toMatchObject({
        codigo: expect.stringMatching(/^\d{6}$/),
        periodoSegundos: 60,
      });
      expect(Object.keys(tela.body).sort()).toEqual([
        'codigo',
        'periodoSegundos',
        'validoAte',
      ]);
      await http.get(`${base}/${id}/codigo`).set(visitante).expect(404);
      for (const inicio of ['2026-W49-4T18:00:00Z', '2026-337T18:00:00Z']) {
        await http
          .post(base)
          .set(autenticado)
          .send({ ...dadosDoEncontro(240), inicio })
          .expect(400);
        await http
          .patch(`${base}/${id}`)
          .set(autenticado)
          .send({ inicio })
          .expect(400);
      }
      await http
        .post(`${base}/${id}/responder`)
        .set(
          'Authorization',
          alunoForaDoCiclo(apadrinhado, 'camila@pucminas.edu.br'),
        )
        .send({ resposta: 'aceito' })
        .expect(400);
      await http
        .post(`${base}/${id}/responder`)
        .set(
          'Authorization',
          alunoForaDoCiclo(apadrinhado, 'camila@pucminas.edu.br'),
        )
        .send({ resposta: 'aceito', agenda: criado.body.agenda })
        .expect(200);
      const imprecisa = await chegada(convidado, {
        ...noLocal(),
        accuracy: 500,
      }).expect(422);
      expect(imprecisa.body.motivo).toBe('precisao-insuficiente');
      const longe = await chegada(convidado, {
        ...noLocal(),
        latitude: 0,
        longitude: 0,
      }).expect(422);
      expect(longe.body.motivo).toBe('fora-do-local');
      const chegou = await chegada(convidado).expect(200);
      expect(chegou.body).toEqual({ distanciaMetros: 0, raioMetros: 60 });
      expect(
        await ds.query(
          `SELECT 1 FROM feed.encontro_presencas WHERE encontro_id = $1`,
          [id],
        ),
      ).toEqual([]);
      const semCodigo = await http
        .post(rota)
        .set(convidado)
        .send({ ...noLocal(), agenda: criado.body.agenda })
        .expect(422);
      expect(semCodigo.body.motivo).toBe('codigo-obrigatorio');
      const primeira = await http
        .post(rota)
        .set(foraDoCiclo)
        .send({ ...noLocal(), agenda: criado.body.agenda })
        .expect(200);
      await ds.query(
        `UPDATE feed.encontros SET inicio=now()-interval '4 hours', fim=now()-interval '3 hours' WHERE id=$1`,
        [id],
      );
      const repetida = await http
        .post(rota)
        .set(foraDoCiclo)
        .send({})
        .expect(200);
      expect(repetida.body.confirmadoEm).toEqual(primeira.body.confirmadoEm);
      const encerrado = await http
        .get(`${base}/${id}`)
        .set(foraDoCiclo)
        .expect(200);
      expect(encerrado.body).toMatchObject({
        podeAlterar: false,
        podeRemarcar: false,
      });
      const semEdicao = await http
        .patch(`${base}/${id}`)
        .set(foraDoCiclo)
        .send({ descricao: 'Levar caderno' })
        .expect(409);
      expect(semEdicao.body.motivo).toBe('encontro-encerrado');
      const semCancelar = await http
        .post(`${base}/${id}/cancelar`)
        .set(foraDoCiclo)
        .expect(409);
      expect(semCancelar.body.motivo).toBe('encontro-encerrado');
      const comoConvidado = {
        Authorization: alunoForaDoCiclo(apadrinhado, 'camila@pucminas.edu.br'),
      };
      const doConvidado = await http
        .get(`${base}/${id}`)
        .set(comoConvidado)
        .expect(200);
      expect(doConvidado.body.podeResponder).toBe(false);
      const respostaTardia = await http
        .post(`${base}/${id}/responder`)
        .set(comoConvidado)
        .send({ resposta: 'recusado', agenda: doConvidado.body.agenda })
        .expect(409);
      expect(respostaTardia.body.motivo).toBe('encontro-encerrado');
      expect(
        (await encontros.detalhe(apadrinhado, id)).meuConvite?.resposta,
      ).toBe('aceito');
      await ds.query(
        `UPDATE feed.encontros SET status = 'cancelado', cancelado_em = now() WHERE id = $1`,
        [id],
      );
    } finally {
      await app.close();
    }
  });

  it.each([
    { combinavelCom: [], xp: 70, xpEncontro: 0 },
    { combinavelCom: ['MISSAO_ENCONTRO'], xp: 120, xpEncontro: 50 },
  ])(
    'conclui a missão no check-in e credita $xp XP conforme a combinação',
    async ({ combinavelCom, xp, xpEncontro }) => {
      const [{ id: regraId }] = (await ds.query(
        `SELECT id FROM gamificacao.regras_xp WHERE acao = $1`,
        [ACAO_XP_ENCONTRO],
      )) as Array<{ id: number }>;
      await regras.atualizar(
        regraId,
        { valorXp: 50, elegibilidade: 'todos', combinavelCom },
        COORDENADORA,
      );
      const adminMissoes = new MissoesAdminService(ds);
      const missao = await adminMissoes.criar(
        {
          titulo: 'Realizar encontro',
          descricao: 'Confirme presença.',
          tipo: 'UNICA',
          xp: 70,
          requisito: 'ENCONTRO',
          ativar: true,
        },
        null,
      );

      const aluno = combinavelCom.length === 0 ? terceiro : apadrinhado;
      const evento = await encontros.criar(padrinho, {
        ...dadosDoEncontro(),
        apadrinhadoIds: [aluno],
      });
      await responder(aluno, evento.id, 'aceito');
      await confirmar(padrinho, evento.id, noLocal());
      const primeira = await ds.query(
        `SELECT 1 FROM gamificacao.missoes_conclusoes WHERE missao_id = $1`,
        [missao.id],
      );
      expect(primeira).toEqual([]);
      const resposta = await confirmar(aluno, evento.id, noLocal());
      expect(resposta).toMatchObject({
        encontroRealizado: true,
        xpGanho: xpEncontro + 70,
        xpMissao: 70,
      });
      const conclusoes = await ds.query(
        `SELECT usuario_id, xp_creditado, evidencia->>'encontroId' AS encontro_id
       FROM gamificacao.missoes_conclusoes WHERE missao_id = $1 ORDER BY usuario_id`,
        [missao.id],
      );
      expect(conclusoes).toEqual(
        [padrinho, aluno].map((id) => ({
          usuario_id: id,
          xp_creditado: 70,
          encontro_id: evento.id,
        })),
      );
      const valores = await ds.query(
        `SELECT usuario_id, sum(xp_quantidade)::int AS xp FROM gamificacao.xp_movimentacoes
       WHERE referencia_id = $1 OR referencia_id LIKE $2 GROUP BY usuario_id ORDER BY usuario_id`,
        [missao.id, `${evento.id}%`],
      );
      expect(valores).toEqual(
        [padrinho, aluno].map((id) => ({ usuario_id: id, xp })),
      );
      const avisos = await ds.query(
        `SELECT DISTINCT usuario_id FROM feed.notificacoes WHERE tipo = 'NIVEL_SUBIU' ORDER BY usuario_id`,
      );
      expect(avisos).toEqual(
        expect.arrayContaining([
          { usuario_id: padrinho },
          { usuario_id: aluno },
        ]),
      );
      await adminMissoes.definirAtiva(missao.id, false);
    },
  );

  it('compara XP efetivo quando o teto semanal corta a recompensa da missão', async () => {
    const qr = ds.createQueryRunner();
    await qr.startTransaction();
    try {
      for (const usuarioId of [padrinho, apadrinhado]) {
        await travarCarteira(qr, usuarioId);
        await creditarGanho(qr, {
          usuarioId,
          fonte: 'MISSAO',
          recorrenteSemanal: true,
          xp: 55,
          ciclo: CICLO,
          referenciaTipo: 'MISSAO_SEMANAL',
          referenciaId: 'teste-teto-semanal',
          descricao: 'Recompensa semanal anterior',
          semana: semanaDe(new Date()),
          chaveIdempotencia: chaveConclusao(
            'teste-teto-semanal',
            usuarioId,
            semanaDe(new Date()),
          ),
        });
      }
      await qr.commitTransaction();
    } finally {
      if (qr.isTransactionActive) await qr.rollbackTransaction();
      await qr.release();
    }

    const [{ id: regraId }] = (await ds.query(
      `SELECT id FROM gamificacao.regras_xp WHERE acao = $1`,
      [ACAO_XP_ENCONTRO],
    )) as Array<{ id: number }>;
    await regras.atualizar(
      regraId,
      { valorXp: 40, elegibilidade: 'todos', combinavelCom: [] },
      COORDENADORA,
    );
    const adminMissoes = new MissoesAdminService(ds);
    const semanal = await adminMissoes.criar(
      {
        titulo: 'Encontro da semana',
        descricao: 'Confirme presença.',
        tipo: 'SEMANAL',
        xp: 60,
        requisito: 'ENCONTRO',
        ativar: true,
      },
      null,
    );
    const evento = await encontros.criar(padrinho, dadosDoEncontro());
    await responder(apadrinhado, evento.id, 'aceito');
    await confirmar(padrinho, evento.id, noLocal());
    const resposta = await confirmar(apadrinhado, evento.id, noLocal());
    expect(resposta).toMatchObject({
      xpGanho: 40,
      xpConfigurado: 40,
      limiteAtingido: false,
    });
    const concluidas = await ds.query(
      `SELECT usuario_id, xp_creditado, semana IS NOT NULL AS semanal
       FROM gamificacao.missoes_conclusoes WHERE missao_id = $1 ORDER BY usuario_id`,
      [semanal.id],
    );
    expect(concluidas).toEqual(
      [padrinho, apadrinhado].map((usuario_id) => ({
        usuario_id,
        xp_creditado: 0,
        semanal: true,
      })),
    );
    await adminMissoes.definirAtiva(semanal.id, false);
  });

  it('aplica elegibilidade e limite da regra de missão no check-in, pagando o XP publicado', async () => {
    const [{ id: regraEncontro }] = (await ds.query(
      `SELECT id FROM gamificacao.regras_xp WHERE acao = $1`,
      [ACAO_XP_ENCONTRO],
    )) as Array<{ id: number }>;
    await regras.definirAtivo(regraEncontro, false);
    // O limite é da ação no ciclo: conta as missões de encontro que o padrinho
    // já recebeu em testes anteriores, e esta regra libera só mais uma.
    const [{ pagas }] = (await ds.query(
      `SELECT count(*)::int AS pagas FROM gamificacao.missoes_conclusoes c
        JOIN gamificacao.missoes m ON m.id = c.missao_id
        WHERE c.usuario_id = $1 AND c.ciclo = $2 AND m.requisito = 'ENCONTRO' AND c.xp_creditado > 0`,
      [padrinho, CICLO],
    )) as Array<{ pagas: number }>;
    const regra = await regras.criar(
      {
        acao: 'MISSAO_ENCONTRO',
        elegibilidade: 'padrinho',
        limiteRepeticoes: pagas + 1,
      },
      COORDENADORA,
    );
    await regras.definirAtivo(regra.id, true);
    const adminMissoes = new MissoesAdminService(ds);
    const missoes = new MissoesService(ds, new NotificacoesService(ds), regras);

    for (const [etapa, xp] of [
      [1, 60],
      [2, 0],
    ] as const) {
      const missao = await adminMissoes.criar(
        {
          titulo: `Missão de encontro ${etapa}`,
          descricao: 'Confirme presença.',
          tipo: 'UNICA',
          xp: 60,
          requisito: 'ENCONTRO',
          ativar: true,
        },
        null,
      );
      const padrinhoAcesso = {
        podePublicar: true,
        temPar: true,
        papel: 'padrinho',
      } as const;
      const alunoAcesso = {
        podePublicar: false,
        temPar: true,
        papel: 'apadrinhado',
      } as const;
      const [listaPadrinho, listaAluno] = await Promise.all([
        missoes.listar(padrinho, new Date(), padrinhoAcesso),
        missoes.listar(apadrinhado, new Date(), alunoAcesso),
      ]);
      expect(
        listaPadrinho.missoes.find((m) => m.id === missao.id),
      ).toMatchObject({
        xp: 60,
        xpPrevisto: xp,
        pronta: false,
      });
      expect(listaAluno.missoes.find((m) => m.id === missao.id)).toMatchObject({
        xp: 60,
        xpPrevisto: 0,
        pronta: false,
      });
      await expect(
        missoes.concluir(padrinho, missao.id, new Date(), {}, padrinhoAcesso),
      ).rejects.toMatchObject({ response: { motivo: 'presenca-necessaria' } });
      const evento = await encontros.criar(padrinho, dadosDoEncontro());
      await responder(apadrinhado, evento.id, 'aceito');
      await confirmar(padrinho, evento.id, noLocal());
      await confirmar(apadrinhado, evento.id, noLocal());
      const concluidas = await ds.query(
        `SELECT usuario_id, xp_configurado, xp_creditado, evidencia->'regraXpId' AS regra,
          evidencia->'regraXpVersao' AS versao FROM gamificacao.missoes_conclusoes
         WHERE missao_id = $1 ORDER BY usuario_id`,
        [missao.id],
      );
      expect(concluidas).toEqual([
        {
          usuario_id: padrinho,
          xp_configurado: 60,
          xp_creditado: xp,
          regra: regra.id,
          versao: 1,
        },
        {
          usuario_id: apadrinhado,
          xp_configurado: 60,
          xp_creditado: 0,
          regra: regra.id,
          versao: 1,
        },
      ]);
      await adminMissoes.definirAtiva(missao.id, false);
      await moverParaOPassado(evento.id);
    }
  });
  it('regra MISSAO_ENCONTRO desativada volta a pagar o XP da própria missão', async () => {
    await ds.query(
      `UPDATE gamificacao.regras_xp SET ativo = false WHERE acao IN ($1, 'MISSAO_ENCONTRO')`,
      [ACAO_XP_ENCONTRO],
    );
    const desativada = await regras.criar(
      { acao: 'MISSAO_ENCONTRO', elegibilidade: 'padrinho' },
      COORDENADORA,
    );
    await regras.definirAtivo(desativada.id, false);
    const adminMissoes = new MissoesAdminService(ds);
    const missao = await adminMissoes.criar(
      {
        titulo: 'Encontro sem regra ativa',
        descricao: 'Confirme presença.',
        tipo: 'UNICA',
        xp: 60,
        requisito: 'ENCONTRO',
        ativar: true,
      },
      null,
    );
    const missoes = new MissoesService(ds, new NotificacoesService(ds), regras);
    const lista = await missoes.listar(apadrinhado, new Date(), {
      podePublicar: false,
      temPar: true,
      papel: 'apadrinhado',
    });
    expect(lista.missoes.find((m) => m.id === missao.id)).toMatchObject({
      xp: 60,
    });

    const evento = await encontros.criar(padrinho, dadosDoEncontro());
    await responder(apadrinhado, evento.id, 'aceito');
    await confirmar(padrinho, evento.id, noLocal());
    await confirmar(apadrinhado, evento.id, noLocal());
    const concluidas = (await ds.query(
      `SELECT usuario_id, xp_configurado, xp_creditado, evidencia->'regraXpId' AS regra
       FROM gamificacao.missoes_conclusoes WHERE missao_id = $1 ORDER BY usuario_id`,
      [missao.id],
    )) as Array<{
      usuario_id: number;
      xp_configurado: number;
      xp_creditado: number;
      regra: number | null;
    }>;
    expect(
      concluidas.map((c) => [c.usuario_id, c.xp_configurado, c.regra]),
    ).toEqual([
      [padrinho, 60, null],
      [apadrinhado, 60, null],
    ]);
    expect(concluidas.every((c) => c.xp_creditado > 0)).toBe(true);
    await adminMissoes.definirAtiva(missao.id, false);
  });

  it('credita todas as missões elegíveis que o mesmo encontro conclui', async () => {
    const adminMissoes = new MissoesAdminService(ds);
    const missoes = [];
    for (const xp of [70, 80]) {
      missoes.push(
        await adminMissoes.criar(
          {
            titulo: `Encontro confirmado de ${xp} XP`,
            descricao: 'Confirme sua presença no encontro.',
            tipo: 'UNICA',
            xp,
            requisito: 'ENCONTRO',
            ativar: true,
          },
          null,
        ),
      );
    }
    try {
      const encontro = await encontros.criar(padrinho, dadosDoEncontro(5));
      await responder(apadrinhado, encontro.id, 'aceito');
      await confirmar(padrinho, encontro.id);
      expect(await confirmar(apadrinhado, encontro.id)).toMatchObject({
        xpGanho: 150,
        xpMissao: 150,
      });
      expect(await confirmar(apadrinhado, encontro.id)).toMatchObject({
        xpGanho: 0,
      });
      const concluidas = await ds.query(
        `SELECT c.xp_configurado, c.xp_creditado, m.xp_quantidade
           FROM gamificacao.missoes_conclusoes c
           JOIN gamificacao.xp_movimentacoes m ON m.id = c.movimentacao_id
           WHERE c.usuario_id = $1 AND c.missao_id = ANY($2::uuid[]) ORDER BY c.xp_configurado`,
        [apadrinhado, missoes.map((missao) => missao.id)],
      );
      expect(concluidas).toEqual([
        { xp_configurado: 70, xp_creditado: 70, xp_quantidade: 70 },
        { xp_configurado: 80, xp_creditado: 80, xp_quantidade: 80 },
      ]);
    } finally {
      for (const missao of missoes)
        await adminMissoes.definirAtiva(missao.id, false);
    }
  });

  it('preserva o check-in do ciclo do encontro quando a janela cruza a virada do semestre', async () => {
    const [ano, semestre] = CICLO.split('/').map(Number);
    const ultimoDia = `${ano}-${semestre === 1 ? '06-30' : '12-31'}`;
    const proximoDia = semestre === 1 ? `${ano}-07-01` : `${ano + 1}-01-01`;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(`${ultimoDia}T23:00:00-03:00`));
      const encontro = await encontros.criar(padrinho, {
        ...dadosDoEncontro(),
        inicio: `${ultimoDia}T23:20:00-03:00`,
        fim: `${ultimoDia}T23:50:00-03:00`,
      });
      await responder(apadrinhado, encontro.id, 'aceito');
      vi.setSystemTime(new Date(`${proximoDia}T00:05:00-03:00`));
      const { codigo } = await presencas.codigoParaApadrinhados(
        padrinho,
        encontro.id,
      );
      await confirmar(padrinho, encontro.id);
      expect(
        await confirmar(apadrinhado, encontro.id, { ...noLocal(), codigo }),
      ).toMatchObject({ encontroRealizado: true });
    } finally {
      vi.useRealTimers();
    }
  });
});
