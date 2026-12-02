import { describe, expect, it, vi } from 'vitest';
import type { ParticipacaoEntity } from '../participacoes/entities/participacao.entity.js';
import type { ParticipacoesService } from '../participacoes/participacoes.service.js';
import type { ProgramaEntity } from '../programas/entities/programa.entity.js';
import type { ProgramasService } from '../programas/programas.service.js';
import type { AzureBlobStorageService } from '../storage/azure-blob-storage.service.js';
import type { UsuarioEntity } from '../usuarios/entities/usuario.entity.js';
import type { UsuariosService } from '../usuarios/usuarios.service.js';
import { CoordenacaoService } from './coordenacao.service.js';

function registro(
  id: number,
  email: string,
  papel: ParticipacaoEntity['papel'],
  status: ParticipacaoEntity['status'],
  nome: string,
): ParticipacaoEntity {
  return {
    id,
    usuarioId: email,
    programa: '2026/2',
    papel,
    status,
    grupo: null,
    apadrinhados: 0,
    criadoEm: new Date('2026-11-27T12:00:00Z'),
    respostas: { nome, curso: 'SI', periodo: 2 },
  } as unknown as ParticipacaoEntity;
}

describe('CoordenacaoService — fotos de perfil', () => {
  it('resolve fotos em candidaturas, usuários e matching sem consultas individuais sequenciais', async () => {
    const registros = [
      registro(1, 'ana@example.test', 'candidato', 'aprovado', 'Ana'),
      registro(2, 'bia@example.test', 'candidato', 'pendente', 'Bia'),
      registro(3, 'caio@example.test', 'apadrinhado', 'em_andamento', 'Caio'),
    ];
    const programa = {
      id: 1,
      codigo: '2026/2',
      titulo: 'Ciclo 2026/2',
      etapaAtual: 'formacao',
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
    const users = registros.map((item, index) => ({
      id: index + 10,
      email: item.usuarioId,
      nome: item.usuarioId,
      statusCadastro: 'aprovado',
    })) as UsuarioEntity[];
    const buscarAutoresPorEmails = vi.fn(async (emails: string[]) =>
      users.filter((user) => emails.includes(user.email)),
    );
    const buscarPorEmail = vi.fn();
    const mapaPorEmail = vi.fn(
      async () => new Map(users.map((user) => [user.email, user])),
    );
    const programas = {
      resolverConsulta: vi.fn().mockResolvedValue(programa),
      exigirMatchingLiberado: vi.fn(),
    } as unknown as ProgramasService;
    const participacoes = {
      listarPorPrograma: vi.fn(async ({ papel }: { papel?: string }) =>
        papel ? registros.filter((item) => item.papel === papel) : registros,
      ),
      situacaoDoRegistro: vi.fn().mockResolvedValue('aprovado'),
      temVinculoValido: vi.fn().mockResolvedValue(true),
    } as unknown as ParticipacoesService;
    let ativas = 0;
    let maximas = 0;
    const urlFotoPerfil = vi.fn(async (id: number) => {
      ativas++;
      maximas = Math.max(maximas, ativas);
      await Promise.resolve();
      ativas--;
      return `foto-${id}`;
    });
    const usuarios = {
      buscarAutoresPorEmails,
      buscarPorEmail,
      mapaPorEmail,
    } as unknown as UsuariosService;
    const service = new CoordenacaoService(
      programas,
      participacoes,
      {} as never,
      {} as never,
      {} as never,
      usuarios,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { urlFotoPerfil } as unknown as AzureBlobStorageService,
    );

    const candidaturas = await service.listarCandidaturas('2026/2');
    expect(candidaturas.map((item) => item.fotoUrl)).toEqual([
      'foto-10',
      'foto-11',
    ]);
    expect(buscarAutoresPorEmails).toHaveBeenCalledTimes(1);
    expect(urlFotoPerfil).toHaveBeenCalledTimes(2);
    expect(maximas).toBe(2);

    urlFotoPerfil.mockClear();
    const listaUsuarios = await service.listarUsuarios('2026/2');
    expect(listaUsuarios.map((item) => item.fotoUrl)).toEqual([
      'foto-10',
      'foto-11',
      'foto-12',
    ]);
    expect(mapaPorEmail).toHaveBeenCalledTimes(1);
    expect(urlFotoPerfil).toHaveBeenCalledTimes(3);

    urlFotoPerfil.mockClear();
    const matching = await service.obterMatching('2026/2');
    expect(matching.padrinhos.map((item) => item.fotoUrl)).toEqual(['foto-10']);
    expect(matching.apadrinhados.map((item) => item.fotoUrl)).toEqual([
      'foto-12',
    ]);
    expect(buscarAutoresPorEmails).toHaveBeenCalledTimes(2);
    expect(urlFotoPerfil).toHaveBeenCalledTimes(2);
    expect(buscarPorEmail).not.toHaveBeenCalled();

    urlFotoPerfil.mockRejectedValue(new Error('indisponibilidade do Azure'));
    const candidaturasSemFoto = await service.listarCandidaturas('2026/2');
    expect(candidaturasSemFoto).toHaveLength(2);
    expect(candidaturasSemFoto.every((item) => item.fotoUrl === null)).toBe(
      true,
    );

    buscarAutoresPorEmails.mockRejectedValueOnce(new Error('falha no banco'));
    await expect(service.listarCandidaturas('2026/2')).rejects.toThrow(
      'falha no banco',
    );
  });
});
