import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AzureBlobStorageService } from './azure-blob-storage.service.js';
import { fotoPerfilOpcional } from './foto-perfil-opcional.js';

function storageQueFalha(erro: unknown): AzureBlobStorageService {
  return {
    urlFotoPerfil: vi.fn().mockRejectedValue(erro),
  } as unknown as AzureBlobStorageService;
}

describe('fotoPerfilOpcional', () => {
  it.each([
    ['indisponibilidade', new ServiceUnavailableException()],
    ['blob ausente', new NotFoundException()],
    ['erro de rede', Object.assign(new Error('rede'), { code: 'ECONNRESET' })],
    [
      'erro do SDK Azure',
      Object.assign(new Error('Azure'), { name: 'RestError' }),
    ],
    ['erro inesperado ao obter a URL', new Error('falha no storage')],
  ])('usa fallback em %s', async (_caso, erro) => {
    await expect(
      fotoPerfilOpcional(storageQueFalha(erro), 42, 'foto-anterior'),
    ).resolves.toBe('foto-anterior');
  });

  it('retorna null quando não há fallback e a foto opcional falha', async () => {
    await expect(
      fotoPerfilOpcional(
        storageQueFalha(new ServiceUnavailableException()),
        42,
      ),
    ).resolves.toBeNull();
  });

  it('não usa o fallback quando o storage confirma que não há foto', async () => {
    const storage = {
      urlFotoPerfil: vi.fn().mockResolvedValue(null),
    } as unknown as AzureBlobStorageService;
    await expect(
      fotoPerfilOpcional(storage, 42, 'foto-demo'),
    ).resolves.toBeNull();
  });

  it('rejeita identificador inválido antes de consultar o storage', async () => {
    const storage = storageQueFalha(new Error('não deve consultar'));
    await expect(fotoPerfilOpcional(storage, 0)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(storage.urlFotoPerfil).not.toHaveBeenCalled();
  });
});
