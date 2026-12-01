import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const server = await createServer({
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: "custom",
});
after(() => server.close());
const modulo = await server.ssrLoadModule(
  "/src/components/PerguntasAdicionais.jsx",
);
const { PerguntaEditor, criarPreviaFormulario, PreviaFormulario } = await server.ssrLoadModule(
  "/src/pages/coordenacao/FormulariosPage.jsx",
);
const { default: RevisaoStep } = await server.ssrLoadModule(
  "/src/pages/cadastro/RevisaoStep.jsx",
);

test("criação distingue tipos comuns e os três tipos do catálogo", () => {
  assert.deepEqual(
    modulo.TIPOS_PERGUNTA.map((p) => p.valor),
    [
      "texto_curto",
      "texto_longo",
      "checklist",
      "dropdown",
      "sim_nao",
      "escolha_unica",
      "multipla_escolha",
    ],
  );
  const html = renderToStaticMarkup(
    React.createElement(PerguntaEditor, {
      pergunta: {
        id: "nova",
        enunciado: "Pergunta",
        tipo: "texto_curto",
        opcoes: [],
        obrigatoria: false,
      },
      indice: 0,
      total: 1,
    }),
  );
  assert.doesNotMatch(
    html,
    /Envio de arquivo|value="upload"|value="file"|value="attachment"/,
  );
});

for (const tipo of ["upload", "file", "attachment", "outro"]) {
  test(`legado ${tipo} exibe erro e não é respondível, mesmo opcional/preenchido`, () => {
    const pergunta = {
      id: "antiga",
      enunciado: "Pergunta antiga",
      tipo,
      obrigatoria: false,
      opcoes: [],
    };
    assert.equal(modulo.formularioSuportado([pergunta]), false);
    assert.deepEqual(
      modulo.validarExtras([pergunta], { antiga: "arquivo.pdf" }),
      { antiga: true },
    );
    assert.throws(() => modulo.limparExtras([pergunta], {}), /não suportado/);
    const html = renderToStaticMarkup(
      React.createElement(modulo.default, { perguntas: [pergunta] }),
    );
    assert.match(html, /role="alert"/);
    assert.match(html, /não suportado/);
    assert.doesNotMatch(html, /<input|<textarea|<select|em breve/);
    const revisao = renderToStaticMarkup(
      React.createElement(RevisaoStep, { perguntas: [pergunta] }),
    );
    assert.match(revisao, /role="alert"/);
    const admin = renderToStaticMarkup(
      React.createElement(PerguntaEditor, { pergunta, indice: 0, total: 1 }),
    );
    assert.match(admin, /Tipo não suportado/);
    assert.match(admin, new RegExp(`value="${tipo}" disabled`));
    assert.equal(pergunta.tipo, tipo);
  });
}

test("texto e escolhas válidos continuam renderizando e validando obrigatoriedade", () => {
  for (const tipo of ["texto_curto", "texto_longo", "dropdown", "checklist"]) {
    const perguntas = [
      {
        id: "p",
        enunciado: "Pergunta",
        tipo,
        obrigatoria: true,
        opcoes: ["Sim"],
      },
    ];
    assert.deepEqual(modulo.validarExtras(perguntas, {}), { p: true });
    const respostas = { p: tipo === "checklist" ? ["Sim"] : "Sim" };
    assert.deepEqual(modulo.validarExtras(perguntas, respostas), {});
    assert.deepEqual(modulo.limparExtras(perguntas, respostas), respostas);
    const html = renderToStaticMarkup(
      React.createElement(modulo.default, { perguntas, valores: respostas }),
    );
    assert.doesNotMatch(html, /não suportado|em breve|type="file"/);
  }
});

