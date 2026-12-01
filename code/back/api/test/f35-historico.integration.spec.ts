/// <reference types="vite/client" />
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { DataSource, type MigrationInterface } from 'typeorm';
import { ProgramaEntity } from '../src/programas/entities/programa.entity.js';
import { ProgramasService } from '../src/programas/programas.service.js';
import { ParticipacaoEntity } from '../src/participacoes/entities/participacao.entity.js';
import { ParticipacoesService } from '../src/participacoes/participacoes.service.js';
import { MissoesAdminService } from '../src/gamificacao/missoes/missoes-admin.service.js';
import { RecompensasAdminService } from '../src/gamificacao/recompensas/recompensas-admin.service.js';
import { LojinhaService } from '../src/gamificacao/lojinha/lojinha.service.js';
import { registrarMovimentacao } from '../src/gamificacao/gamificacao.js';
import { XpService } from '../src/gamificacao/xp/xp.service.js';

const migrations = Object.values(import.meta.glob<Record<string, unknown>>(
  ['../src/migrations/*.ts', '!../src/migrations/*.spec.ts'], { eager: true },
)).flatMap((modulo) => Object.values(modulo).filter(
  (v): v is new () => MigrationInterface => typeof v === 'function' && /\d{13}$/.test(v.name),
));
const url = process.env.F35_TEST_DB_URL;

