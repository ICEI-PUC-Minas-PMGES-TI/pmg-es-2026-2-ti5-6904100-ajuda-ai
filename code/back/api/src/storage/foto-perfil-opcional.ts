import { BadRequestException } from '@nestjs/common';
import type { AzureBlobStorageService } from './azure-blob-storage.service.js';

export async function fotoPerfilOpcional(
  storage: Pick<AzureBlobStorageService, 'urlFotoPerfil'>,
  usuarioId: number,
  fallback?: string | null,
): Promise<string | null> {
  if (!Number.isSafeInteger(usuarioId) || usuarioId < 1)
    throw new BadRequestException('Identificador de perfil inválido.');
  try {
    // null = o storage confirmou que não há foto (ex.: foi removida); o
    // fallback só cobre falhas de consulta.
    return await storage.urlFotoPerfil(usuarioId);
  } catch {
    return fallback ?? null;
  }
}