const perguntasPrevia = [
  { id: 'dificuldade', enunciado: 'Qual sua maior dificuldade?', tipo: 'texto_curto', obrigatoria: true, opcoes: [] },
  { id: 'expectativas', enunciado: 'Quais são suas expectativas de apoio?', tipo: 'texto_longo', obrigatoria: true, opcoes: [] },
  { id: 'apoios', enunciado: 'Escolha uma ou mais opções', tipo: 'checklist', obrigatoria: false, opcoes: ['Apoio acadêmico', 'Orientação de carreira'] },
  { id: 'area', enunciado: 'Áreas que você precisa de apoio', tipo: 'dropdown', obrigatoria: false, opcoes: ['Acadêmico', 'Carreira'] },
  { id: 'matching', enunciado: 'Quais áreas de apoio são relevantes para você?', tipo: 'multipla_escolha', obrigatoria: false, opcoes: [], criterioId: 1, criterioVersao: 1, alternativas: [{ id: 'academico', rotulo: 'Acadêmico' }] },
];

function prepararPrevia(parcial = {}) {
  return criarPreviaFormulario({
    tipo: 'apadrinhado', programa: '2027/2',
    formulario: { status: 'rascunho', versao: 0 },
    rascunho: { publicado: false, perguntas: perguntasPrevia },
    editavel: false, sujo: false, ...parcial,
  });
}

test('prévia de rascunho em ciclo somente leitura simula publicação das mesmas cinco perguntas', () => {
  const previa = prepararPrevia();
  const html = renderToStaticMarkup(React.createElement(PreviaFormulario, { previa }));
  assert.match(html, /cadastro de apadrinhados/);
  assert.match(html, /Programa 2027\/2/);
  assert.match(html, /5 perguntas/);
  assert.equal((html.match(/class="extra-label"/g) || []).length, 5);
  let posicao = -1;
  for (const pergunta of perguntasPrevia) {
    const proxima = html.indexOf(pergunta.enunciado);
    assert.ok(proxima > posicao, `${pergunta.id} mantém a ordem do editor`);
    posicao = proxima;
  }
  assert.match(html, /Apoio acadêmico/);
  assert.match(html, /Orientação de carreira/);
  assert.doesNotMatch(html, /Rascunho:|depois de publicar e salvar/);
});

test('a prévia fixa ciclo, público, perguntas e alternativas do editor ao abrir', () => {
  const rascunho = structuredClone({ publicado: true, perguntas: perguntasPrevia });
  rascunho.perguntas[0].enunciado = 'Título alterado sem salvar';
  const previa = prepararPrevia({ programa: '2026/2', editavel: true, sujo: true, rascunho });
  rascunho.perguntas.splice(0, 4);
  rascunho.perguntas[0].alternativas[0].rotulo = 'Outra alternativa';
  assert.equal(previa.programa, '2026/2');
  assert.equal(previa.tipo, 'apadrinhado');
  assert.equal(previa.perguntas.length, 5);
  assert.equal(previa.perguntas[0].enunciado, 'Título alterado sem salvar');
  assert.equal(previa.perguntas[4].alternativas[0].rotulo, 'Acadêmico');
});

test('a prévia segue a mesma lógica condicional do formulário publicado', () => {
  const perguntas = structuredClone(perguntasPrevia);
  for (const pergunta of perguntas.slice(1)) {
    pergunta.visivelSe = { perguntaId: 'dificuldade', operador: 'igual', valor: 'Sim' };
  }
  const previa = prepararPrevia({ rascunho: { publicado: false, perguntas } });
  const html = renderToStaticMarkup(React.createElement(PreviaFormulario, { previa }));
  assert.match(html, /1 de 5 perguntas visíveis/);
  assert.equal((html.match(/class="extra-label"/g) || []).length, 1);
  const respondido = renderToStaticMarkup(React.createElement(modulo.default, { perguntas: previa.perguntas, valores: { dificuldade: 'Sim' } }));
  assert.equal((respondido.match(/class="extra-label"/g) || []).length, 5);
});

test('pergunta sem enunciado não é excluída silenciosamente da prévia', () => {
  const perguntas = structuredClone(perguntasPrevia);
  perguntas[2].enunciado = '';
  const previa = prepararPrevia({ rascunho: { publicado: true, perguntas } });
  const html = renderToStaticMarkup(React.createElement(PreviaFormulario, { previa }));
  assert.match(html, /5 perguntas/);
  assert.match(html, /A pergunta 3 precisa de um enunciado/);
  assert.match(html, /role="alert"/);
  assert.doesNotMatch(html, /class="extra-label"/);
});
