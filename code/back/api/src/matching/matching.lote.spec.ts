import { cenarioMatching } from '../../test/helpers/matching-cenario.js';
import { AprovarLoteMatchingDto } from './dto/matching.dto.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

describe('Aprovação em lote', () => {
  it('aprova somente a seleção e repetir não duplica vínculos, grupos ou chats', async () => {
    const c = cenarioMatching({ alunos: 3 });
    await c.gerar();
    const ids = c.sugestoes.slice(0, 2).map((s) => s.id);
    const r = await c.service.aprovarEmLote('2026/2', ids, 'coord');
    expect(r.resultados.map((r) => r.situacao)).toEqual([
      'aprovada',
      'aprovada',
    ]);
    const tamanhos = [
      c.vinculos.length,
      c.grupos.length,
      c.chats.length,
      c.decisoes.length,
    ];
    expect(c.sugestoes[2].status).toBe('pendente');
    expect(
      (await c.service.aprovarEmLote('2026/2', ids, 'coord')).resultados,
    ).toEqual(r.resultados);
    expect([
      c.vinculos.length,
      c.grupos.length,
      c.chats.length,
      c.decisoes.length,
    ]).toEqual(tamanhos);
  });
  it('falha de um item não cancela os seguintes; revalida programa e elegibilidade', async () => {
    const c = cenarioMatching();
    await c.gerar();
    const r = await c.service.aprovarEmLote(
      '2026/2',
      [999, c.sugestoes[0].id],
      'coord',
    );
    expect(r.resultados.map((r) => r.situacao)).toEqual([
      'nao_aprovada',
      'aprovada',
    ]);
    expect(r.resultados[0].motivo).toMatch(/não encontrada/);
    expect(
      (await c.service.aprovarEmLote('2025/2', [c.sugestoes[1].id], 'coord'))
        .resultados[0].motivo,
    ).toMatch(/programa selecionado/);
    c.participantes.find(
      (p) => p.id === c.sugestoes[1].apadrinhadoParticipacaoId,
    )!.status = 'nao_aprovado';
    expect(
      (await c.service.aprovarEmLote('2026/2', [c.sugestoes[1].id], 'coord'))
        .resultados[0].situacao,
    ).toBe('nao_aprovada');
    expect(c.vinculos).toHaveLength(1);
  });
  it('revalida capacidade a cada transação, inclusive com aprovações concorrentes', async () => {
    const c = cenarioMatching({ capacidade: 1 });
    await c.gerar();
    const ids = c.sugestoes.map((s) => s.id);
    await Promise.all([
      c.service.aprovarEmLote('2026/2', ids, 'coord'),
      c.service.aprovarEmLote('2026/2', ids, 'coord'),
    ]);
    expect(c.vinculos).toHaveLength(1);
    expect(c.chats).toHaveLength(1);
  });
  it('dados alterados depois da seleção recusam a sugestão', async () => {
    const c = cenarioMatching();
    await c.gerar();
    c.participantes[0].respostas!.areas = ['Carreira'];
    expect(
      (await c.service.aprovarEmLote('2026/2', [c.sugestoes[0].id], 'coord'))
        .resultados[0].situacao,
    ).toBe('nao_aprovada');
    expect(c.vinculos).toHaveLength(0);
  });
  it('erro de infraestrutura é resultado indeterminado e permite reconciliação segura', async () => {
    const c = cenarioMatching();
    await c.gerar();
    const espiao = vi
      .spyOn(c.service, 'aprovar')
      .mockRejectedValueOnce(new Error('Falha interna'));
    const r = await c.service.aprovarEmLote(
      '2026/2',
      c.sugestoes.map((s) => s.id),
      'coord',
    );
    expect(r.resultados.map((r) => r.situacao)).toEqual([
      'indeterminado',
      'aprovada',
    ]);
    expect(JSON.stringify(r)).not.toContain('Falha interna');
    espiao.mockRestore();
  });
  it.each(
    [[], [1, 1], Array.from({ length: 51 }, (_, i) => i + 1), [-1]].map(
      (ids) => ({ ids }),
    ),
  )('recusa seleção inválida $ids', async ({ ids }) => {
    await expect(
      cenarioMatching().service.aprovarEmLote('2026/2', ids, 'coord'),
    ).rejects.toThrow(/1 a 50/);
  });
  it('HTTP exige confirmação explícita', async () => {
    expect(
      await validate(
        plainToInstance(AprovarLoteMatchingDto, {
          programa: '2026/2',
          ids: [1],
        }),
      ),
    ).not.toHaveLength(0);
    expect(
      await validate(
        plainToInstance(AprovarLoteMatchingDto, {
          programa: '2026/2',
          ids: [1],
          confirmar: true,
        }),
      ),
    ).toHaveLength(0);
  });
});
