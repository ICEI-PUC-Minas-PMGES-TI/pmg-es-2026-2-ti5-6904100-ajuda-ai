import assert from "node:assert/strict";
import { test } from "node:test";
import {
  diaMensagem,
  iniciaisDeNome,
  nomeExibicao,
  quandoMensagem,
  tituloConversa,
} from "../src/pages/aluno/chatDados.js";
import {
  APARENCIA_PADRAO,
  atributosAparencia,
  normalizarAparencia,
  temaEfetivo,
} from "../src/pages/aluno/chatAparencia.js";

test("nome legível a partir do e-mail das contas sem nome", () => {
  assert.equal(nomeExibicao("demo.mariana.lopes@pucminas.edu.br"), "Mariana Lopes");
  assert.equal(nomeExibicao("Padrinho João"), "Padrinho João");
  assert.equal(iniciaisDeNome("Mariana Lopes"), "ML");
});

test("título da conversa usa nome legível e o padrinho nos grupos automáticos", () => {
  const participantes = [
    { participacaoId: 1, nome: "demo.rafael.souza@pucminas.edu.br", papel: "padrinho" },
    { participacaoId: 2, nome: "Sofia Martins", papel: "apadrinhado" },
  ];
  assert.equal(
    tituloConversa({ tipo: "coletivo", titulo: "Grupo-31", participantes }),
    "Grupo de Rafael Souza",
  );
  assert.equal(
    tituloConversa({ tipo: "coletivo", titulo: "Grupo de Ana", participantes }),
    "Grupo de Ana",
  );
  assert.equal(
    tituloConversa({ tipo: "privado", minhaParticipacaoId: 2, participantes }),
    "Rafael Souza",
  );
});

test("separador de dia e horário da lista", () => {
  const agora = new Date(2026, 11, 1, 15, 0);
  assert.equal(diaMensagem(new Date(2026, 11, 1, 9, 0), agora), "Hoje");
  assert.equal(diaMensagem(new Date(2026, 10, 30, 9, 0), agora), "Ontem");
  assert.equal(diaMensagem(new Date(2026, 10, 2, 9, 0), agora), "02/11/2026");
  assert.match(quandoMensagem(new Date(2026, 11, 1, 9, 5), agora), /09:05/);
  assert.equal(diaMensagem(null, agora), "");
});

test("aparência inválida cai no padrão e o tema do sistema é resolvido", () => {
  assert.deepEqual(normalizarAparencia({ cor: 99, fundo: "x", tema: "neon" }), APARENCIA_PADRAO);
  const escolhida = normalizarAparencia({ cor: 3, fundo: "pontilhado", tamanho: "grande", tema: "sistema" });
  assert.equal(temaEfetivo(escolhida, true), "escuro");
  assert.equal(temaEfetivo(escolhida, false), "claro");
  const atributos = atributosAparencia(escolhida, true);
  assert.equal(atributos["data-chat-tema"], "escuro");
  assert.equal(atributos["data-chat-fundo"], "pontilhado");
  assert.equal(atributos.style["--chat-minha"], "#15803d");
  assert.equal(atributos.style["--chat-fonte"], "17.5px");
});
