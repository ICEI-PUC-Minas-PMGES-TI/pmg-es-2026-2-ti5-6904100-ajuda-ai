import type { QueryRunner } from 'typeorm';
import {
  DEFINICAO_CRITERIOS,
  DESCRICAO_CONQUISTA_MAX,
  IMAGEM_CONQUISTA_MAX,
  NOME_CONQUISTA_MAX,
  PUBLICOS_CONQUISTA,
} from '../gamificacao/conquistas/conquistas.js';
import { LIMITES } from '../gamificacao/economia.js';
import { TIPOS_MOVIMENTACAO } from '../gamificacao/gamificacao.js';
import {
  CriaConquistas1796000000000,
  REGRAS_CRIA_CONQUISTAS,
  TIPOS_LEDGER_ANTES,
  TIPOS_LEDGER_DEPOIS,
} from './1796000000000-CriaConquistas.js';
import { ConquistasAvisoNaTela1796100000000 } from './1796100000000-ConquistasAvisoNaTela.js';

/**
 * A conferência de estrutura e o registro de migrations dependem do
 * catálogo do PostgreSQL; aqui ficam simulados, para exercitar cada caminho
 * do `up`/`down` sem banco. O SQL de verdade roda nos testes de integração.
 */
const estrutura = vi.hoisted(() => ({
  existentes: [] as string[],
  diferencas: [] as string[],
  legada: false,
}));
vi.mock('../database/estrutura-migrations.js', async (original) => ({
  ...(await original<typeof import('../database/estrutura-migrations.js')>()),
  tabelasExistentes: async (
    _qr: unknown,
    _schema: string,
    tabelas: readonly string[],
  ) => estrutura.existentes.filter((t) => tabelas.includes(t)).sort(),
  diferencasDeEstrutura: async () => estrutura.diferencas,
  migrationRegistrada: async () => estrutura.legada,
}));

const definicaoLedger = (tipos: readonly string[]) =>
  `CHECK (((tipo)::text = ANY ((ARRAY[${tipos.map((t) => `'${t}'::character varying`).join(', ')}])::text[])))`;

