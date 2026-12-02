import { cenarioMatching } from '../../test/helpers/matching-cenario.js';
import { ParticipacaoEntity } from './entities/participacao.entity.js';
import { repositorioEmMemoria } from '../../test/helpers/repositorio-memoria.js';
import { conferirTudo } from '../../test/helpers/conferencia-academica.js';
import type { ProgramaEntity } from '../programas/entities/programa.entity.js';
import { ParticipacoesService } from './participacoes.service.js';

/** Ciclos cadastrados usados nestes testes (participação exige ciclo existente). */
const ciclos = () =>
  repositorioEmMemoria(
    [
      ...new Set([
        '2025/2',
        '2026/1',
        '2026/2',
        ParticipacoesService.programaAtual(),
      ]),
    ].map(
      (codigo, i) =>
        ({ id: i + 1, codigo, etapaAtual: 'formacao' }) as ProgramaEntity,
    ),
  );

describe('ParticipacoesService', () => {
  let registros: ParticipacaoEntity[];
  let service: ParticipacoesService;

  beforeEach(() => {
    registros = [];
    const c = cenarioMatching({
      participantes: registros,
      programas: (ciclos() as any)._registros,
    });
    service = new ParticipacoesService(
      c.repos.ParticipacaoEntity,
      c.repos.ProgramaEntity,
      undefined,
      c.operacoes,
    );
  });

  it('lista vazio quando o usuário não tem participações', async () => {
    await expect(
      service.listarPorUsuario('camila@pucminas.edu.br'),
    ).resolves.toEqual([]);
  });

  it('registra candidatura uma única vez (idempotente)', async () => {
    const primeira = await service.registrarCandidaturaPadrinho({
      usuarioId: 'camila@pucminas.edu.br',
      programa: '2026/2',
    });
    await expect(
      service.registrarCandidaturaPadrinho({
        usuarioId: 'Camila@pucminas.edu.br',
        programa: '2026/2',
      }),
    ).rejects.toThrow(/Já existe/);

    expect(primeira.id).toBeDefined();
    expect(primeira.papel).toBe('candidato');
    expect(primeira.status).toBe('pendente');
    expect(registros).toHaveLength(1);
  });

  it('não cria padrinho ativo ao candidatar', async () => {
    const registro = await service.registrarCandidaturaPadrinho({
      usuarioId: '1',
      programa: '2026/2',
    });

    expect(registro.papel).toBe('candidato');
    expect(registro.status).not.toBe('em_andamento');
  });

  it.each([true, false])(
    'preserva a resposta booleana %s no cadastro',
    async (resposta) => {
      const registro = await service.registrarCandidaturaPadrinho({
        usuarioId: '1',
        programa: '2026/2',
        respostas: { extras: { 'pergunta-sim-nao': resposta } },
      });

      expect(registro.respostas?.extras).toEqual({
        'pergunta-sim-nao': resposta,
      });
    },
  );

  it('mantém a sanitização dos demais tipos de respostas extras', async () => {
    const registro = await service.registrarCandidaturaPadrinho({
      usuarioId: '1',
      programa: '2026/2',
      respostas: {
        extras: {
          texto: '  resposta  ',
          checklist: [' opção 1 ', 'opção 2'],
        },
      },
    });

    expect(registro.respostas?.extras).toEqual({
      texto: 'resposta',
      checklist: ['opção 1', 'opção 2'],
    });
  });

  it('confirma ingresso e preserva histórico de ciclos distintos', async () => {
    await service.cadastrarApadrinhado({
      usuarioId: '1',
      programa: '2026/1',
    });
    await service.registrarCandidaturaPadrinho({
      usuarioId: '1',
      programa: '2026/2',
    });
    const candidato = (await service.registroPrincipal('1', '2026/2'))!;
    await conferirTudo(service, candidato.id);
    await service.aprovarCandidatura(candidato.id);
    const apadrinhado = await service.cadastrarApadrinhado({
      usuarioId: 'calouro',
      programa: '2026/2',
      statusInicial: 'em_andamento',
    });
    for (const p of registros)
      p.respostas = { ...p.respostas, areas: ['Tecnologia'] };
    await service.vincular(
      apadrinhado.id,
      candidato.id,
      'coord@pucminas.edu.br',
    );

    // confirmação repetida não duplica
    await service.confirmarIngresso({
      usuarioId: '1',
      papel: 'padrinho',
      programa: '2026/2',
    });

    const lista = (await service.listarPorUsuario('1')).sort((a, b) =>
      b.programa.localeCompare(a.programa),
    );
    expect(lista).toHaveLength(2);
    expect(lista[0].programa).toBe('2026/2');
    expect(lista[0].papel).toBe('padrinho');
    expect(lista[0].status).toBe('em_andamento');
    expect(lista[1].programa).toBe('2026/1');
    expect(lista[1].papel).toBe('apadrinhado');
  });

  it('rejeita candidatura sem apagar histórico anterior', async () => {
    await service.cadastrarApadrinhado({
      usuarioId: '2',
      programa: '2025/2',
    });
    await service.registrarCandidaturaPadrinho({
      usuarioId: '2',
      programa: '2026/2',
    });
    await service.rejeitarCandidatura({
      justificativa: 'Requisitos não confirmados.',
      usuarioId: '2',
      programa: '2026/2',
    });

    const lista = await service.listarPorUsuario('2');
    expect(lista).toHaveLength(2);
    expect(lista.find((p) => p.programa === '2026/2')?.status).toBe(
      'nao_aprovado',
    );
    expect(lista.find((p) => p.programa === '2025/2')?.papel).toBe(
      'apadrinhado',
    );
  });

  it('registra justificativa e coordenador na auditoria da revogação', async () => {
    const justificativa = 'Revisão dos requisitos.';
    const coordenador = 'coordenador@example.com';
    const candidatura = await service.registrarCandidaturaPadrinho({
      usuarioId: 'candidato@example.com',
      programa: '2026/2',
    });
    await conferirTudo(service, candidatura.id);
    await service.aprovarCandidatura(candidatura.id, coordenador);

    const revogada = await service.revogarAprovacao(
      candidatura.id,
      justificativa,
      coordenador,
    );

    expect(revogada.status).toBe('nao_aprovado');
    expect(revogada.respostas?._servidor?.decisao).toMatchObject({
      resultado: 'nao_aprovado',
      justificativa,
      por: coordenador,
    });
    expect(
      new Date(revogada.respostas?._servidor?.decisao?.em ?? '').toString(),
    ).not.toBe('Invalid Date');
  });
});

describe('ParticipacoesService.programaAtual', () => {
  it.each([
    // 31/12 às 22h30 em Belo Horizonte: ainda 2026/2, mesmo já sendo 2027 em UTC.
    ['2027-01-01T01:30:00.000Z', '2026/2'],
    ['2027-01-01T03:00:00.000Z', '2027/1'],
    // 30/06 às 23h em Belo Horizonte: ainda 2026/1.
    ['2026-07-01T02:00:00.000Z', '2026/1'],
    ['2026-07-01T03:00:00.000Z', '2026/2'],
  ])('%s cai no semestre %s do campus', (instante, semestre) => {
    expect(ParticipacoesService.programaAtual(new Date(instante))).toBe(
      semestre,
    );
  });
});
