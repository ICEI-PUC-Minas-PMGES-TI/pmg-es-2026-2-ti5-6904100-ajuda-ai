import { describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { MatchingVinculoEntity } from '../matching/entities/matching.entity.js';
import { ProgramaEntity } from '../programas/entities/programa.entity.js';
import { ParticipacaoEntity } from './entities/participacao.entity.js';
import { ParticipacoesService } from './participacoes.service.js';

/**
 * `idsComVinculoValido` (lote, usado pelo painel F10) tem de dar o mesmo
 * resultado que `temVinculoValido` (pessoa a pessoa), com menos consultas.
 */

type Linha = Record<string, unknown>;

function bancoFalso(tabelas: Map<unknown, Linha[]>) {
  let consultas = 0;
  const filtrar = (entidade: unknown, where: Linha = {}) =>
    (tabelas.get(entidade) ?? []).filter((linha) =>
      Object.entries(where).every(([k, v]) => linha[k] === v),
    );
  const dados = {
    isInitialized: true,
    getRepository: (entidade: unknown) => ({
      find: async ({ where }: { where?: Linha } = {}) => {
        consultas++;
        return filtrar(entidade, where);
      },
      findOne: async ({ where }: { where?: Linha } = {}) => {
        consultas++;
        return filtrar(entidade, where)[0] ?? null;
      },
    }),
  } as unknown as DataSource;
  return { dados, consultas: () => consultas };
}

let id = 1;
function pessoa(
  papel: ParticipacaoEntity['papel'],
  status: ParticipacaoEntity['status'],
  programa = '2026/2',
): ParticipacaoEntity {
  const n = id++;
  return {
    id: n,
    usuarioId: `p${n}@sga.pucminas.br`,
    programa,
    papel,
    status,
    grupo: null,
    terminoEm: null,
  } as unknown as ParticipacaoEntity;
}

describe('ParticipacoesService.idsComVinculoValido', () => {
  it('dá o mesmo resultado que temVinculoValido, com consultas por programa e não por pessoa', async () => {
    const ciclo = { id: 1, codigo: '2026/2' };
    const padrinhoOk = pessoa('padrinho', 'em_andamento');
    const apadrinhadoOk = pessoa('apadrinhado', 'em_andamento');
    const padrinhoInativo = pessoa('padrinho', 'em_andamento');
    const apadrinhadoInativo = pessoa('apadrinhado', 'em_andamento');
    const padrinhoParConcluido = pessoa('padrinho', 'em_andamento');
    const apadrinhadoConcluido = pessoa('apadrinhado', 'concluido');
    const apadrinhadoSemPar = pessoa('apadrinhado', 'em_andamento');
    const candidatoAprovado = pessoa('candidato', 'aprovado');
    const pessoas = [
      padrinhoOk,
      apadrinhadoOk,
      padrinhoInativo,
      apadrinhadoInativo,
      padrinhoParConcluido,
      apadrinhadoConcluido,
      apadrinhadoSemPar,
      candidatoAprovado,
    ];
    const vinculo = (
      p: ParticipacaoEntity,
      a: ParticipacaoEntity,
      ativo = true,
    ) => ({
      id: id++,
      programaId: ciclo.id,
      padrinhoParticipacaoId: p.id,
      apadrinhadoParticipacaoId: a.id,
      ativo,
    });
    const { dados, consultas } = bancoFalso(
      new Map<unknown, Linha[]>([
        [ProgramaEntity, [ciclo]],
        [ParticipacaoEntity, pessoas as unknown as Linha[]],
        [
          MatchingVinculoEntity,
          [
            vinculo(padrinhoOk, apadrinhadoOk),
            vinculo(padrinhoInativo, apadrinhadoInativo, false),
            vinculo(padrinhoParConcluido, apadrinhadoConcluido),
          ],
        ],
      ]),
    );
    const service = new ParticipacoesService({} as never, {} as never, dados);

    const individual = new Set<number>();
    for (const r of pessoas)
      if (await service.temVinculoValido(r)) individual.add(r.id);
    const antes = consultas();
    const lote = await service.idsComVinculoValido(pessoas);

    expect([...lote].sort()).toEqual([...individual].sort());
    expect([...lote].sort()).toEqual([padrinhoOk.id, apadrinhadoOk.id].sort());
    // Um programa: programa + participações + vínculos.
    expect(consultas() - antes).toBe(3);

    // Com o programa inteiro em mãos, as participações são reaproveitadas.
    const antesCompleto = consultas();
    const completo = await service.idsComVinculoValido(pessoas, {
      programaCompleto: true,
    });
    expect([...completo].sort()).toEqual([...individual].sort());
    expect(consultas() - antesCompleto).toBe(2);
  });
});
