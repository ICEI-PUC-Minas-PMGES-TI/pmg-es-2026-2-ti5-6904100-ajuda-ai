import { BadRequestException } from '@nestjs/common';
import { detectarTipoImagem } from '../../common/arquivo-imagem.js';
import { CARDAPIO_TAMANHO_MAX, type TipoCardapio } from '../campus.js';

const EXTENSAO: Record<TipoCardapio, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/**
 * Tipo real do arquivo pelos primeiros bytes (assinatura), nunca pelo
 * Content-Type nem pelo nome enviados: PNG, JPEG, WebP ou PDF.
 */
export function detectarTipoCardapio(dados: Buffer): TipoCardapio | null {
  const imagem = detectarTipoImagem(dados);
  if (imagem) return imagem;
  if (dados.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}

/** Recusa vazio, acima de 10 MB e formato fora da lista. */
export function exigirArquivoCardapio(dados: Buffer | undefined): TipoCardapio {
  if (!dados || !Buffer.isBuffer(dados) || dados.length === 0) {
    throw new BadRequestException(
      'Envie o arquivo do cardápio (campo "arquivo").',
    );
  }
  if (dados.length > CARDAPIO_TAMANHO_MAX) {
    throw new BadRequestException('O cardápio deve ter no máximo 10 MB.');
  }
  const tipo = detectarTipoCardapio(dados);
  if (!tipo) {
    throw new BadRequestException(
      'Formato de cardápio inválido. Envie PNG, JPEG, WebP ou PDF.',
    );
  }
  return tipo;
}

/** Nome determinístico do blob: restaurantes/<restaurante>/cardapios/<cardápio>.<ext>. */
export function nomeBlobCardapio(
  restauranteId: string,
  cardapioId: string,
  tipo: TipoCardapio,
): string {
  return `restaurantes/${restauranteId}/cardapios/${cardapioId}.${EXTENSAO[tipo]}`;
}
