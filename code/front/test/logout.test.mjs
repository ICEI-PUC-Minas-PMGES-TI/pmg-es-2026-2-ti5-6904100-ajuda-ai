import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const storage = new Map();
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key),
};
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const client = await server.ssrLoadModule('/src/api/client.js');
const fetchOriginal = globalThis.fetch;
after(() => server.close());
afterEach(() => {
  globalThis.fetch = fetchOriginal;
  client.clearAlunoSession(); client.clearSession(); storage.clear();
});
const aluno = (token = 'jwt-aluno', email = 'aluno@example.test', expiresIn = 3600) =>
  client.persistAlunoSession({ accessToken: token, usuario: { nome: 'Aluno', email }, expiresIn });
const coord = () => client.persistSession({ accessToken: 'jwt-coord', usuario: { perfil: 'coordenador' } });

test('logout do aluno usa seu JWT, aguarda confirmação e preserva a sessão da coordenação', async () => {
  aluno(); coord(); let concluir;
  globalThis.fetch = (url, options) => {
    assert.ok(url.endsWith('/auth/logout')); assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer jwt-aluno');
    return new Promise(resolve => { concluir = resolve; });
  };
  const operacao = client.encerrarSessaoAluno();
  assert.equal(client.getAlunoSession().accessToken, 'jwt-aluno');
  concluir(Response.json({ encerrada: true })); await operacao;
  assert.equal(client.getAlunoSession(), null); assert.equal(client.getStoredToken(), 'jwt-coord');
});

test('logout da coordenação preserva a sessão independente do aluno', async () => {
  aluno(); coord();
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer jwt-coord');
    return Response.json({ encerrada: true });
  };
  await client.encerrarSessaoCoordenacao();
  assert.equal(client.getStoredToken(), null); assert.equal(client.getAlunoSession().accessToken, 'jwt-aluno');
});

for (const status of [500, 503]) {
  test(`erro ${status} no logout mantém a sessão para tentar novamente`, async () => {
    aluno(); globalThis.fetch = async () => Response.json({ message: 'Indisponível' }, { status });
    await assert.rejects(client.encerrarSessaoAluno());
    assert.equal(client.getAlunoSession().accessToken, 'jwt-aluno');
  });
}

test('falha de rede não é apresentada como sessão encerrada', async () => {
  coord(); globalThis.fetch = async () => { throw new TypeError('offline'); };
  await assert.rejects(client.encerrarSessaoCoordenacao());
  assert.equal(client.getStoredToken(), 'jwt-coord');
});

test('resposta 200 sem confirmação não limpa uma sessão ainda utilizável', async () => {
  aluno(); globalThis.fetch = async () => Response.json({});
  await assert.rejects(client.encerrarSessaoAluno(), /não confirmou/);
  assert.equal(client.getAlunoSession().accessToken, 'jwt-aluno');
});

test('401 já sem acesso permite limpar uma sessão inválida', async () => {
  aluno(); globalThis.fetch = async () => Response.json({ message: 'Expirou' }, { status: 401 });
  await client.encerrarSessaoAluno(); assert.equal(client.getAlunoSession(), null);
});

test('onboarding também é encerrado no servidor', async () => {
  client.persistAlunoSession({ onboardingToken: 'jwt-onboarding', email: 'novo@example.test' });
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer jwt-onboarding');
    return Response.json({ encerrada: true });
  };
  await client.encerrarSessaoAluno(); assert.equal(client.getAlunoSession(), null);
});

test('token na margem de expiração ainda é enviado para revogação', async () => {
  aluno('jwt-quase-expirado', 'aluno@example.test', 30);
  assert.equal(client.getAlunoSession(), null);
  let enviado = false;
  globalThis.fetch = async (_url, options) => {
    enviado = true; assert.equal(options.headers.Authorization, 'Bearer jwt-quase-expirado');
    return Response.json({ encerrada: true });
  };
  await client.encerrarSessaoAluno(); assert.equal(enviado, true);
});

test('confirmação atrasada de logout não apaga outro login', async () => {
  aluno(); let concluir;
  globalThis.fetch = () => new Promise(resolve => { concluir = resolve; });
  const operacao = client.encerrarSessaoAluno();
  aluno('jwt-novo', 'outra@example.test');
  concluir(Response.json({ encerrada: true })); await operacao;
  assert.equal(client.getAlunoSession().accessToken, 'jwt-novo');
});

test('troca de conta em outra aba não é apagada pelo logout antigo', async () => {
  aluno(); let concluir;
  globalThis.fetch = () => new Promise(resolve => { concluir = resolve; });
  const operacao = client.encerrarSessaoAluno();
  storage.set('ajudaai.aluno.token', JSON.stringify({ accessToken: 'jwt-outra-aba', email: 'outra@example.test', expiraEm: Date.now() + 3600000 }));
  concluir(Response.json({ encerrada: true })); await operacao;
  assert.equal(client.getAlunoSession().accessToken, 'jwt-outra-aba');
});

test('sem sessão não envia logout usando um token de outra conta', async () => {
  coord(); globalThis.fetch = async () => assert.fail('Não deveria usar o JWT da coordenação');
  await client.encerrarSessaoAluno(); assert.equal(client.getStoredToken(), 'jwt-coord');
});