/** QueryRunner falso: responde o CHECK do ledger, comentários e contagens. */
function runner(opcoes: {
  tipos?: readonly string[];
  comentarios?: Record<string, string | null>;
  uso?: { desbloqueios: number; creditos: number };
}) {
  const executado: string[] = [];
  let tipos = opcoes.tipos ?? TIPOS_LEDGER_ANTES;
  const qr = {
    connection: { options: { schema: 'feed' } },
    query: async (sql: string) => {
      if (sql.includes('pg_get_constraintdef')) {
        return tipos.length ? [{ definicao: definicaoLedger(tipos) }] : [];
      }
      if (sql.includes('obj_description')) {
        return Object.entries(opcoes.comentarios ?? {}).map(
          ([tabela, comentario]) => ({ tabela, comentario }),
        );
      }
      if (sql.includes('count(*)')) {
        return [opcoes.uso ?? { desbloqueios: 0, creditos: 0 }];
      }
      executado.push(sql);
      const novo =
        /ADD CONSTRAINT "ck_xp_movimentacoes_tipo" CHECK \("tipo" IN \((.*)\)\)/.exec(
          sql,
        );
      if (novo) tipos = [...novo[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
      return [];
    },
  } as unknown as QueryRunner;
  return { qr, executado };
}

beforeEach(() => {
  estrutura.existentes = [];
  estrutura.diferencas = [];
  estrutura.legada = false;
});

describe('CriaConquistas1796000000000', () => {
  const migration = new CriaConquistas1796000000000();
  const MARCA = 'ajuda-ai: criado por CriaConquistas1796000000000';

  it('roda depois de todas as migrations da Sprint-6 (celebrações em 1795600000000)', () => {
    expect(migration.name).toBe('CriaConquistas1796000000000');
    expect(1796000000000).toBeGreaterThan(1795600000000);
  });

  it('as regras congeladas são as do app: mudar uma delas exige migration nova', () => {
    expect(REGRAS_CRIA_CONQUISTAS.nomeMax).toBe(NOME_CONQUISTA_MAX);
    expect(REGRAS_CRIA_CONQUISTAS.descricaoMax).toBe(DESCRICAO_CONQUISTA_MAX);
    expect(REGRAS_CRIA_CONQUISTAS.imagemMax).toBe(IMAGEM_CONQUISTA_MAX);
    expect(REGRAS_CRIA_CONQUISTAS.publicos).toEqual(PUBLICOS_CONQUISTA);
    expect(REGRAS_CRIA_CONQUISTAS.xpMax).toBe(LIMITES.porConquista);
    expect(
      Object.fromEntries(
        Object.values(DEFINICAO_CRITERIOS).map((d) => [
          d.criterio,
          [d.metaMin, d.metaMax],
        ]),
      ),
    ).toEqual(REGRAS_CRIA_CONQUISTAS.metas);
  });

  it('os tipos do ledger depois dela são os que o app aceita', () => {
    expect([...TIPOS_LEDGER_DEPOIS].sort()).toEqual(
      [...TIPOS_MOVIMENTACAO].sort(),
    );
  });

  it('banco sem conquistas: inclui CONQUISTA no ledger, cria as tabelas e marca', async () => {
    const { qr, executado } = runner({});
    await migration.up(qr);
    expect(executado[0]).toMatch(/ADD CONSTRAINT "ck_xp_movimentacoes_tipo"/);
    expect(executado[0]).toContain(`'CONQUISTA'`);
    const criadas = executado
      .map((sql) => /CREATE TABLE "gamificacao"\."(\w+)"/.exec(sql)?.[1])
      .filter(Boolean);
    expect(criadas).toEqual(['conquistas', 'conquistas_desbloqueios']);
    expect(executado.join()).toContain(`"xp" <= 50`);
    expect(executado.filter((sql) => sql.includes(MARCA))).toHaveLength(2);
  });

  it('execução anterior parou depois do CHECK: não mexe nele de novo e cria as tabelas', async () => {
    const { qr, executado } = runner({ tipos: TIPOS_LEDGER_DEPOIS });
    await migration.up(qr);
    expect(executado.join()).not.toMatch(/ck_xp_movimentacoes_tipo/);
    expect(executado.join()).toMatch(
      /CREATE TABLE "gamificacao"\."conquistas"/,
    );
  });

  it('ledger com tipos de outra migration: recusa sem alterar nada', async () => {
    const { qr, executado } = runner({
      tipos: [...TIPOS_LEDGER_ANTES, 'ENCONTRO'],
    });
    await expect(migration.up(qr)).rejects.toThrow(
      /ck_xp_movimentacoes_tipo aceita .*ENCONTRO.*nada foi alterado/s,
    );
    expect(executado).toEqual([]);
  });

  it('banco que rodou a versão antiga (1795300000000): adota sem alterar nada', async () => {
    estrutura.existentes = ['conquistas', 'conquistas_desbloqueios'];
    const { qr, executado } = runner({ tipos: TIPOS_LEDGER_DEPOIS });
    await migration.up(qr);
    expect(executado).toEqual([]);
  });

  it('tabelas com estrutura diferente: recusa listando as diferenças', async () => {
    estrutura.existentes = ['conquistas', 'conquistas_desbloqueios'];
    estrutura.diferencas = ['conquistas: falta constraint ck_conquistas_xp'];
    const { qr, executado } = runner({ tipos: TIPOS_LEDGER_DEPOIS });
    await expect(migration.up(qr)).rejects.toThrow(
      /difere da esperada; nada foi alterado:\n- conquistas: falta constraint ck_conquistas_xp/,
    );
    expect(executado).toEqual([]);
  });

  it('tabelas idênticas, mas sem CONQUISTA no ledger: recusa', async () => {
    estrutura.existentes = ['conquistas', 'conquistas_desbloqueios'];
    const { qr, executado } = runner({ tipos: TIPOS_LEDGER_ANTES });
    await expect(migration.up(qr)).rejects.toThrow(/nada foi alterado/);
    expect(executado).toEqual([]);
  });

  it('só uma das tabelas: recusa (estado parcial)', async () => {
    estrutura.existentes = ['conquistas'];
    const { qr, executado } = runner({});
    await expect(migration.up(qr)).rejects.toThrow(
      /estado parcial .*falta conquistas_desbloqueios/,
    );
    expect(executado).toEqual([]);
  });

  it('down: desfaz o que criou, inclusive o tipo no ledger', async () => {
    estrutura.existentes = ['conquistas', 'conquistas_desbloqueios'];
    const { qr, executado } = runner({
      tipos: TIPOS_LEDGER_DEPOIS,
      comentarios: { conquistas: MARCA, conquistas_desbloqueios: MARCA },
    });
    await migration.down(qr);
    expect(executado[0]).toBe(
      'DROP TABLE "gamificacao"."conquistas_desbloqueios"',
    );
    expect(executado[1]).toBe('DROP TABLE "gamificacao"."conquistas"');
    expect(executado[2]).toMatch(/ck_xp_movimentacoes_tipo/);
    expect(executado[2]).not.toContain(`'CONQUISTA'`);
  });

  it('down: tabelas adotadas da versão antiga ficam', async () => {
    estrutura.existentes = ['conquistas', 'conquistas_desbloqueios'];
    estrutura.legada = true;
    const { qr, executado } = runner({
      tipos: TIPOS_LEDGER_DEPOIS,
      comentarios: { conquistas: null, conquistas_desbloqueios: null },
    });
    await migration.down(qr);
    expect(executado).toEqual([]);
  });

  it('down: recusa com desbloqueios ou XP de conquista no extrato', async () => {
    estrutura.existentes = ['conquistas', 'conquistas_desbloqueios'];
    const { qr, executado } = runner({
      tipos: TIPOS_LEDGER_DEPOIS,
      comentarios: { conquistas: MARCA, conquistas_desbloqueios: MARCA },
      uso: { desbloqueios: 1, creditos: 0 },
    });
    await expect(migration.down(qr)).rejects.toThrow(/Rollback recusado/);
    expect(executado).toEqual([]);
  });
});

describe('ConquistasAvisoNaTela1796100000000', () => {
  const migration = new ConquistasAvisoNaTela1796100000000();

  it('roda logo depois de CriaConquistas', () => {
    expect(migration.name).toBe('ConquistasAvisoNaTela1796100000000');
  });

  it('sem a tabela: cria, marca e dá os desbloqueios antigos como vistos', async () => {
    const { qr, executado } = runner({});
    await migration.up(qr);
    expect(executado[0]).toMatch(
      /CREATE TABLE "gamificacao"\."conquistas_desbloqueios_vistos"/,
    );
    expect(executado.join()).toContain(
      'ajuda-ai: criado por ConquistasAvisoNaTela1796100000000',
    );
    expect(executado.at(-1)).toMatch(
      /INSERT INTO "gamificacao"\."conquistas_desbloqueios_vistos"/,
    );
  });

  it('banco que rodou a versão antiga (1795400000000): adota sem refazer o backfill', async () => {
    estrutura.existentes = ['conquistas_desbloqueios_vistos'];
    const { qr, executado } = runner({});
    await migration.up(qr);
    expect(executado).toEqual([]);
  });

  it('estrutura diferente: recusa sem alterar nada', async () => {
    estrutura.existentes = ['conquistas_desbloqueios_vistos'];
    estrutura.diferencas = ['conquistas_desbloqueios_vistos: falta gatilho'];
    const { qr, executado } = runner({});
    await expect(migration.up(qr)).rejects.toThrow(/estrutura diferente/);
    expect(executado).toEqual([]);
  });

  it('down: a tabela adotada da versão antiga fica', async () => {
    estrutura.existentes = ['conquistas_desbloqueios_vistos'];
    estrutura.legada = true;
    const { qr, executado } = runner({});
    await migration.down(qr);
    expect(executado).toEqual([]);
  });
});
