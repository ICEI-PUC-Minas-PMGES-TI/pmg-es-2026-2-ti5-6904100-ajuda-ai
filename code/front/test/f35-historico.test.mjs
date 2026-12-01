import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const storage = new Map();
globalThis.localStorage = { getItem: (k) => storage.get(k) || null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) };
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const h = await server.ssrLoadModule('/src/pages/aluno/HistoricoPage.jsx');
const m = await server.ssrLoadModule('/src/pages/coordenacao/MissoesPage.jsx');
const { api, persistSession } = await server.ssrLoadModule('/src/api/client.js');

test('histórico encerrado não apresenta padrinho ativo nem candidatura ainda em análise', () => {
  assert.doesNotMatch(h.descrever({ papel: 'padrinho', status: 'em_andamento', programaEncerrado: true }).titulo, /ativo/i);
  assert.match(h.descrever({ papel: 'candidato', status: 'pendente', programaEncerrado: true }).texto, /sem decisão/);
  assert.equal(h.rotuloPill({ status: 'em_analise', programaEncerrado: true }), 'Encerrada sem decisão');
  assert.match(h.descrever({ papel: 'candidato', status: 'aprovado', programaEncerrado: true }).texto, /sem efetivação/);
  assert.equal(h.descrever({ papel: 'candidato', status: 'nao_aprovado', programaEncerrado: true }).titulo, 'Candidatura não aprovada');
  assert.equal(h.descrever({ papel: 'padrinho', status: 'em_andamento' }).titulo, 'Padrinho ativo');
});

test('missões históricas permitem abrir versões e desabilitam seleção e edição', () => {
  const html = renderToStaticMarkup(createElement(m.ListaMissoes, { missoes: [{ id: 'f35', titulo: 'Original', descricao: 'Descrição', tipo: 'UNICA', xp: 10, estado: 'publicada', ativa: true, versao: 2, somenteLeitura: true }], onHistorico: () => {} }));
  assert.match(html, /Versões · v2/);
  assert.match(html, /disabled=""[^>]*aria-label="Ações da missão Original"/);
  assert.match(html, /type="checkbox"[^>]*disabled=""/);
});

test('versões exibem texto e condições anteriores, com identificação do legado', () => {
  const html = renderToStaticMarkup(createElement(m.VersoesMissao, { versoes: [
    { versao: 1, origem: 'migracao', dados: { titulo: 'Título original', descricao: 'Texto original', instrucoes: 'Instrução original', xp: 10, publico: 'TODOS', requisito: 'CODIGO', quantidade: 1 } },
  ] }));
  for (const texto of ['Título original', 'Texto original', 'Instrução original', '10 XP', 'Registro legado']) assert.ok(html.includes(texto));
});

test('consulta de missões envia o ciclo selecionado e consulta versões com JWT', async () => {
  persistSession({ accessToken: 'jwt-f35', usuario: { papel: 'coordenador' } });
  const chamadas = [];
  globalThis.fetch = async (url, opcoes) => { chamadas.push({ url: new URL(url), ...opcoes }); return new Response('[]'); };
  await api.missoesCoordenacao(undefined, '2025/2');
  await api.versoesMissao('f35');
  assert.equal(chamadas[0].url.searchParams.get('ciclo'), '2025/2');
  assert.match(chamadas[1].url.pathname, /missoes\/f35\/versoes$/);
  assert.equal(chamadas[1].headers.Authorization, 'Bearer jwt-f35');
});
