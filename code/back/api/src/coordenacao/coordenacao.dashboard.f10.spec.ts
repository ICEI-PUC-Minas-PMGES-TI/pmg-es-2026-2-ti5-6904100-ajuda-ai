import { describe, expect, it, vi } from 'vitest';
import type { ResgatesAdminService } from '../gamificacao/resgates/resgates-admin.service.js';
import type {
  ParticipacaoEntity,
  StatusParticipacaoRegistro,
} from '../participacoes/entities/participacao.entity.js';
import type { ParticipacoesService } from '../participacoes/participacoes.service.js';
import type { ProgramaEntity } from '../programas/entities/programa.entity.js';
import type { ProgramasService } from '../programas/programas.service.js';
import type { AzureBlobStorageService } from '../storage/azure-blob-storage.service.js';
import type { UsuariosService } from '../usuarios/usuarios.service.js';
import { CadastroService } from '../cadastro/cadastro.service.js';
import { CoordenacaoService } from './coordenacao.service.js';

/**
 * F10 (#32): painel da coordenação com contagens reais, pendências de
 * matching e da lojinha, etapa atual e estado vazio sem números fictícios.
 */

let proximoId = 1;
function registro(
  papel: ParticipacaoEntity['papel'],
  status: StatusParticipacaoRegistro,
  nome: string,
): ParticipacaoEntity {
  return {
    id: proximoId++,
    usuarioId: `${nome}@sga.pucminas.br`,
    programa: '2026/2',
    papel,
    status,
    grupo: null,
    apadrinhados: 0,
    criadoEm: new Date('2026-11-01T10:00:00Z'),
    respostas: { nome },
  } as unknown as ParticipacaoEntity;
}

function programa(etapaAtual: string): ProgramaEntity {
  return {
    id: 1,
    codigo: '2026/2',
    titulo: 'Programa 2026/2',
    etapaAtual,
    inscricoesAbertas: false,
    formularioPublicado: true,
    matchingPendente: false,
    vagasApadrinhados: 10,
    gruposPrevistos: 0,
    inscricoesInicio: null,
    inscricoesFim: null,
    analiseInicio: null,
    analiseFim: null,
    formacaoInicio: null,
    formacaoFim: null,
    andamentoInicio: null,
    andamentoFim: null,
    encerramentoEm: null,
    requisitosPadrinho: [],
  } as unknown as ProgramaEntity;
}

function montar(
  registros: ParticipacaoEntity[],
  opcoes: {
    etapa?: string;
    comVinculo?: ParticipacaoEntity[];
    resgates?: ResgatesAdminService;
    usuarios?: UsuariosService;
    storage?: AzureBlobStorageService;
  } = {},
) {
  const ciclo = programa(opcoes.etapa ?? 'formacao');
  const programas = {
    listar: vi.fn().mockResolvedValue([ciclo]),
    resolverConsulta: vi.fn().mockResolvedValue(ciclo),
  } as unknown as ProgramasService;
  const comVinculo = new Set(opcoes.comVinculo ?? []);
  const participacoes = {
    listarPorPrograma: vi.fn(async ({ papel }: { papel?: string }) =>
      papel ? registros.filter((r) => r.papel === papel) : registros,
    ),
    temVinculoValido: vi.fn(async (r: ParticipacaoEntity) => comVinculo.has(r)),
    idsComVinculoValido: vi.fn(
      async (rs: ParticipacaoEntity[]) =>
        new Set(rs.filter((r) => comVinculo.has(r)).map((r) => r.id)),
    ),
  } as unknown as ParticipacoesService;
  return new CoordenacaoService(
    programas,
    participacoes,
    {} as never,
    {} as never,
    {} as never,
    opcoes.usuarios ?? ({} as never),
    {} as never,
    {} as never,
    {} as never,
    opcoes.resgates ?? resgatesCom(0),
    opcoes.storage,
  );
}

function resgatesCom(total: number | Error) {
  return {
    contarAguardandoEntrega: vi.fn(async () => {
      if (total instanceof Error) throw total;
      return total;
    }),
  } as unknown as ResgatesAdminService;
}