describe.skipIf(!url)('F35: PostgreSQL real, migração e concorrência', () => {
  let admin: pg.Client;
  let db: DataSource;
  let programas: ProgramasService;
  let participacoes: ParticipacoesService;
  let missoes: MissoesAdminService;
  let legadoId: string;
  let conclusaoLegada: string;
  let usuarioId: number;
  let outroId: number;
  const banco = `ajudaai_f35_test_${process.pid}_${Date.now()}`;
  let numero = 0;

  async function programa(codigo = `2080/${++numero}`) {
    const [p] = await db.query(`INSERT INTO feed.programas
      (codigo, titulo, etapa_atual, inscricoes_abertas, formulario_publicado, matching_pendente, vagas_apadrinhados, grupos_previstos)
      VALUES ($1, $1, 'andamento', false, false, false, 10, 2) RETURNING *`, [codigo]);
    return p as { codigo: string; id: number };
  }
  async function participante(codigo: string, status = 'pendente') {
    const [p] = await db.query(`INSERT INTO feed.participacoes
      (usuario_id, programa, papel, status, apadrinhados) VALUES ('f35@teste.local', $1, 'candidato', $2, 0) RETURNING id`, [codigo, status]);
    return Number(p.id);
  }

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: url });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${banco}"`);
    const conexao = new URL(url!); conexao.pathname = `/${banco}`;
    const opcoes = { type: 'postgres' as const, url: conexao.toString(), schema: 'feed', entities: [ProgramaEntity, ParticipacaoEntity], synchronize: false, installExtensions: false };
    // Atualização de uma instalação existente: primeiro aplica toda a cadeia anterior à F35.
    db = new DataSource({ ...opcoes, migrations: migrations.filter((m) => !m.name.startsWith('EncerramentoHistorico') && !m.name.startsWith('VersoesHistoricasMissoes')) });
    await db.initialize();
    await db.query('CREATE SCHEMA feed');
    await db.runMigrations();
    const p = await programa('2025/2');
    await participante(p.codigo, 'em_andamento');
    await db.query(`UPDATE feed.programas SET etapa_atual = 'encerramento' WHERE codigo = $1`, [p.codigo]);
    for (const email of ['f35@teste.local', 'outro@teste.local']) {
      const [u] = await db.query(`INSERT INTO feed.usuarios (nome, email, curso, periodo, tipo_participacao, status_cadastro)
        VALUES ('Aluno F35', $1, 'Engenharia', 2, 'padrinho', 'aprovado') RETURNING id`, [email]);
      if (email.startsWith('f35')) usuarioId = u.id; else outroId = u.id;
    }
    const [m] = await db.query(`INSERT INTO gamificacao.missoes
      (titulo, descricao, tipo, xp, ativa, ciclo, requisito, quantidade, codigo, publicada_em)
      VALUES ('Versão legada', 'Descrição original', 'UNICA', 10, true, '2025/2', 'CODIGO', 1, 'LEGADO', now()) RETURNING id`);
    legadoId = m.id;
    const [c] = await db.query(`INSERT INTO gamificacao.missoes_conclusoes
      (missao_id, usuario_id, ciclo, xp_configurado, xp_creditado) VALUES ($1, $2, '2025/2', 10, 0) RETURNING id`, [legadoId, usuarioId]);
    conclusaoLegada = c.id;
    await db.destroy();
    db = new DataSource({ ...opcoes, migrations });
    await db.initialize();
    await db.runMigrations();
    programas = new ProgramasService(db.getRepository(ProgramaEntity));
    participacoes = new ParticipacoesService(db.getRepository(ParticipacaoEntity), db.getRepository(ProgramaEntity));
    missoes = new MissoesAdminService(db);
  }, 120_000);

  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
    if (admin) { await admin.query(`DROP DATABASE IF EXISTS "${banco}" WITH (FORCE)`); await admin.end(); }
  }, 30_000);

  it('migra encerramentos antigos e identifica versões de conclusão reconstruídas', async () => {
    const p = await programas.buscarPorCodigo('2025/2');
    expect(p?.encerradoEm).toBeInstanceOf(Date);
    expect((await participacoes.listarPorUsuario('f35@teste.local'))[0]).toMatchObject({ status: 'concluido', terminoEm: p?.encerradoEm });
    const [v] = await db.query('SELECT * FROM gamificacao.missoes_conclusoes_versoes WHERE conclusao_id = $1', [conclusaoLegada]);
    expect(v).toMatchObject({ missao_id: legadoId, versao: 1, reconstituida: true });
    expect((await missoes.versoes(legadoId))[0]).toMatchObject({ origem: 'migracao', dados: { titulo: 'Versão legada' } });
  });

  it('mantém cada versão publicada e vincula conclusões à versão exata, sem expor códigos', async () => {
    const p = await programa('2081/1');
    const m = await missoes.criar({ ciclo: p.codigo, titulo: 'Título original', descricao: 'Descrição original', instrucoes: 'Instruções originais', tipo: 'UNICA', xp: 10, requisito: 'CODIGO', quantidade: 1, codigo: 'F35-CODIGO', ativar: true }, null);
    const [c] = await db.query(`INSERT INTO gamificacao.missoes_conclusoes (missao_id, usuario_id, ciclo, xp_configurado, xp_creditado) VALUES ($1, $2, $3, 10, 0) RETURNING id`, [m.id, usuarioId, p.codigo]);
    const editada = await missoes.atualizar(m.id, { titulo: 'Título atualizado', descricao: 'Descrição atualizada', instrucoes: 'Novas instruções', atualizadoEm: m.atualizadoEm });
    expect(editada.versao).toBe(2);
    const versoes = await missoes.versoes(m.id);
    expect(versoes).toHaveLength(2);
    expect(versoes[1].dados).toMatchObject({ titulo: 'Título original', descricao: 'Descrição original', instrucoes: 'Instruções originais', xp: 10 });
    expect(versoes[1].dados).not.toHaveProperty('codigo');
    const [v] = await db.query('SELECT * FROM gamificacao.missoes_conclusoes_versoes WHERE conclusao_id = $1', [c.id]);
    expect(v).toMatchObject({ versao: 1, reconstituida: false });
    await expect(db.query(`UPDATE gamificacao.missoes_versoes SET dados = '{}' WHERE missao_id = $1`, [m.id])).rejects.toThrow();
    await programas.atualizar(p.codigo, { etapaAtual: 'encerramento' });
    await expect(missoes.atualizar(m.id, { titulo: 'Proibido', atualizadoEm: editada.atualizadoEm })).rejects.toThrow(/Ciclo encerrado/);
    await expect(missoes.definirAtiva(m.id, false)).rejects.toThrow(/Ciclo encerrado/);
    expect(await missoes.versoes(m.id)).toHaveLength(2);
  });

  it('serializa encerramentos simultâneos e impede decisões depois do commit', async () => {
    const p = await programa('2082/1');
    const id = await participante(p.codigo);
    const fechamentos = await Promise.all([programas.atualizar(p.codigo, { etapaAtual: 'encerramento' }), programas.atualizar(p.codigo, { etapaAtual: 'encerramento' })]);
    expect(fechamentos[0].encerradoEm).toEqual(fechamentos[1].encerradoEm);
    await expect(participacoes.rejeitarCandidaturaPorId(id, 'Tardia')).rejects.toThrow(/Ciclo encerrado/);
    expect((await participacoes.buscarPorId(id)).status).toBe('pendente');
  });

  it('decisão aguardando trava do programa revalida o encerramento antes de gravar', async () => {
    const p = await programa('2083/1');
    const id = await participante(p.codigo);
    const qr = db.createQueryRunner(); await qr.connect(); await qr.startTransaction();
    try {
      await qr.query(`UPDATE feed.programas SET etapa_atual = 'encerramento', encerrado_em = clock_timestamp() WHERE codigo = $1`, [p.codigo]);
      // Inicia em outra conexão enquanto a primeira mantém a trava da linha.
      const resultado = participacoes.atualizarCandidatura(id, { status: 'em_analise' }).then(() => 'gravou', (e: Error) => e.message);
      await qr.commitTransaction();
      expect(await resultado).toMatch(/Ciclo encerrado/);
      expect((await participacoes.buscarPorId(id)).status).toBe('pendente');
    } finally { if (qr.isTransactionActive) await qr.rollbackTransaction(); await qr.release(); }
  });

  it('ex-participante consulta extrato e seu resgate nas condições originais', async () => {
    const p = await programa(ParticipacoesService.programaAtual());
    await db.query(`INSERT INTO feed.participacoes (usuario_id, programa, papel, status, apadrinhados) VALUES ('f35@teste.local', $1, 'padrinho', 'em_andamento', 0)`, [p.codigo]);
    await db.transaction((m) => registrarMovimentacao(m.queryRunner!, { usuarioId, quantidade: 100, tipo: 'AJUSTE_ADMIN', ciclo: p.codigo, referenciaTipo: null, referenciaId: null, descricao: 'Saldo de teste', chaveIdempotencia: randomUUID() }));
    const recompensas = new RecompensasAdminService(db);
    const r = await recompensas.criar({ nome: 'Recompensa original', descricao: 'Condições originais', custoXp: 10, condicoesRetirada: 'Retirar no campus', estoqueIlimitado: true, publico: 'todos', publicar: true }, { id: null, email: 'coord@teste.local' });
    const loja = new LojinhaService(db);
    const aluno = { id: usuarioId, email: 'f35@teste.local', perfil: 'padrinho' as const };
    const resgate = await loja.resgatar(aluno, r.id, randomUUID(), { versao: r.versao, custoXp: r.custoXp });
    await programas.atualizar(p.codigo, { etapaAtual: 'encerramento' });
    expect(await loja.historico(outroId)).toEqual([]);
    expect((await loja.historico(usuarioId))[0]).toMatchObject({ id: resgate.id, nome: 'Recompensa original', condicoesRetirada: 'Retirar no campus' });
    expect(await loja.comprovante(usuarioId, resgate.id)).toMatchObject({ id: resgate.id });
    await expect(loja.comprovante(outroId, resgate.id)).rejects.toThrow();
    await expect(loja.resgatar(aluno, r.id, randomUUID(), { versao: r.versao, custoXp: r.custoXp })).rejects.toThrow(/participantes ativos/);
    const xp = new XpService(db);
    expect((await xp.movimentacoes(usuarioId)).length).toBeGreaterThan(0);
  });
});
