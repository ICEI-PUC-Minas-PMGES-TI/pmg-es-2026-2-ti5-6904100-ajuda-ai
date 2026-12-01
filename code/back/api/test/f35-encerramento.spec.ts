import { describe, expect, it } from 'vitest';
import { ProgramasService } from '../src/programas/programas.service.js';
import { ProgramaEntity } from '../src/programas/entities/programa.entity.js';
import { ParticipacoesService } from '../src/participacoes/participacoes.service.js';
import { ParticipacoesController } from '../src/participacoes/participacoes.controller.js';
import { ParticipacaoEntity } from '../src/participacoes/entities/participacao.entity.js';
import { conectarRepositorios, repositorioEmMemoria } from './helpers/repositorio-memoria.js';

function cenario() {
  const ciclos = [{ id: 1, codigo: '2026/2', etapaAtual: 'andamento', inscricoesAbertas: false, matchingPendente: true }] as ProgramaEntity[];
  const decisao = { resultado: 'aprovado', justificativa: null, em: '2026-10-01T12:00:00Z', por: 'coord@teste' };
  const registros = [
    { id: 1, usuarioId: 'aluno@teste', programa: '2026/2', papel: 'padrinho', status: 'em_andamento', grupo: 'Grupo A', apadrinhados: 2, respostas: { _servidor: { decisao, formulario: { versao: 3, perguntas: [{ id: 'p1', enunciado: 'Original' }] } } } },
    { id: 2, usuarioId: 'pendente@teste', programa: '2026/2', papel: 'candidato', status: 'pendente' },
    { id: 3, usuarioId: 'negado@teste', programa: '2026/2', papel: 'candidato', status: 'nao_aprovado', terminoEm: new Date('2026-10-02') },
  ] as unknown as ParticipacaoEntity[];
  const repos = conectarRepositorios({ ProgramaEntity: repositorioEmMemoria(ciclos), ParticipacaoEntity: repositorioEmMemoria(registros) });
  return { ciclos, registros, repos, programas: new ProgramasService(repos.ProgramaEntity), participacoes: new ParticipacoesService(repos.ParticipacaoEntity, repos.ProgramaEntity) };
}

describe('F35: encerramento e trajetória', () => {
  it('finaliza participantes e preserva papéis, decisões, grupos, respostas e rejeições', async () => {
    const c = cenario();
    const respostas = structuredClone(c.registros[0].respostas);
    const programa = await c.programas.atualizar('2026/2', { etapaAtual: 'encerramento' });
    expect(programa).toMatchObject({ etapaAtual: 'encerramento', inscricoesAbertas: false, matchingPendente: false });
    expect(programa.encerradoEm).toBeInstanceOf(Date);
    expect(c.registros[0]).toMatchObject({ papel: 'padrinho', status: 'concluido', grupo: 'Grupo A', apadrinhados: 2, respostas, terminoEm: programa.encerradoEm });
    expect(c.registros[1]).toMatchObject({ papel: 'candidato', status: 'pendente', terminoEm: programa.encerradoEm });
    expect(c.registros[2]).toMatchObject({ status: 'nao_aprovado', terminoEm: new Date('2026-10-02') });
  });

  it('retorna histórico do próprio aluno com contexto de encerramento e sem sobrescrever outro ciclo', async () => {
    const c = cenario();
    await c.programas.atualizar('2026/2', { etapaAtual: 'encerramento' });
    c.ciclos.push({ id: 2, codigo: '2027/1', etapaAtual: 'inscricoes' } as ProgramaEntity);
    const nova = await c.participacoes.registrarCandidaturaPadrinho({ usuarioId: 'aluno@teste', programa: '2027/1', respostas: { nome: 'Nova candidatura' } });
    const controller = new ParticipacoesController(c.participacoes, c.programas, {} as any, {} as any);
    const historico = await controller.listar({ user: { email: 'aluno@teste' } } as any);
    expect(historico).toHaveLength(2);
    expect(historico.find((p) => p.programa === '2026/2')).toMatchObject({ papel: 'padrinho', status: 'concluido', programaEncerrado: true, grupo: 'Grupo A' });
    expect(historico.find((p) => p.id === nova.id)).toMatchObject({ papel: 'candidato', status: 'pendente', programaEncerrado: false });
    await expect(controller.listar({ user: { email: 'outra@teste' } } as any, undefined, 'aluno@teste')).rejects.toThrow(/própria/);
  });

  it('repetir o encerramento conserva a data original', async () => {
    const c = cenario();
    const primeiro = await c.programas.atualizar('2026/2', { etapaAtual: 'encerramento' });
    const data = primeiro.encerradoEm;
    expect((await c.programas.atualizar('2026/2', { etapaAtual: 'encerramento' })).encerradoEm).toEqual(data);
  });

  it.each([{ vagasApadrinhados: 1 }, { inscricoesAbertas: true }, { etapaAtual: 'analise' }, { encerramentoEm: '2026-12-30' }])('bloqueia alteração de programa encerrado: %j', async (corpo) => {
    const c = cenario();
    await c.programas.atualizar('2026/2', { etapaAtual: 'encerramento' });
    await expect(c.programas.atualizar('2026/2', corpo)).rejects.toThrow(/Ciclo encerrado/);
  });

  it('bloqueia análise, observações, conferência, aprovação, rejeição e inscrição após encerrar', async () => {
    const c = cenario();
    await c.programas.atualizar('2026/2', { etapaAtual: 'encerramento' });
    const antes = structuredClone(c.registros[1]);
    for (const operacao of [
      () => c.participacoes.atualizarCandidatura(2, { status: 'em_analise' }),
      () => c.participacoes.atualizarCandidatura(2, { observacoes: 'Mudança' }),
      () => c.participacoes.registrarVerificacao(2, { itens: [] }),
      () => c.participacoes.aprovarCandidatura(2),
      () => c.participacoes.rejeitarCandidaturaPorId(2, 'Motivo'),
      () => c.participacoes.registrarCandidaturaPadrinho({ usuarioId: 'nova@teste', programa: '2026/2' }),
    ]) await expect(operacao()).rejects.toThrow(/Ciclo encerrado/);
    expect(c.registros.find((r) => r.id === 2)).toEqual(antes);
  });

  it('rollback de falha ao finalizar participações mantém o programa aberto', async () => {
    const c = cenario();
    c.repos.ParticipacaoEntity.save = async () => { throw new Error('Falha de gravação'); };
    await expect(c.programas.atualizar('2026/2', { etapaAtual: 'encerramento' })).rejects.toThrow(/Falha de gravação/);
    expect((await c.programas.buscarPorCodigo('2026/2'))?.etapaAtual).toBe('andamento');
    expect((await c.participacoes.buscarPorId(1)).status).toBe('em_andamento');
  });
});
