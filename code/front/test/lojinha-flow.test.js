import assert from 'node:assert/strict';
import test from 'node:test';
import {
  criarControleDetalhe,
  criarOperacaoResgate,
  erroRejeicaoDefinitiva,
  resgateRecuperado,
} from '../src/pages/aluno/lojinhaFlow.js';

class ArmazenamentoMemoria {
  valores = new Map();

  getItem(chave) {
    return this.valores.get(chave) ?? null;
  }

  setItem(chave, valor) {
    this.valores.set(chave, valor);
  }

  removeItem(chave) {
    this.valores.delete(chave);
  }
}

function deferred() {
  let resolve;
  const promise = new Promise((resolver) => {
    resolve = resolver;
  });
  return { promise, resolve };
}

test('retry após resposta perdida e remontagem reaproveita a chave até confirmar sucesso', async () => {
  const storage = new ArmazenamentoMemoria();
  let sequencia = 0;
  let debitos = 0;
  const resgates = new Map();
  const criarOperacao = () =>
    criarOperacaoResgate({
      storage,
      criarChave: () => `chave-${++sequencia}`,
    });

  async function backend(chave) {
    if (resgates.has(chave)) return resgates.get(chave);
    debitos += 1;
    const resultado = { codigo: 'ABCD' };
    resgates.set(chave, resultado);
    return resultado;
  }

  const paginaInicial = criarOperacao();
  const primeiraChave = await paginaInicial.chavePara(
    'aluno@example.test',
    'recompensa-a',
  );
  await assert.rejects(
    (async () => {
      await backend(primeiraChave);
      throw Object.assign(new Error('timeout após o commit'), { status: 0 });
    })(),
    /timeout/,
  );
  assert.equal(erroRejeicaoDefinitiva({ status: 0 }), false);

  const paginaRemontada = criarOperacao();
  const chaveRepetida = await paginaRemontada.chavePara(
    'aluno@example.test',
    'recompensa-a',
  );
  assert.equal(chaveRepetida, primeiraChave);
  assert.deepEqual(await backend(chaveRepetida), { codigo: 'ABCD' });
  assert.equal(debitos, 1);

  await paginaRemontada.limpar(
    'aluno@example.test',
    'recompensa-a',
    chaveRepetida,
  );
  const novaOperacao = await criarOperacao().chavePara(
    'aluno@example.test',
    'recompensa-a',
  );
  assert.notEqual(novaOperacao, primeiraChave);
});

test('chaves pendentes são isoladas por conta e por recompensa', async () => {
  const storage = new ArmazenamentoMemoria();
  let sequencia = 0;
  const operacao = criarOperacaoResgate({
    storage,
    criarChave: () => `chave-${++sequencia}`,
  });

  const chaveA = await operacao.chavePara('aluno-a@example.test', 'item');
  const chaveB = await operacao.chavePara('aluno-b@example.test', 'item');
  const chaveOutroItem = await operacao.chavePara(
    'aluno-a@example.test',
    'outro-item',
  );

  assert.notEqual(chaveA, chaveB);
  assert.notEqual(chaveA, chaveOutroItem);
  assert.equal(
    await operacao.chavePara('aluno-a@example.test', 'item'),
    chaveA,
  );
});

test('requisições concorrentes pela mesma operação recebem a mesma chave', async () => {
  const operacao = criarOperacaoResgate({
    storage: new ArmazenamentoMemoria(),
    criarChave: () => 'chave-unica',
  });

  assert.deepEqual(
    await Promise.all([
      operacao.chavePara('aluno@example.test', 'item'),
      operacao.chavePara('aluno@example.test', 'item'),
    ]),
    ['chave-unica', 'chave-unica'],
  );
});

test('erro definitivo permite nova operação; resultado desconhecido mantém a chave', async () => {
  const storage = new ArmazenamentoMemoria();
  let sequencia = 0;
  const operacao = criarOperacaoResgate({
    storage,
    criarChave: () => `chave-${++sequencia}`,
  });
  const desconhecida = await operacao.chavePara('aluno@example.test', 'item');

  assert.equal(erroRejeicaoDefinitiva({ status: 0 }), false);
  assert.equal(erroRejeicaoDefinitiva({ status: 500 }), false);
  assert.equal(
    await operacao.chavePara('aluno@example.test', 'item'),
    desconhecida,
  );

  assert.equal(erroRejeicaoDefinitiva({ status: 422 }), true);
  await operacao.limpar('aluno@example.test', 'item', desconhecida);
  assert.notEqual(
    await operacao.chavePara('aluno@example.test', 'item'),
    desconhecida,
  );
});

test('resposta tardia de A não substitui B após fechar e reabrir detalhes', async () => {
  const controle = criarControleDetalhe();
  let exibida;
  const respostaA = deferred();
  const respostaB = deferred();

  async function carregar(id, resposta) {
    const consulta = controle.iniciar();
    const valor = await resposta.promise;
    if (controle.estaAtual(consulta)) exibida = { id, ...valor };
  }

  const pendenteA = carregar('a', respostaA);
  controle.invalidar();
  const pendenteB = carregar('b', respostaB);
  respostaB.resolve({ nome: 'Recompensa B' });
  await pendenteB;
  respostaA.resolve({ nome: 'Recompensa A' });
  await pendenteA;

  assert.deepEqual(exibida, { id: 'b', nome: 'Recompensa B' });
});

test('resgate devolvido pela chave antiga é identificado como recuperado', () => {
  const agora = Date.parse('2026-12-01T12:00:00Z');
  assert.equal(resgateRecuperado({ criadoEm: '2026-11-24T09:00:00Z' }, agora), true);
  assert.equal(resgateRecuperado({ criadoEm: '2026-12-01T11:59:30Z' }, agora), false);
  assert.equal(resgateRecuperado({ criadoEm: '2026-12-01T12:02:00Z' }, agora), false);
  assert.equal(resgateRecuperado({}, agora), false);
});

test('sem Web Locks o resgate é recusado antes de gerar ou gravar uma chave', async () => {
  const storage = new ArmazenamentoMemoria();
  let chavesCriadas = 0;
  const operacao = criarOperacaoResgate({
    storage,
    locks: null,
    criarChave: () => `chave-${++chavesCriadas}`,
  });

  await assert.rejects(
    operacao.chavePara('aluno@example.test', 'item'),
    /proteger o resgate contra envios duplicados entre abas/,
  );
  assert.equal(chavesCriadas, 0);
  assert.equal(storage.getItem('ajudaai.lojinha.resgates-pendentes.v1'), null);
});

test('duas abas com Web Locks compartilham a mesma chave pendente', async () => {
  const storage = new ArmazenamentoMemoria();
  let sequencia = 0;
  const criarChave = () => `chave-${++sequencia}`;
  const abaA = criarOperacaoResgate({ storage, criarChave });
  const abaB = criarOperacaoResgate({ storage, criarChave });

  const [chaveA, chaveB] = await Promise.all([
    abaA.chavePara('aluno@example.test', 'item'),
    abaB.chavePara('aluno@example.test', 'item'),
  ]);

  assert.equal(chaveA, chaveB);
  assert.equal(sequencia, 1);
});
