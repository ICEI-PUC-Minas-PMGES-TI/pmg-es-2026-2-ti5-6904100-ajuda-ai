export type TipoImagem = 'image/png' | 'image/jpeg' | 'image/webp';

export function detectarTipoImagem(dados: Buffer): TipoImagem | null {
  if (
    dados.length >= 8 &&
    dados.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    )
  )
    return 'image/png';
  if (
    dados.length >= 3 &&
    dados[0] === 0xff &&
    dados[1] === 0xd8 &&
    dados[2] === 0xff
  )
    return 'image/jpeg';
  if (
    dados.length >= 12 &&
    dados.toString('ascii', 0, 4) === 'RIFF' &&
    dados.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'image/webp';
  return null;
}
