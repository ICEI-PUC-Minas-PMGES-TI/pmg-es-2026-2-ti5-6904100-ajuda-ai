import request from 'supertest';
import {
  bancoMatchingIsolado,
  semearCenarioMatching,
  servicosMatching,
} from './helpers/matching-postgres.js';
import { apiMatchingIsolada } from './helpers/matching-http.js';
import { MatchingVinculoEntity } from '../src/matching/entities/matching.entity.js';
import { MatchingGrupoEntity } from '../src/matching/entities/grupo.entity.js';
import { ChatEntity } from '../src/chat/entities/chat.entity.js';
import { ParticipacaoEntity } from '../src/participacoes/entities/participacao.entity.js';
import { ParticipacoesService } from '../src/participacoes/participacoes.service.js';
import { ProgramaEntity } from '../src/programas/entities/programa.entity.js';
import { ProgramasService } from '../src/programas/programas.service.js';
import { CadastroService } from '../src/cadastro/cadastro.service.js';
import type { UsuariosService } from '../src/usuarios/usuarios.service.js';
import type { AuthService } from '../src/auth/auth.service.js';

describe.skipIf(
  !process.env.MATCHING_TEST_DB_URL ||
    process.env.MATCHING_TEST_DB_ISOLATED !== 'true',
)('Lote e edição com PostgreSQL real', () => {
  let banco: Awaited<ReturnType<typeof bancoMatchingIsolado>>;
  let api: Awaited<ReturnType<typeof apiMatchingIsolada>> | undefined;
  afterEach(async () => {
    await api?.app.close();
    api = undefined;
    await banco?.limpar();
  }, 30000);
  it('duas instâncias não excedem capacidade nem duplicam vínculo, grupo ou chat ao repetir lote', async () => {
    banco = await bancoMatchingIsolado();
    const c = await semearCenarioMatching(banco.dados, 1, 1, 3);
    const execucao = await c.matching.executar(c.programa.codigo, 'coord');
    const ids = (
      await c.matching.listarSugestoes(c.programa.codigo, 'pendente')
    ).map((s) => s.id);
    expect(execucao.totalSugestoes).toBeGreaterThan(0);
    const outro = servicosMatching(banco.outra!);
    await Promise.all([
      c.matching.aprovarEmLote(c.programa.codigo, ids, 'coord1'),
      outro.matching.aprovarEmLote(c.programa.codigo, ids, 'coord2'),
    ]);
    const contagens = async () =>
      Promise.all([
        banco.dados.getRepository(MatchingVinculoEntity).count(),
        banco.dados.getRepository(MatchingGrupoEntity).count(),
        banco.dados.getRepository(ChatEntity).count(),
      ]);
    const antes = await contagens();
    expect(antes[0]).toBe(1);
    await outro.matching.aprovarEmLote(c.programa.codigo, ids, 'coord2');
    expect(await contagens()).toEqual(antes);
  }, 30000);
  it('rota exige coordenação, seleção e confirmação; devolve sucesso e recusa por item', async () => {
    banco = await bancoMatchingIsolado();
    const c = await semearCenarioMatching(banco.dados);
    await c.matching.executar(c.programa.codigo, 'coord');
    const ids = (
      await c.matching.listarSugestoes(c.programa.codigo, 'pendente')
    )
      .slice(0, 1)
      .map((s) => s.id);
    api = await apiMatchingIsolada(banco.dados);
    const http = request(api.app.getHttpServer());
    const rota = '/coordenacao/matching/sugestoes/aprovar-lote';
    const corpo = {
      programa: c.programa.codigo,
      ids: [...ids, 2147483647],
      confirmar: true,
    };
    await http.post(rota).send(corpo).expect(401);
    await http
      .post(rota)
      .set('Authorization', `Bearer ${api.token(c.a[0].usuarioId)}`)
      .send(corpo)
      .expect(403);
    const coord = `Bearer ${api.token('coord@teste.local', 'coordenador')}`;
    await http
      .post(rota)
      .set('Authorization', coord)
      .send({ ...corpo, confirmar: false })
      .expect(400);
    const r = await http
      .post(rota)
      .set('Authorization', coord)
      .send(corpo)
      .expect(201);
    expect(
      r.body.resultados.map((r: { situacao: string }) => r.situacao),
    ).toEqual(['aprovada', 'nao_aprovada']);
    expect(
      (
        await http
          .post(rota)
          .set('Authorization', coord)
          .send(corpo)
          .expect(201)
      ).body.resultados,
    ).toEqual(r.body.resultados);
  }, 30000);
  it('edições simultâneas preservam uma vencedora e uma revisão, sem sobrescrever', async () => {
    banco = await bancoMatchingIsolado();
    const c = await semearCenarioMatching(banco.dados);
    await banco.dados
      .getRepository(ProgramaEntity)
      .update(c.programa.id, {
        etapaAtual: 'inscricoes',
        inscricoesAbertas: true,
        inscricoesInicio: '2000-01-01',
        inscricoesFim: '2099-12-31',
      });
    const respostas = {
      nome: 'Ana',
      curso: 'SI',
      periodo: 3,
      motivacao: 'Apoiar os alunos.',
      areas: ['Tecnologia'],
      disponibilidade: ['Noite'],
      genero: 'Feminino',
      bolsistaProuni: false,
      deOutraCidade: false,
    };
    const email = 'ana@pucminas.edu.br';
    await banco.dados
      .getRepository(ParticipacaoEntity)
      .update(c.p[0].id, { usuarioId: email, status: 'pendente', respostas });
    function cadastro(dados: typeof banco.dados) {
      const programas = new ProgramasService(
        dados.getRepository(ProgramaEntity),
      );
      return new CadastroService(
        { transacao: (fn) => dados.transaction(fn) } as UsuariosService,
        new ParticipacoesService(
          dados.getRepository(ParticipacaoEntity),
          dados.getRepository(ProgramaEntity),
        ),
        {} as AuthService,
        programas,
      );
    }
    const a = cadastro(banco.dados),
      b = cadastro(banco.outra!);
    const resultados = await Promise.allSettled([
      a.editarCandidatura(email, c.programa.codigo, 1, {
        ...respostas,
        motivacao: 'Proposta A',
      }),
      b.editarCandidatura(email, c.programa.codigo, 1, {
        ...respostas,
        motivacao: 'Proposta B',
      }),
    ]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const salvo = await banco.dados
      .getRepository(ParticipacaoEntity)
      .findOneByOrFail({ id: c.p[0].id });
    expect(salvo.respostas?._servidor?.versaoRespostas).toBe(2);
    expect(salvo.respostas?._servidor?.edicoes).toHaveLength(1);
  }, 30000);
});
