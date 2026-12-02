import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, test } from 'node:test';
import { Window } from 'happy-dom';
import { createServer } from 'vite';

const navegador = new Window({ url: 'http://localhost/aluno/lojinha' });
for (const nome of ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'localStorage']) {
  Object.defineProperty(globalThis, nome, { configurable: true, value: navegador[nome] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement: h, StrictMode } = await import('react');
const { createRoot } = await import('react-dom/client');
const { MemoryRouter, Route, Routes } = await import('react-router-dom');
const server = await createServer({
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
});
const { api, persistAlunoSession, clearAlunoSession } = await server.ssrLoadModule('/src/api/client.js');
const { default: LojinhaPage } = await server.ssrLoadModule('/src/pages/aluno/LojinhaPage.jsx');
const { default: AlunoLayout } = await server.ssrLoadModule('/src/pages/aluno/AlunoLayout.jsx');
const originais = { ...api };
const resgate = {
  id: 'resgate-1', nome: 'Caneca', custoXp: 10,
  criadoEm: '2026-11-27T12:00:00Z', situacao: 'aguardando_entrega', codigo: 'RETIRADA123',
};
let raiz;
let erros;

beforeEach(() => {
  Object.assign(api, originais, {
    lojinhaAluno: async () => [],
    saldoLojinhaAluno: async () => ({ saldo: 40 }),
    historicoLojinhaAluno: async () => [resgate],
  });
  persistAlunoSession({ accessToken: 'jwt-aluno', email: 'aluno@example.test' });
  document.body.innerHTML = '<div id="root"></div>';
  erros = [];
  raiz = createRoot(document.getElementById('root'), { onUncaughtError: (erro) => erros.push(erro) });
});

afterEach(async () => {
  await act(async () => raiz.unmount());
  clearAlunoSession();
  assert.deepEqual(erros, [], 'montagem e desmontagem não devem lançar erros');
});

after(async () => {
  await server.close();
  await navegador.happyDOM.close();
});

async function montar(elemento = h(LojinhaPage)) {
  await act(async () => raiz.render(h(StrictMode, null, elemento)));
}

function botao(texto) {
  const encontrado = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === texto);
  assert.ok(encontrado, `botão ${texto} deve estar acessível`);
  return encontrado;
}

test('a lojinha monta em StrictMode e pode ser desmontada sem erro', async () => {
  await montar();
  assert.match(document.body.textContent, /Nenhuma recompensa disponível/);
});

test('fim da participação abre os resgates e preserva saldo e código de retirada', async () => {
  api.lojinhaAluno = async () => {
    throw Object.assign(new Error('Sem participação ativa.'), { status: 403, motivo: 'sem-participacao' });
  };
  await montar();
  assert.equal(botao('Meus resgates').getAttribute('aria-current'), 'page');
  assert.match(document.body.textContent, /RETIRADA123/);
  assert.match(document.body.textContent, /Aguardando retirada/);
  assert.ok(document.querySelector('[aria-label="Saldo: 40 moedas"]'));
  await act(async () => botao('Recompensas').click());
  assert.match(document.body.textContent, /Consulte seus resgates anteriores/);
  assert.doesNotMatch(document.body.textContent, /Ver detalhes/);
});

test('falha do catálogo não impede abrir o histórico', async () => {
  api.lojinhaAluno = async () => { throw new Error('Catálogo indisponível.'); };
  await montar();
  assert.match(document.body.textContent, /Catálogo indisponível/);
  await act(async () => botao('Meus resgates').click());
  assert.match(document.body.textContent, /RETIRADA123/);
  assert.doesNotMatch(document.body.textContent, /Catálogo indisponível/);
  await act(async () => botao('Recompensas').click());
  assert.match(document.body.textContent, /Catálogo indisponível/);
});

test('falha do histórico permite nova tentativa sem recarregar o catálogo', async () => {
  let consultas = 0;
  api.historicoLojinhaAluno = async () => {
    if (++consultas === 1) throw new Error('Histórico indisponível.');
    return [resgate];
  };
  await montar();
  await act(async () => botao('Meus resgates').click());
  assert.match(document.body.textContent, /Histórico indisponível/);
  await act(async () => botao('Tentar carregar meus resgates novamente').click());
  assert.match(document.body.textContent, /RETIRADA123/);
  assert.doesNotMatch(document.body.textContent, /Histórico indisponível/);
});

test('menu mantém acesso à lojinha para participação concluída', async () => {
  Object.assign(api, {
    perfilAluno: async () => ({ nome: 'Ana', curso: 'SI', periodo: 2, interesses: [] }),
    programasAluno: async () => [{ codigo: '2026/2', atual: true }],
    permissoesFeed: async () => ({ podeLer: false }),
    situacao: async () => ({ situacao: 'concluido' }),
    qaGamificacaoAcesso: async () => { throw new Error('Sem acesso a QA.'); },
    fotoAluno: async () => ({ url: null }),
    avisos: async () => [],
    notificacoes: async () => ({ itens: [] }),
    progressoAluno: async () => ({}),
  });
  await montar(h(MemoryRouter, { initialEntries: ['/aluno/lojinha'] },
    h(Routes, null, h(Route, { path: '/aluno', element: h(AlunoLayout) },
      h(Route, { path: 'lojinha', element: h('p', null, 'Histórico disponível') })))));
  assert.match(document.body.textContent, /Histórico disponível/);
  assert.ok(document.querySelector('nav a[href="/aluno/lojinha"]'));
});
