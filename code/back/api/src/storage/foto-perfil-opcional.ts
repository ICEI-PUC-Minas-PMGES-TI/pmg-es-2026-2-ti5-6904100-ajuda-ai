import { BadRequestException } from '@nestjs/common';
import type { AzureBlobStorageService } from './azure-blob-storage.service.js';

export async function fotoPerfilOpcional(
  storage: AzureBlobStorageService,
  usuarioId: number,
  fallback?: string | null,
): Promise<string | null> {
  if (!Number.isSafeInteger(usuarioId) || usuarioId < 1)
    throw new BadRequestException('Identificador de perfil inválido.');
  try {
    return (await storage.urlFotoPerfil(usuarioId)) ?? fallback ?? null;
  } catch {
    return fallback ?? null;
  }
}
