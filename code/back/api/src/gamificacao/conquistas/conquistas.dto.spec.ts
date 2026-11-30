import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AtualizarConquistaDto, CriarConquistaDto } from './conquistas.dto.js';
import {
  DEFINICAO_CRITERIOS,
  META_CONQUISTA_MAX,
  META_CONQUISTA_MIN,
} from './conquistas.js';

/** Mensagens de erro do corpo, como o ValidationPipe devolve no 400. */
async function erros(
  classe: typeof CriarConquistaDto | typeof AtualizarConquistaDto,
  corpo: Record<string, unknown>,
): Promise<string[]> {
  const instancia = plainToInstance(
    classe as typeof CriarConquistaDto,
    corpo,
  ) as object;
  const resultado = await validate(instancia, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return resultado.flatMap((e) => Object.values(e.constraints ?? {}));
}

const base = { nome: 'Explorador', descricao: 'Colete PucStops.' };

describe('meta das conquistas no DTO', () => {
  it('a faixa geral vem dos critérios (não de um número solto)', () => {
    const defs = Object.values(DEFINICAO_CRITERIOS);
    expect(META_CONQUISTA_MIN).toBe(Math.min(...defs.map((d) => d.metaMin)));
    expect(META_CONQUISTA_MAX).toBe(Math.max(...defs.map((d) => d.metaMax)));
    expect(META_CONQUISTA_MAX).toBe(50);
  });

  it.each(Object.values(DEFINICAO_CRITERIOS))(
    '$criterio: aceita $metaMin e $metaMax, recusa fora com a regra do critério',
    async (d) => {
      const corpo = (meta: number) => ({ ...base, criterio: d.criterio, meta });
      expect(await erros(CriarConquistaDto, corpo(d.metaMin))).toEqual([]);
      expect(await erros(CriarConquistaDto, corpo(d.metaMax))).toEqual([]);
      const regra = `Para "${d.rotulo}", a meta vai de ${d.metaMin} a ${d.metaMax}.`;
      expect(await erros(CriarConquistaDto, corpo(d.metaMax + 1))).toContain(
        regra,
      );
      expect(await erros(CriarConquistaDto, corpo(d.metaMin - 1))).toContain(
        regra,
      );
    },
  );

  it('recusa acima do máximo geral dizendo onde ver a faixa de cada critério', async () => {
    const mensagens = await erros(CriarConquistaDto, {
      ...base,
      criterio: 'MISSOES_CONCLUIDAS',
      meta: 100,
    });
    expect(mensagens).toContain(
      'meta deve ser no máximo 50 (a faixa de cada critério está em GET /coordenacao/conquistas/criterios)',
    );
  });

  it('edição com critério e meta confere a faixa do critério enviado', async () => {
    expect(
      await erros(AtualizarConquistaDto, {
        atualizadoEm: '2026-11-28T12:00:00.000Z',
        criterio: 'NIVEL_ALCANCADO',
        meta: 20,
      }),
    ).toContain('Para "Nível alcançado", a meta vai de 2 a 10.');
  });

  it('edição só da meta: o DTO só aplica a faixa geral (o serviço confere com o critério salvo)', async () => {
    const corpo = { atualizadoEm: '2026-11-28T12:00:00.000Z' };
    expect(await erros(AtualizarConquistaDto, { ...corpo, meta: 20 })).toEqual(
      [],
    );
    expect(
      await erros(AtualizarConquistaDto, { ...corpo, meta: 51 }),
    ).toContain(
      'meta deve ser no máximo 50 (a faixa de cada critério está em GET /coordenacao/conquistas/criterios)',
    );
  });

  it('critério inválido: só a mensagem do critério, sem acusar a meta', async () => {
    const mensagens = await erros(CriarConquistaDto, {
      ...base,
      criterio: 'LOGIN_DIARIO',
      meta: 1,
    });
    expect(mensagens).toHaveLength(1);
    expect(mensagens[0]).toMatch(/^criterio deve ser um destes/);
  });
});
