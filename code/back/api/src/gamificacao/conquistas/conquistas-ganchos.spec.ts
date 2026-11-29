import type { DataSource } from 'typeorm';
import type { AuthenticatedRequest } from '../../auth/authenticated-request.js';
import type { NotificacoesService } from '../../notificacoes/notificacoes.service.js';
import type {
  PermissoesAluno,
  PermissoesAlunoService,
} from '../../participacoes/permissoes-aluno.service.js';
import { XpAdminController } from '../xp/xp-admin.controller.js';
import type { XpAdminService } from '../xp/xp-admin.service.js';
import { ConquistasService } from './conquistas.service.js';

/**
 * Ganchos das conquistas (F32) fora das rotas do aluno: o ajuste de XP da
 * coordenação é a única fonte de XP sem conferência própria. `GET /me/xp`
 * não confere mais (só leitura); quem libera conquista de nível subida por
 * ajuste é este gancho.
 */

const permissoesDeAluno = (
  p: Partial<PermissoesAluno> = {},
): PermissoesAluno => ({
  programa: '2026/2',
  coordenador: false,
  situacao: 'apadrinhado_ativo' as PermissoesAluno['situacao'],
  papel: 'apadrinhado',
  participante: true,
  vinculoAtivo: true,
  podeLerFeed: true,
  podeInteragir: true,
  podePublicar: false,
  podeColetarTotens: true,
  podeUsarLojinha: true,
  ...p,
});

function servico(opcoes: {
  email?: string | null;
  permissoes?: () => Promise<PermissoesAluno>;
}) {
  const dataSource = {
    options: { schema: 'feed' },
    query: vi.fn(async (sql: string) =>
      sql.includes('lower("email")')
        ? opcoes.email === null
          ? []
          : [{ email: opcoes.email ?? 'aluno@sga.pucminas.br' }]
        : [],
    ),
  } as unknown as DataSource;
  const doUsuario = vi.fn(
    opcoes.permissoes ?? (async () => permissoesDeAluno()),
  );
  const conquistas = new ConquistasService(
    dataSource,
    {} as NotificacoesService,
    { doUsuario } as unknown as PermissoesAlunoService,
  );
  const sincronizar = vi
    .spyOn(conquistas, 'sincronizar')
    .mockResolvedValue([{ id: 'c1', contexto: 'GERAL' }]);
  return { conquistas, doUsuario, sincronizar };
}

describe('ConquistasService.aposAjusteDeXp', () => {
  it('confere com a elegibilidade do aluno ajustado (pelo e-mail dele)', async () => {
    const { conquistas, doUsuario, sincronizar } = servico({});
    expect(await conquistas.aposAjusteDeXp(7)).toEqual([
      { id: 'c1', contexto: 'GERAL' },
    ]);
    expect(doUsuario).toHaveBeenCalledWith({
      sub: '7',
      email: 'aluno@sga.pucminas.br',
    });
    expect(sincronizar).toHaveBeenCalledWith(
      7,
      { participante: true, papel: 'apadrinhado', podePublicar: false },
      undefined,
    );
  });

  it('quem não participa do ciclo não desbloqueia', async () => {
    const { conquistas, sincronizar } = servico({
      permissoes: async () =>
        permissoesDeAluno({ podeColetarTotens: false, papel: null }),
    });
    expect(await conquistas.aposAjusteDeXp(7)).toEqual([]);
    expect(sincronizar).not.toHaveBeenCalled();
  });

  it('usuário sem e-mail (removido): nada a conferir', async () => {
    const { conquistas, doUsuario } = servico({ email: null });
    expect(await conquistas.aposAjusteDeXp(7)).toEqual([]);
    expect(doUsuario).not.toHaveBeenCalled();
  });

  it('falha na conferência só gera log: o ajuste já foi gravado', async () => {
    const { conquistas } = servico({
      permissoes: async () => {
        throw new Error('banco fora');
      },
    });
    await expect(conquistas.aposAjusteDeXp(7)).resolves.toEqual([]);
  });
});

describe('POST /coordenacao/xp/:usuarioId/ajustes confere conquistas', () => {
  function controller(quantidade: number) {
    const resultado = {
      ajuste: { quantidade },
      saldo: 100,
      xpAcumulado: 100,
    };
    const xp = {
      ajustar: vi.fn(async () => resultado),
    } as unknown as XpAdminService;
    const dataSource = {
      options: { schema: 'feed' },
      query: vi.fn(async () => [{ id: 1, email: 'coord@pucminas.br' }]),
    } as unknown as DataSource;
    const aposAjusteDeXp = vi.fn(async () => []);
    const c = new XpAdminController(xp, dataSource, {
      aposAjusteDeXp,
    } as unknown as ConquistasService);
    const requisicao = {
      user: { sub: '1', email: 'coord@pucminas.br', perfil: 'coordenador' },
    } as AuthenticatedRequest;
    return { c, requisicao, resultado, aposAjusteDeXp };
  }

  it('crédito: confere as conquistas do aluno depois do ajuste', async () => {
    const { c, requisicao, resultado, aposAjusteDeXp } = controller(60);
    await expect(
      c.ajustar(requisicao, 7, {
        quantidade: 60,
        motivo: 'Participação no evento',
        chave: 'k',
      } as never),
    ).resolves.toBe(resultado);
    expect(aposAjusteDeXp).toHaveBeenCalledWith(7);
  });

  it('débito nunca libera conquista: não confere', async () => {
    const { c, requisicao, aposAjusteDeXp } = controller(-20);
    await c.ajustar(requisicao, 7, {
      quantidade: -20,
      motivo: 'Correção de lançamento',
      chave: 'k',
    } as never);
    expect(aposAjusteDeXp).not.toHaveBeenCalled();
  });
});
