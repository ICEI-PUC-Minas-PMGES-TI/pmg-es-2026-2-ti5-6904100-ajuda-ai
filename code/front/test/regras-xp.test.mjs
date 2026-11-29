import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true }, appType: 'custom' });
after(() => server.close());
const { api } = await server.ssrLoadModule('/src/api/client.js');
const { REQUISITOS_NO_APP } = await server.ssrLoadModule('/src/pages/coordenacao/MissoesPage.jsx');

test('cria, versiona e altera o status da regra pelos endpoints correspondentes', async () => {
  const chamadas = [];
  globalThis.fetch = async (url, { method, body }) => {
    chamadas.push([method, new URL(url).pathname, body ? JSON.parse(body) : undefined]);
    return new Response('{}', { status: 200 });
  };
  const valores = { valorXp: 500, elegibilidade: 'todos', limiteRepeticoes: null, combinavelCom: ['MISSAO_ENCONTRO'] };
  const acao = 'ENCONTRO_REALIZADO';

  await api.regrasXp();
  await api.regraXp(7);
  await api.criarRegraXp({ acao, programa: '2026/2', ...valores });
  await api.editarRegraXp(7, valores);
  await api.definirStatusRegraXp(7, false);
  assert.deepEqual(chamadas, [
    ['GET', '/coordenacao/regras-xp', undefined],
    ['GET', '/coordenacao/regras-xp/7', undefined],
    ['POST', '/coordenacao/regras-xp', { acao, programa: '2026/2', ...valores }],
    ['PATCH', '/coordenacao/regras-xp/7', valores],
    ['PATCH', '/coordenacao/regras-xp/7/status', { ativo: false }],
  ]);
  assert.ok(REQUISITOS_NO_APP.includes('ENCONTRO'));
});

test('o motivo acao-duplicada chega à tela', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ motivo: 'acao-duplicada' }), { status: 409 });
  await assert.rejects(() => api.criarRegraXp({ acao: 'ENCONTRO_REALIZADO' }), { motivo: 'acao-duplicada' });
});

test('o formulário só oferece as ações que a API aceita', async () => {
  const { ACOES_XP, nomeDaAcao } = await server.ssrLoadModule('/src/pages/coordenacao/RegrasXpPage.jsx');
  assert.deepEqual(Object.keys(ACOES_XP), ['ENCONTRO_REALIZADO', 'MISSAO_ENCONTRO', 'MISSAO_PUCSTOPS', 'VISITA_PUCSTOP']);
  assert.equal(nomeDaAcao('MISSAO_PUCSTOPS'), 'Missão de PucStops');
  assert.equal(nomeDaAcao('ACAO_ANTIGA'), 'ACAO_ANTIGA');
});

test('cada ação envia só os campos que o cálculo usa', async () => {
  const { corpoDaRegra } = await server.ssrLoadModule('/src/pages/coordenacao/RegrasXpPage.jsx');
  const formulario = (campos) => {
    const dados = new FormData();
    for (const [nome, valor] of campos) dados.append(nome, valor);
    return dados;
  };
  const completo = formulario([
    ['valorXp', '40'], ['elegibilidade', 'padrinho'], ['limiteRepeticoes', ''],
    ['combinavelCom', 'MISSAO_ENCONTRO'],
  ]);
  assert.deepEqual(corpoDaRegra('ENCONTRO_REALIZADO', completo), {
    valorXp: 40, elegibilidade: 'padrinho', limiteRepeticoes: null, combinavelCom: ['MISSAO_ENCONTRO'],
  });
  assert.deepEqual(
    corpoDaRegra('MISSAO_ENCONTRO', formulario([['elegibilidade', 'todos'], ['limiteRepeticoes', '2']])),
    { elegibilidade: 'todos', limiteRepeticoes: 2, combinavelCom: [] },
  );
  assert.deepEqual(
    corpoDaRegra('VISITA_PUCSTOP', formulario([['combinavelCom', 'MISSAO_PUCSTOPS']])),
    { combinavelCom: ['MISSAO_PUCSTOPS'] },
  );
});

test('cada ação só oferece a combinação que o cálculo consulta', async () => {
  const { CAMPOS_DA_ACAO } = await server.ssrLoadModule('/src/pages/coordenacao/RegrasXpPage.jsx');
  const pares = Object.fromEntries(Object.entries(CAMPOS_DA_ACAO).map(([acao, campos]) => [acao, campos.combinaCom]));
  assert.deepEqual(pares, {
    ENCONTRO_REALIZADO: 'MISSAO_ENCONTRO',
    MISSAO_ENCONTRO: 'ENCONTRO_REALIZADO',
    MISSAO_PUCSTOPS: 'VISITA_PUCSTOP',
    VISITA_PUCSTOP: 'MISSAO_PUCSTOPS',
  });
});
