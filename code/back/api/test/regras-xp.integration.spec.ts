import { SessoesTesteModule } from './helpers/sessoes-teste.module.js';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard.js';
import { RolesGuard } from '../src/auth/roles.guard.js';
import { LIMITES } from '../src/gamificacao/economia.js';
import { SCHEMA_GAMIFICACAO } from '../src/gamificacao/gamificacao.js';
import { RegrasXpController } from '../src/gamificacao/regras-xp/regras-xp.controller.js';
import { RegrasXpService } from '../src/gamificacao/regras-xp/regras-xp.service.js';
import { RegrasXp1796500000000 } from '../src/migrations/1796500000000-RegrasXp.js';
import { RegrasXpPorPrograma1797000000000 } from '../src/migrations/1797000000000-RegrasXpPorPrograma.js';
import { ValorOpcionalDasRegrasXp1797200000000 } from '../src/migrations/1797200000000-ValorOpcionalDasRegrasXp.js';

const URL_TESTE = process.env.MAPA_TEST_DB_URL;
const BANCO = `regras_xp_api_${process.pid}`;
const SEGREDO = 'segredo-jwt-integracao-regras-xp';
const ROTA = '/coordenacao/regras-xp';
const COORDENADORA = 'renata@pucminas.edu.br';
const OUTRA_COORDENADORA = 'beatriz@pucminas.edu.br';

async function admin(sql: string): Promise<void> {
  const cliente = new pg.Client({ connectionString: URL_TESTE });
  await cliente.connect();
  try {
    await cliente.query(sql);
  } finally {
    await cliente.end();
  }
}