describe('CoordenacaoService.obterDashboard (F10)', () => {
  const novo = registro('candidato', 'pendente', 'ana');
  const emAnalise = registro('candidato', 'em_analise', 'bruno');
  const rejeitado = registro('candidato', 'nao_aprovado', 'caio');
  const aprovadoSemPadrinho = registro('candidato', 'aprovado', 'duda');
  const padrinhoComVinculo = registro('padrinho', 'em_andamento', 'enzo');
  const padrinhoSemVinculo = registro('padrinho', 'em_andamento', 'fabi');
  const padrinhoConcluido = registro('padrinho', 'concluido', 'gabi');
  const apadrinhadoComVinculo = registro('apadrinhado', 'em_andamento', 'hugo');
  const apadrinhadoSemVinculo = registro('apadrinhado', 'em_andamento', 'iara');
  const apadrinhadoConcluido = registro('apadrinhado', 'concluido', 'joao');
  const apadrinhadoPendente = registro('apadrinhado', 'pendente', 'kaio');
  const todos = [
    novo,
    emAnalise,
    rejeitado,
    aprovadoSemPadrinho,
    padrinhoComVinculo,
    padrinhoSemVinculo,
    padrinhoConcluido,
    apadrinhadoComVinculo,
    apadrinhadoSemVinculo,
    apadrinhadoConcluido,
    apadrinhadoPendente,
  ];
  const comVinculo = [padrinhoComVinculo, apadrinhadoComVinculo];

  it('conta candidaturas, aprovados, não aprovados e sem vínculo a partir dos registros', async () => {
    const service = montar(todos, { comVinculo, resgates: resgatesCom(0) });
    const dados = (await service.obterDashboard('2026/2')) as any;

    expect(dados.semRegistros).toBe(false);
    expect(dados.indicadores.candidaturasPendentes.valor).toBe(2);
    expect(dados.indicadores.padrinhosAprovados.valor).toBe(4);
    expect(dados.indicadores.apadrinhadosAprovados.valor).toBe(3);
    expect(dados.indicadores.candidatosNaoAprovados.valor).toBe(1);
    expect(dados.indicadores.participantesSemVinculo).toMatchObject({
      valor: 3,
      apadrinhados: 1,
      padrinhos: 2,
    });
    expect(dados.indicadores.gruposFormados.valor).toBe(1);
    expect(dados.pendencias.alunosSemMatch).toBe(3);
  });

  it('informa a etapa atual do programa', async () => {
    const service = montar(todos, { comVinculo });
    const dados = (await service.obterDashboard('2026/2')) as any;
    expect(dados.etapaAtual).toEqual({
      id: 'formacao',
      titulo: expect.any(String),
    });
    expect(
      dados.etapas.filter((e: { estado: string }) => e.estado === 'atual'),
    ).toHaveLength(1);
  });

  it('resolve fotos recentes em lote e retorna os perfis já enriquecidos', async () => {
    const buscarAutoresPorEmails = vi.fn(async (emails: string[]) =>
      emails.map((email, indice) => ({
        id: indice + 1,
        email,
        nome: email,
      })),
    );
    const urlFotoPerfil = vi.fn(async (id: number) => `foto-${id}`);
    const service = montar(todos, {
      comVinculo,
      usuarios: { buscarAutoresPorEmails } as unknown as UsuariosService,
      storage: { urlFotoPerfil } as unknown as AzureBlobStorageService,
    });

    const dados = (await service.obterDashboard('2026/2')) as any;

    expect(buscarAutoresPorEmails).toHaveBeenCalledTimes(1);
    expect(urlFotoPerfil).toHaveBeenCalledTimes(
      dados.candidaturasRecentes.length,
    );
    expect(
      dados.candidaturasRecentes.every((c: { fotoUrl: string }) =>
        c.fotoUrl.startsWith('foto-'),
      ),
    ).toBe(true);
  });

  it('inclui resgates aguardando entrega e padrinhos sem vínculo nos pontos de atenção', async () => {
    const resgates = resgatesCom(5);
    const service = montar(todos, { comVinculo, resgates });
    const dados = (await service.obterDashboard('2026/2')) as any;

    expect(resgates.contarAguardandoEntrega).toHaveBeenCalledWith('2026/2');
    expect(dados.pendencias.resgatesAguardandoEntrega).toBe(5);
    const porId = Object.fromEntries(
      dados.pontosAtencao.map((p: { id: string }) => [p.id, p]),
    );
    expect(porId.resgates).toMatchObject({
      destino: 'resgates',
      query: { situacao: 'aguardando_entrega' },
      texto: '5 resgates aguardando entrega',
    });
    expect(porId.padrinhos_sem_vinculo).toMatchObject({
      destino: 'usuarios',
      query: { situacao: 'candidatura_aprovada_aguardando_matching' },
      texto: '2 padrinhos sem vínculo',
    });
    expect(porId.vinculo.texto).toBe('1 apadrinhado sem vínculo');
    expect(porId.revisao.texto).toBe('2 candidaturas aguardando análise');
    expect(porId.cadastros.texto).toBe('1 apadrinhado pendente');
  });

  it('não corta pontos de atenção: todas as pendências reais aparecem', async () => {
    const service = montar(todos, { comVinculo, resgates: resgatesCom(1) });
    const dados = (await service.obterDashboard('2026/2')) as any;
    expect(dados.pontosAtencao.map((p: { id: string }) => p.id).sort()).toEqual(
      [
        'cadastros',
        'padrinhos_sem_vinculo',
        'resgates',
        'revisao',
        'vinculo',
      ].sort(),
    );
  });

  it('se a contagem de resgates falhar, a pendência fica null e não vira ponto de atenção', async () => {
    const service = montar(todos, {
      comVinculo,
      resgates: resgatesCom(new Error('sem schema')),
    });
    const dados = (await service.obterDashboard('2026/2')) as any;
    expect(dados.pendencias.resgatesAguardandoEntrega).toBeNull();
    expect(
      dados.pontosAtencao.some((p: { id: string }) => p.id === 'resgates'),
    ).toBe(false);
  });

  it('falha da contagem de resgates avisa uma vez, não a cada carga do painel', async () => {
    const service = montar(todos, {
      comVinculo,
      resgates: resgatesCom(
        new Error('relation "resgate_desfechos" does not exist'),
      ),
    });
    const logger = (service as any).logger;
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const debug = vi.spyOn(logger, 'debug').mockImplementation(() => undefined);
    for (let i = 0; i < 3; i++) await service.obterDashboard('2026/2');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(debug).toHaveBeenCalledTimes(2);
  });

  it('consulta os vínculos em lote: uma chamada por carga, nenhuma por pessoa', async () => {
    const service = montar(todos, { comVinculo, resgates: resgatesCom(0) });
    const participacoes = (service as any).participacoesService;
    await service.obterDashboard('2026/2');
    expect(participacoes.idsComVinculoValido).toHaveBeenCalledTimes(1);
    // O painel já tem todas as participações do programa: reaproveita.
    expect(participacoes.idsComVinculoValido).toHaveBeenCalledWith(todos, {
      programaCompleto: true,
    });
    expect(participacoes.temVinculoValido).not.toHaveBeenCalled();
    await service.listarCandidaturas('2026/2', 'sem_vinculo', 'padrinho');
    await service.listarCandidaturas('2026/2', 'sem_vinculo');
    expect(participacoes.temVinculoValido).not.toHaveBeenCalled();
  });

  it('durante as inscrições não aponta padrinhos sem vínculo (matching ainda não começou)', async () => {
    const service = montar(todos, { comVinculo, etapa: 'inscricoes' });
    const dados = (await service.obterDashboard('2026/2')) as any;
    expect(
      dados.pontosAtencao.some(
        (p: { id: string }) => p.id === 'padrinhos_sem_vinculo',
      ),
    ).toBe(false);
  });

  it('programa sem registros: estado vazio, tudo zerado e nenhum ponto de atenção', async () => {
    const service = montar([], {
      etapa: 'inscricoes',
      resgates: resgatesCom(0),
    });
    const dados = (await service.obterDashboard('2026/2')) as any;

    expect(dados.vazio).toBe(false);
    expect(dados.semRegistros).toBe(true);
    expect(dados.indicadores.candidaturasPendentes.valor).toBe(0);
    expect(dados.indicadores.padrinhosAprovados.valor).toBe(0);
    expect(dados.indicadores.apadrinhadosAprovados.valor).toBe(0);
    expect(dados.indicadores.candidatosNaoAprovados.valor).toBe(0);
    expect(dados.indicadores.participantesSemVinculo.valor).toBe(0);
    expect(dados.candidaturasRecentes).toEqual([]);
    expect(dados.pontosAtencao).toEqual([]);
  });

  it('lista de padrinhos sem vínculo tem as mesmas pessoas da contagem do painel', async () => {
    const service = montar(todos, { comVinculo, resgates: resgatesCom(0) });
    const dados = (await service.obterDashboard('2026/2')) as any;
    const lista = await service.listarCandidaturas(
      '2026/2',
      'sem_vinculo',
      'padrinho',
    );

    expect(lista.map((c) => c.nome)).toEqual(['duda', 'fabi']);
    expect(lista.map((c) => c.papel)).toEqual(['candidato', 'padrinho']);
    expect(lista).toHaveLength(
      dados.indicadores.participantesSemVinculo.padrinhos,
    );
  });

  it('"sem_vinculo" sem papel continua listando só apadrinhados (telas antigas e app)', async () => {
    const service = montar(todos, { comVinculo, resgates: resgatesCom(0) });
    const lista = await service.listarCandidaturas('2026/2', 'sem_vinculo');
    expect(lista.map((c) => c.nome)).toEqual(['iara']);
  });

  it('"sem vínculo" só inclui padrinhos aprovados: é subconjunto de "Padrinhos aprovados"', async () => {
    // Status que o fluxo não gera para `padrinho`, mas que não pode contar.
    const padrinhoPendente = registro('padrinho', 'pendente', 'lia');
    const padrinhoEmAnalise = registro('padrinho', 'em_analise', 'mel');
    const service = montar([...todos, padrinhoPendente, padrinhoEmAnalise], {
      comVinculo,
      resgates: resgatesCom(0),
    });
    const dados = (await service.obterDashboard('2026/2')) as any;
    const lista = await service.listarCandidaturas(
      '2026/2',
      'sem_vinculo',
      'padrinho',
    );

    expect(lista.map((c) => c.nome)).toEqual(['duda', 'fabi']);
    expect(dados.indicadores.participantesSemVinculo.padrinhos).toBe(2);
    expect(
      dados.indicadores.participantesSemVinculo.padrinhos,
    ).toBeLessThanOrEqual(dados.indicadores.padrinhosAprovados.valor);
  });

  it('"Apadrinhados aprovados" usa a mesma função da lista Apadrinhados › Aprovados', async () => {
    const apadrinhadoRejeitado = registro(
      'apadrinhado',
      'nao_aprovado',
      'nina',
    );
    const apadrinhadoEmAnalise = registro('apadrinhado', 'em_analise', 'otto');
    const service = montar(
      [...todos, apadrinhadoRejeitado, apadrinhadoEmAnalise],
      { comVinculo, resgates: resgatesCom(0) },
    );
    const dados = (await service.obterDashboard('2026/2')) as any;
    // hugo, iara (em andamento) e joao (concluído); fora: kaio, nina, otto.
    expect(dados.indicadores.apadrinhadosAprovados.valor).toBe(3);
    // Para qualquer status, o card conta exatamente quem a lista mostra.
    const status = [
      'pendente',
      'em_analise',
      'aprovado',
      'em_andamento',
      'concluido',
      'nao_aprovado',
    ] as const;
    for (const st of status) {
      const unico = registro('apadrinhado', st, `x-${st}`);
      const s = montar([unico], { resgates: resgatesCom(0) });
      const d = (await s.obterDashboard('2026/2')) as any;
      const naLista =
        CadastroService.statusDoCiclo(unico) === 'aprovado' ? 1 : 0;
      expect(d.indicadores.apadrinhadosAprovados.valor).toBe(naLista);
    }
  });
});
