// F10 (#32): painel da coordenação — indicadores, atalhos e pendências.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

globalThis.window ??= globalThis;
const storage = new Map();
globalThis.localStorage = { getItem: k => storage.get(k) || null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) };
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
after(() => server.close());
const painel = await server.ssrLoadModule('/src/pages/coordenacao/DashboardPage.jsx');
const resgates = await server.ssrLoadModule('/src/pages/coordenacao/ResgatesPage.jsx');
const candidaturas = await server.ssrLoadModule('/src/pages/coordenacao/CandidaturasPage.jsx');

const indicadores = {
  candidaturasPendentes: { valor: 2, total: 6, detalhe: '1 nova · 1 em análise' },
  padrinhosAprovados: { valor: 4, total: 6, detalhe: '1 com vínculo ativo' },
  apadrinhadosAtivos: { valor: 2, total: 10, detalhe: '1 sem vínculo confirmado' },
  apadrinhadosAprovados: { valor: 3, detalhe: '2 em andamento' },
  candidatosNaoAprovados: { valor: 1, total: 6, detalhe: '1 de 6 candidaturas' },
  participantesSemVinculo: { valor: 3, apadrinhados: 1, padrinhos: 2, detalhe: '1 apadrinhado · 2 padrinhos' },
  gruposFormados: { valor: 1, total: 3, detalhe: '1 de 3 previstos' },
};

test('painel: seis indicadores com os números do servidor, cada um levando à sua lista', () => {
  const kpis = painel.kpisDoPainel(indicadores);
  assert.deepEqual(kpis.map(k => [k.key, k.valor]), [
    ['pendentes', 2],
    ['padrinhos', 4],
    ['apadrinhados', 3],
    ['nao_aprovados', 1],
    ['sem_vinculo', 3],
    ['grupos', 1],
  ]);
  const porChave = Object.fromEntries(kpis.map(k => [k.key, k]));
  assert.equal(porChave.apadrinhados.titulo, 'Apadrinhados aprovados');
  assert.equal(porChave.grupos.titulo, 'Grupos confirmados');
  assert.deepEqual([porChave.pendentes.destino, porChave.pendentes.query], ['candidaturas', { status: 'aguardando' }]);
  assert.deepEqual([porChave.nao_aprovados.destino, porChave.nao_aprovados.query], ['candidaturas', { status: 'nao_aprovado' }]);
  assert.deepEqual([porChave.sem_vinculo.destino, porChave.sem_vinculo.query], ['candidaturas', { status: 'sem_vinculo', publico: 'todos' }]);
});

test('painel: "sem vínculo" abre Candidaturas com apadrinhados e padrinhos juntos', () => {
  const [sv] = painel.kpisDoPainel({ participantesSemVinculo: { valor: 3, apadrinhados: 2, padrinhos: 1 } });
  assert.equal(sv.destino, 'candidaturas');
  const p = (q) => new URLSearchParams(q);
  assert.equal(candidaturas.resolverPublico(new URLSearchParams(sv.query)), 'todos');
  // Links antigos e app: `sem_vinculo` sem público continua na fila de apadrinhados.
  assert.equal(candidaturas.resolverPublico(p('status=sem_vinculo')), 'apadrinhado');
  assert.equal(candidaturas.resolverPublico(p('status=sem_vinculo&publico=padrinho')), 'padrinho');
  assert.equal(candidaturas.resolverPublico(p('publico=todos')), 'padrinho');

  const lista = candidaturas.juntarSemVinculo(
    [{ id: 1, nome: 'Camila', papel: 'apadrinhado' }, { id: 2, nome: 'Lucas', papel: 'apadrinhado' }],
    [{ id: 3, nome: 'Thiago', papel: 'padrinho' }],
  );
  assert.deepEqual(lista.map((i) => [i.nome, i.papel]), [['Camila', 'apadrinhado'], ['Lucas', 'apadrinhado'], ['Thiago', 'padrinho']]);
  assert.equal(lista.length, sv.valor);
});

test('painel: indicador que o servidor não mandou não vira card (sem número fictício)', () => {
  assert.deepEqual(painel.kpisDoPainel({}), []);
  assert.deepEqual(painel.kpisDoPainel(undefined), []);
  // API antiga: sem "aprovados", cai para "ativos" com o número real dela.
  const antigos = painel.kpisDoPainel({ apadrinhadosAtivos: { valor: 5, detalhe: '' } });
  assert.deepEqual(antigos.map(k => [k.titulo, k.valor]), [['Apadrinhados ativos', 5]]);
});

test('resgates: o atalho do painel abre a fila do programa; o menu continua com todos os programas', () => {
  const p = (q) => new URLSearchParams(q);
  assert.deepEqual(resgates.filtrosIniciaisResgates(p('programa=2026%2F2&situacao=aguardando_entrega')), { situacao: 'aguardando_entrega', programa: '2026/2' });
  assert.deepEqual(resgates.filtrosIniciaisResgates(p('programa=2026%2F2')), { situacao: 'aguardando_entrega', programa: '' });
  assert.deepEqual(resgates.filtrosIniciaisResgates(p('')), { situacao: 'aguardando_entrega', programa: '' });
  assert.deepEqual(resgates.filtrosIniciaisResgates(p('situacao=perdido&programa=2026%2F2')), { situacao: 'aguardando_entrega', programa: '' });
  assert.deepEqual(resgates.filtrosIniciaisResgates(p('situacao=entregue')), { situacao: 'entregue', programa: '' });
});