describe.skipIf(!URL_TESTE)('Regras de XP com banco real', () => {
  let dados: DataSource;
  let app: INestApplication;
  let jwt: JwtService;
  let servico: RegrasXpService;
  let endereco: string;
  let bancoCriado = false;
  const http = () => request(endereco);
  const auth = (email = COORDENADORA, perfil = 'coordenador') =>
    `Bearer ${jwt.sign({ sub: email, email, perfil, escopo: 'acesso' })}`;

  beforeAll(async () => {
    await admin(`CREATE DATABASE ${BANCO}`);
    bancoCriado = true;
    const url = new URL(URL_TESTE!);
    url.pathname = `/${BANCO}`;
    dados = new DataSource({
      type: 'postgres',
      url: url.toString(),
      migrations: [
        RegrasXp1796500000000,
        RegrasXpPorPrograma1797000000000,
        ValorOpcionalDasRegrasXp1797200000000,
      ],
    });
    await dados.initialize();
    await dados.query(`CREATE SCHEMA "${SCHEMA_GAMIFICACAO}"`);
    await dados.query(
      `CREATE SCHEMA feed; CREATE TABLE feed.programas (codigo varchar(20) PRIMARY KEY);
       INSERT INTO feed.programas VALUES ('2026/1'), ('2026/2')`,
    );
    await dados.runMigrations({ transaction: 'all' });

    const modulo = await Test.createTestingModule({
      imports: [SessoesTesteModule, JwtModule.register({ secret: SEGREDO })],
      controllers: [RegrasXpController],
      providers: [
        RegrasXpService,
        JwtAuthGuard,
        RolesGuard,
        { provide: DataSource, useValue: dados },
      ],
    }).compile();
    jwt = modulo.get(JwtService);
    servico = modulo.get(RegrasXpService);
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }),
    );
    await app.listen(0, '127.0.0.1');
    endereco = await app.getUrl();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (dados?.isInitialized) await dados.destroy();
    if (bancoCriado) await admin(`DROP DATABASE ${BANCO} WITH (FORCE)`);
  });

  it('cria rascunho, ativa, edita e reutiliza a regra desativada com o histórico intacto', async () => {
    const entrada = {
      acao: 'ENCONTRO_REALIZADO',
      valorXp: 40,
      elegibilidade: 'todos',
      limiteRepeticoes: 2,
      combinavelCom: ['MISSAO_ENCONTRO'],
    };
    const criada = await http()
      .post(ROTA)
      .set('Authorization', auth())
      .send(entrada)
      .expect(201);
    const { id } = criada.body as { id: number };
    const rota = `${ROTA}/${id}`;
    const status = (ativo: boolean) =>
      http()
        .patch(`${rota}/status`)
        .set('Authorization', auth())
        .send({ ativo })
        .expect(200);

    expect(criada.body).toMatchObject({
      acao: entrada.acao,
      ativo: false,
      versaoAtual: 1,
      criadoPor: COORDENADORA,
      versao: { versao: 1, valorXp: 40, criadoPor: COORDENADORA },
    });
    await expect(servico.valorVigente(entrada.acao)).resolves.toBeNull();
    expect((await status(true)).body).toMatchObject({
      ativo: true,
      versaoAtual: 1,
    });
    await expect(servico.valorVigente(entrada.acao)).resolves.toEqual({
      regraId: id,
      versao: 1,
      valorXp: 40,
      elegibilidade: 'todos',
    });
    const duplicada = await http()
      .post(ROTA)
      .set('Authorization', auth())
      .send(entrada)
      .expect(409);
    expect(duplicada.body.motivo).toBe('acao-duplicada');

    const editada = await http()
      .patch(rota)
      .set('Authorization', auth(OUTRA_COORDENADORA))
      .send({ valorXp: 60, elegibilidade: 'padrinho', limiteRepeticoes: null })
      .expect(200);
    expect(editada.body.versao).toMatchObject({
      versao: 2,
      valorXp: 60,
      limiteRepeticoes: null,
      combinavelCom: entrada.combinavelCom,
      criadoPor: OUTRA_COORDENADORA,
    });
    const lista = await http()
      .get(ROTA)
      .set('Authorization', auth())
      .expect(200);
    expect(lista.body).toContainEqual(
      expect.objectContaining({
        id,
        acao: entrada.acao,
        ativo: true,
        versaoAtual: 2,
        versao: editada.body.versao,
      }),
    );
    await expect(servico.valorVigente(entrada.acao)).resolves.toEqual({
      regraId: id,
      versao: 2,
      valorXp: 60,
      elegibilidade: 'padrinho',
    });

    await status(false);
    await expect(servico.valorVigente(entrada.acao)).resolves.toBeNull();
    const reutilizada = await http()
      .post(ROTA)
      .set('Authorization', auth(OUTRA_COORDENADORA))
      .send({ acao: entrada.acao, valorXp: 20, elegibilidade: 'apadrinhado' })
      .expect(201);
    expect(reutilizada.body).toMatchObject({
      id,
      ativo: false,
      versaoAtual: 3,
      criadoPor: COORDENADORA,
      versao: {
        versao: 3,
        valorXp: 20,
        limiteRepeticoes: null,
        combinavelCom: [],
      },
    });
    const detalhe = await http()
      .get(rota)
      .set('Authorization', auth())
      .expect(200);
    expect(detalhe.body.versoes).toEqual([
      reutilizada.body.versao,
      editada.body.versao,
      criada.body.versao,
    ]);
  });

  it('regra do ciclo tem prioridade sobre a geral e desativar volta à geral', async () => {
    const acao = 'MISSAO_ENCONTRO';
    const criar = (corpo: Record<string, unknown>) =>
      http()
        .post(ROTA)
        .set('Authorization', auth())
        .send({ acao, elegibilidade: 'todos', ...corpo });
    const geral = (await criar({ limiteRepeticoes: 1 }).expect(201)).body;
    const doCiclo = (
      await criar({ limiteRepeticoes: 4, programa: '2026/2' }).expect(201)
    ).body;
    expect([geral.programa, doCiclo.programa]).toEqual([null, '2026/2']);
    for (const regra of [geral, doCiclo]) {
      await http()
        .patch(`${ROTA}/${regra.id}/status`)
        .set('Authorization', auth())
        .send({ ativo: true })
        .expect(200);
    }
    const vigente = async (programa: string) =>
      (await servico.configuracoesVigentes([acao], dados, programa)).map(
        (r) => [r.regraId, r.limiteRepeticoes],
      );
    expect(await vigente('2026/2')).toEqual([[doCiclo.id, 4]]);
    expect(await vigente('2026/1')).toEqual([[geral.id, 1]]);

    const repetida = await criar({
      limiteRepeticoes: 5,
      programa: '2026/2',
    }).expect(409);
    expect(repetida.body.motivo).toBe('acao-duplicada');
    await criar({ limiteRepeticoes: 5, programa: '2025/2' }).expect(404);
    const invalido = await criar({
      limiteRepeticoes: 5,
      programa: '2026-2',
    }).expect(400);
    expect(JSON.stringify(invalido.body.message)).toContain('AAAA/1');

    await http()
      .patch(`${ROTA}/${doCiclo.id}/status`)
      .set('Authorization', auth())
      .send({ ativo: false })
      .expect(200);
    expect(await vigente('2026/2')).toEqual([[geral.id, 1]]);

    const lista = (
      await http().get(ROTA).set('Authorization', auth()).expect(200)
    ).body as Array<{ id: number; acao: string; programa: string | null }>;
    expect(
      lista.filter((r) => r.acao === acao).map((r) => [r.id, r.programa]),
    ).toEqual([
      [geral.id, null],
      [doCiclo.id, '2026/2'],
    ]);
    const qr = dados.createQueryRunner();
    try {
      await expect(
        new RegrasXpPorPrograma1797000000000().down(qr),
      ).rejects.toThrow(
        'regras de XP de ciclos específicos seriam descartadas',
      );
    } finally {
      await qr.release();
    }
  });

  it('permite consultar e desativar uma ação antiga inválida, mas impede editar ou reativar', async () => {
    const acao = 'MISSAO_PUCSTOP';
    const [{ id }] = (await dados.query(
      `INSERT INTO gamificacao.regras_xp (acao, ativo) VALUES ($1, true) RETURNING id`,
      [acao],
    )) as Array<{ id: number }>;
    await dados.query(
      `INSERT INTO gamificacao.regras_xp_versoes (regra_id, versao, valor_xp, elegibilidade)
       VALUES ($1, 1, 45, 'todos')`,
      [id],
    );
    const rota = `${ROTA}/${id}`;
    await http()
      .patch(`${rota}/status`)
      .set('Authorization', auth())
      .send({ ativo: false })
      .expect(200);

    const editada = await http()
      .patch(rota)
      .set('Authorization', auth())
      .send({ valorXp: 50 })
      .expect(400);
    const reativada = await http()
      .patch(`${rota}/status`)
      .set('Authorization', auth())
      .send({ ativo: true })
      .expect(400);
    expect(editada.body.motivo).toBe('acao-nao-suportada');
    expect(reativada.body.motivo).toBe('acao-nao-suportada');

    const consultada = await http()
      .get(rota)
      .set('Authorization', auth())
      .expect(200);
    expect(consultada.body).toMatchObject({
      acao,
      ativo: false,
      versaoAtual: 1,
    });
    expect(consultada.body.versoes).toMatchObject([{ versao: 1, valorXp: 45 }]);
  });

  it('protege as rotas e retorna os erros padrão de validação e ausência', async () => {
    await http().get(ROTA).expect(401);
    await http()
      .get(ROTA)
      .set('Authorization', auth('ana@pucminas.edu.br', 'padrinho'))
      .expect(403);
    await http()
      .get(`${ROTA}/2147483647`)
      .set('Authorization', auth())
      .expect(404);
    await http()
      .patch(`${ROTA}/2147483647`)
      .set('Authorization', auth())
      .send({ valorXp: 10, elegibilidade: 'todos' })
      .expect(404);
    await http()
      .patch(`${ROTA}/2147483647/status`)
      .set('Authorization', auth())
      .send({ ativo: true })
      .expect(404);
    await http()
      .patch(`${ROTA}/1/status`)
      .set('Authorization', auth())
      .send({ ativo: 'true' })
      .expect(400);
    await http()
      .post(ROTA)
      .set('Authorization', auth())
      .send({ acao: 'VISITA_PUCSTOP', valorXp: 0, elegibilidade: 'todos' })
      .expect(400);
    const digitada = await http()
      .post(ROTA)
      .set('Authorization', auth())
      .send({ acao: 'MISSAO_PUCSTOP', valorXp: 10, elegibilidade: 'todos' })
      .expect(400);
    expect(JSON.stringify(digitada.body.message)).toContain('MISSAO_PUCSTOPS');
    await http()
      .post(ROTA)
      .set('Authorization', auth())
      .send({
        acao: 'VISITA_PUCSTOP',
        valorXp: 10,
        elegibilidade: 'todos',
        combinavelCom: ['MISSAO_PUCSTOP'],
      })
      .expect(400);
    await http()
      .post(ROTA)
      .set('Authorization', auth())
      .send({
        acao: 'MISSAO_PUCSTOPS',
        valorXp: LIMITES.porMissao + 1,
        elegibilidade: 'todos',
      })
      .expect(400);
    await http()
      .post(ROTA)
      .set('Authorization', auth())
      .send({
        acao: 'VISITA_PUCSTOP',
        valorXp: 10,
        elegibilidade: 'todos',
        limiteRepeticoes: 0,
      })
      .expect(400);
    await http().delete(`${ROTA}/1`).set('Authorization', auth()).expect(404);
  });

  it('aceita só os campos que cada ação usa', async () => {
    const criar = (corpo: Record<string, unknown>) =>
      http().post(ROTA).set('Authorization', auth()).send(corpo);
    const comValor = await criar({
      acao: 'MISSAO_PUCSTOPS',
      valorXp: 17,
      elegibilidade: 'todos',
      programa: '2026/1',
    }).expect(400);
    expect(JSON.stringify(comValor.body.message)).toContain(
      'a missão paga o XP com que foi publicada',
    );
    const visita = await criar({
      acao: 'VISITA_PUCSTOP',
      elegibilidade: 'padrinho',
      limiteRepeticoes: 2,
      programa: '2026/1',
    }).expect(400);
    expect(JSON.stringify(visita.body.message)).toContain(
      'só configura a combinação',
    );
    await criar({
      acao: 'ENCONTRO_REALIZADO',
      elegibilidade: 'todos',
      programa: '2026/1',
    }).expect(400);
    const combinacao = await criar({
      acao: 'VISITA_PUCSTOP',
      combinavelCom: ['MISSAO_ENCONTRO'],
      programa: '2026/1',
    }).expect(400);
    expect(JSON.stringify(combinacao.body.message)).toContain(
      'VISITA_PUCSTOP só combina com MISSAO_PUCSTOPS',
    );

    const soCombinacao = await criar({
      acao: 'VISITA_PUCSTOP',
      combinavelCom: ['MISSAO_PUCSTOPS'],
      programa: '2026/1',
    }).expect(201);
    expect(soCombinacao.body.versao).toMatchObject({
      valorXp: null,
      elegibilidade: 'todos',
      limiteRepeticoes: null,
      combinavelCom: ['MISSAO_PUCSTOPS'],
    });
    await http()
      .patch(`${ROTA}/${soCombinacao.body.id}`)
      .set('Authorization', auth())
      .send({ valorXp: 3, combinavelCom: [] })
      .expect(400);
    const editada = await http()
      .patch(`${ROTA}/${soCombinacao.body.id}`)
      .set('Authorization', auth())
      .send({ combinavelCom: [] })
      .expect(200);
    expect(editada.body.versao).toMatchObject({
      versao: 2,
      valorXp: null,
      combinavelCom: [],
    });

    // Versão gravada antes destas regras, com o que a visita não usa.
    await dados.query(
      `UPDATE "${SCHEMA_GAMIFICACAO}"."regras_xp_versoes"
          SET combinavel_com = '["MISSAO_ENCONTRO", "MISSAO_PUCSTOPS"]'::jsonb,
              elegibilidade = 'padrinho', limite_repeticoes = 3
        WHERE regra_id = $1 AND versao = 2`,
      [soCombinacao.body.id],
    );
    const parcial = await http()
      .patch(`${ROTA}/${soCombinacao.body.id}`)
      .set('Authorization', auth())
      .send({})
      .expect(200);
    expect(parcial.body.versao).toMatchObject({
      versao: 3,
      valorXp: null,
      elegibilidade: 'todos',
      limiteRepeticoes: null,
      combinavelCom: ['MISSAO_PUCSTOPS'],
    });

    const doEncontro = await criar({
      acao: 'ENCONTRO_REALIZADO',
      valorXp: 30,
      elegibilidade: 'padrinho',
      limiteRepeticoes: 2,
      combinavelCom: ['MISSAO_ENCONTRO'],
      programa: '2026/2',
    }).expect(201);
    const soLimite = await http()
      .patch(`${ROTA}/${doEncontro.body.id}`)
      .set('Authorization', auth())
      .send({ limiteRepeticoes: 5 })
      .expect(200);
    expect(soLimite.body.versao).toMatchObject({
      versao: 2,
      valorXp: 30,
      elegibilidade: 'padrinho',
      limiteRepeticoes: 5,
      combinavelCom: ['MISSAO_ENCONTRO'],
    });
  });

  it('serializa duas edições simultâneas da mesma regra', async () => {
    const criada = await http()
      .post(ROTA)
      .set('Authorization', auth())
      .send({
        acao: 'ENCONTRO_REALIZADO',
        valorXp: 10,
        elegibilidade: 'todos',
        programa: '2026/1',
      })
      .expect(201);
    const rota = `${ROTA}/${criada.body.id}`;
    const editadas = await Promise.all(
      [20, 30].map((valorXp) =>
        http()
          .patch(rota)
          .set('Authorization', auth())
          .send({ valorXp, elegibilidade: 'todos' })
          .expect(200),
      ),
    );
    expect(editadas.map((r) => r.body.versaoAtual).sort()).toEqual([2, 3]);
    const detalhe = await http()
      .get(rota)
      .set('Authorization', auth())
      .expect(200);
    expect(
      detalhe.body.versoes.map((v: { versao: number }) => v.versao),
    ).toEqual([3, 2, 1]);
    expect(
      detalhe.body.versoes.map((v: { valorXp: number }) => v.valorXp).sort(),
    ).toEqual([10, 20, 30]);
  });
});
