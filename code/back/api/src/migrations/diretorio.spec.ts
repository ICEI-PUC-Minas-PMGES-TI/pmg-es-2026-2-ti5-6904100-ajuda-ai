import { readdirSync } from 'node:fs';

/**
 * O CLI do TypeORM carrega `dist/migrations/*.js` e instancia toda função
 * exportada desses arquivos como migration. Um helper exportado aqui quebra
 * `migration:run` com `migrationClass is not a constructor`, sem precisar de
 * banco para falhar. Este teste reproduz a regra: cada função exportada de
 * um arquivo deste diretório tem de ser uma classe com `up` e `down`.
 */
const diretorio = new URL('./', import.meta.url);
const arquivos = readdirSync(diretorio).filter(
  (nome) => nome.endsWith('.ts') && !nome.endsWith('.spec.ts'),
);

describe('diretório de migrations', () => {
  it.each(arquivos)('%s só exporta classes de migration', async (arquivo) => {
    const modulo = (await import(new URL(arquivo, diretorio).href)) as Record<
      string,
      unknown
    >;
    const funcoes = Object.entries(modulo).filter(
      ([, valor]) => typeof valor === 'function',
    );
    expect(funcoes.length).toBeGreaterThan(0);
    for (const [nome, valor] of funcoes) {
      const prototipo = (valor as { prototype?: Record<string, unknown> })
        .prototype;
      expect(
        typeof prototipo?.up === 'function' &&
          typeof prototipo?.down === 'function',
        `${arquivo}: export "${nome}" não é uma classe de migration`,
      ).toBe(true);
    }
  });

  /**
   * Duas migrations com o mesmo timestamp rodam numa ordem que depende do
   * nome da classe, e uma branch que reaproveita um número já usado na
   * Sprint fica fora de ordem nos bancos que já a aplicaram. As repetições
   * abaixo já estão aplicadas nos bancos e não podem mais ser renomeadas;
   * qualquer outra falha aqui: escolha um timestamp depois do maior da
   * branch de integração.
   */
  it('não repete timestamp (fora as repetições antigas, já aplicadas)', () => {
    const HISTORICAS = new Set([
      '1792700000000',
      '1792800000000',
      '1794300000000',
    ]);
    const porTimestamp = new Map<string, string[]>();
    for (const arquivo of arquivos) {
      const timestamp = /^(\d+)-/.exec(arquivo)?.[1];
      if (!timestamp) continue;
      porTimestamp.set(timestamp, [
        ...(porTimestamp.get(timestamp) ?? []),
        arquivo,
      ]);
    }
    const repetidos = [...porTimestamp]
      .filter(([t, nomes]) => nomes.length > 1 && !HISTORICAS.has(t))
      .map(([t, nomes]) => `${t}: ${nomes.join(', ')}`);
    expect(repetidos).toEqual([]);
  });
});
