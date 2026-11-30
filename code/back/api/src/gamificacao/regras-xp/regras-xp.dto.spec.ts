import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ACAO_XP_ENCONTRO } from '../../encontros/encontros.js';
import { AtualizarRegraXpDto, CriarRegraXpDto } from './regras-xp.dto.js';
import { ACOES_XP } from './regras-xp.entity.js';

const valores = { valorXp: 30, elegibilidade: 'todos' };

async function erros(
  classe: typeof CriarRegraXpDto | typeof AtualizarRegraXpDto,
  entrada: Record<string, unknown>,
): Promise<string[]> {
  const falhas = await validate(plainToInstance(classe, entrada), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return falhas.map((falha) => falha.property);
}

describe('Ações das regras de XP', () => {
  it('cobre as ações que o cálculo de XP consulta', () => {
    expect(ACOES_XP).toEqual(
      expect.arrayContaining([
        ACAO_XP_ENCONTRO,
        'MISSAO_ENCONTRO',
        'MISSAO_PUCSTOPS',
        'VISITA_PUCSTOP',
      ]),
    );
  });

  it.each(ACOES_XP)('aceita criar regra para %s', async (acao) => {
    expect(await erros(CriarRegraXpDto, { acao, ...valores })).toEqual([]);
  });

  it.each(['MISSAO_PUCSTOP', 'encontro_realizado', 'POR_CICLO', ''])(
    'recusa a ação %j, que nenhum cálculo consultaria',
    async (acao) => {
      expect(await erros(CriarRegraXpDto, { acao, ...valores })).toEqual([
        'acao',
      ]);
    },
  );

  it('recusa combinação com ação desconhecida ao criar e ao editar', async () => {
    const entrada = {
      ...valores,
      combinavelCom: ['MISSAO_ENCONTRO', 'VISITA'],
    };
    expect(
      await erros(CriarRegraXpDto, { acao: ACAO_XP_ENCONTRO, ...entrada }),
    ).toEqual(['combinavelCom']);
    expect(await erros(AtualizarRegraXpDto, entrada)).toEqual([
      'combinavelCom',
    ]);
    expect(
      await erros(AtualizarRegraXpDto, {
        ...valores,
        combinavelCom: ['MISSAO_ENCONTRO'],
      }),
    ).toEqual([]);
  });
});
