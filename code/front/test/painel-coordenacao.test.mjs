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
  assert.deepEqual([porChave.apadrinhados.destino, porChave.apadrinhados.query], ['candidaturas', { status: 'aprovado', publico: 'apadrinhado' }]);
  assert.equal(candidaturas.resolverPublico(new URLSearchParams(porChave.apadrinhados.query)), 'apadrinhado');
  assert.deepEqual([porChave.sem_vinculo.destino, porChave.sem_vinculo.query], ['candidaturas', { status: 'sem_vinculo', publico: 'padrinho' }]);
});

test('painel: "sem vínculo" abre Candidaturas na aba Padrinhos, filtro Sem vínculo', () => {
  const [sv] = painel.kpisDoPainel({ participantesSemVinculo: { valor: 3, apadrinhados: 2, padrinhos: 1 } });
  assert.equal(sv.destino, 'candidaturas');
  assert.equal(candidaturas.resolverPublico(new URLSearchParams(sv.query)), 'padrinho');
  const p = (q) => new URLSearchParams(q);
  // Links antigos e app: `sem_vinculo` sem público continua na fila de apadrinhados.
  assert.equal(candidaturas.resolverPublico(p('status=sem_vinculo')), 'apadrinhado');
  assert.equal(candidaturas.resolverPublico(p('status=sem_vinculo&publico=apadrinhado')), 'apadrinhado');
  assert.equal(candidaturas.resolverPublico(p('')), 'padrinho');
});

test('candidaturas: trocar de aba mantém o filtro (equivalente na outra aba)', () => {
  assert.equal(candidaturas.statusAoTrocarPublico('apadrinhado', 'sem_vinculo'), 'sem_vinculo');
  assert.equal(candidaturas.statusAoTrocarPublico('padrinho', 'sem_vinculo'), 'sem_vinculo');
  // E a aba nova continua resolvendo para ela mesma com esse filtro.
  const url = (publico) => new URLSearchParams({ publico, status: 'sem_vinculo' });
  assert.equal(candidaturas.resolverPublico(url('padrinho')), 'padrinho');
  assert.equal(candidaturas.resolverPublico(url('apadrinhado')), 'apadrinhado');
  // Cards do painel: em análise, aprovados e não aprovados.
  const ida = (s) => candidaturas.statusAoTrocarPublico('apadrinhado', s);
  const volta = (s) => candidaturas.statusAoTrocarPublico('padrinho', s);
  assert.equal(ida('aguardando'), 'pendente');
  assert.equal(ida('pendente'), 'pendente');
  assert.equal(ida('em_analise'), 'pendente');
  assert.equal(ida('aprovadas'), 'aprovado');
  assert.equal(ida('nao_aprovado'), 'rejeitado');
  assert.equal(volta('pendente'), 'aguardando');
  assert.equal(volta('aprovado'), 'aprovadas');
  assert.equal(volta('rejeitado'), 'nao_aprovado');
  // Ida e volta devolve o mesmo filtro.
  for (const s of ['aguardando', 'aprovadas', 'nao_aprovado', 'sem_vinculo']) assert.equal(volta(ida(s)), s);
  // Sem equivalente ("Todas"): padrão da aba.
  assert.equal(ida(''), 'sem_vinculo');
  assert.equal(volta(''), '');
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
