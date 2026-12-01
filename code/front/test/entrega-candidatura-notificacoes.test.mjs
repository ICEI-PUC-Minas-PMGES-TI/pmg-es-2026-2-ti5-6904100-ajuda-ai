import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { Window } from "happy-dom";
import { createServer } from "vite";
const navegador = new Window({
  url: "http://localhost/aluno/candidatura/editar",
});
for (const nome of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "Node",
  "localStorage",
  "Event",
])
  Object.defineProperty(globalThis, nome, {
    configurable: true,
    value: navegador[nome],
  });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, createElement: h, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter, Routes, Route, Outlet } =
  await import("react-router-dom");
const server = await createServer({
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: "custom",
});
const { api, persistAlunoSession, clearAlunoSession } =
  await server.ssrLoadModule("/src/api/client.js");
const { default: Editor } = await server.ssrLoadModule(
  "/src/pages/aluno/EditarCandidaturaPage.jsx",
);
const { default: Atividade } = await server.ssrLoadModule(
  "/src/pages/aluno/AtividadeNotificadaPage.jsx",
);
const originais = { ...api };
const id = "4a3b2c1d-0e9f-4876-a5b4-c3d2e1f0a9b8";
let raiz, dados, chamadas;
function candidatura() {
  return {
    tipo: "padrinho",
    versao: 1,
    podeEditar: true,
    perguntas: [],
    requisitos: [],
    registro: {
      respostas: {
        nome: "Ana",
        curso: "SI",
        periodo: 3,
        genero: "Feminino",
        motivacao: "Apoiar novos alunos.",
        areas: ["Projetos"],
        disponibilidade: ["Noite"],
        bolsistaProuni: false,
        deOutraCidade: false,
      },
    },
  };
}
beforeEach(() => {
  dados = candidatura();
  chamadas = [];
  Object.assign(api, originais, {
    edicaoCandidatura: async () => dados,
    editarCandidatura: async (programa, versao, respostas) => {
      chamadas.push({ programa, versao, respostas });
      return {
        ...dados,
        versao: 2,
        registro: {
          respostas: {
            ...respostas,
            _servidor: {
              edicoes: [
                {
                  versao: 1,
                  em: "2026-12-01T12:00:00Z",
                  por: "ana@pucminas.edu.br",
                  respostas: dados.registro.respostas,
                },
              ],
            },
          },
        },
      };
    },
  });
  persistAlunoSession({ accessToken: "jwt", email: "ana@pucminas.edu.br" });
  document.body.innerHTML = '<div id="root"></div>';
  raiz = createRoot(document.getElementById("root"));
});
afterEach(async () => {
  await act(async () => raiz.unmount());
  clearAlunoSession();
});
after(async () => {
  await server.close();
  await navegador.happyDOM.close();
});
async function montar(
  elemento = h(Editor),
  path = "/aluno/candidatura/editar",
) {
  const ctx = {
    email: "ana@pucminas.edu.br",
    programa: "2026/2",
    recarregar: async () => {},
  };
  await act(async () =>
    raiz.render(
      h(
        StrictMode,
        null,
        h(
          MemoryRouter,
          { initialEntries: [path] },
          h(
            Routes,
            null,
            h(
              Route,
              { path: "/aluno", element: h(Outlet, { context: ctx }) },
              h(Route, { path: "*", element: elemento }),
            ),
          ),
        ),
      ),
    ),
  );
}
async function enviar() {
  await act(async () =>
    document
      .querySelector("form")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
}
test("edição exige confirmação e envia somente a candidatura do programa selecionado", async () => {
  await montar();
  const input = [...document.querySelectorAll("label")]
    .find((l) => l.textContent.includes("Sou bolsista ProUni"))
    .querySelector("input");
  await act(async () => input.click());
  await enviar();
  assert.equal(chamadas.length, 0);
  assert.match(document.body.textContent, /Confirme o envio/);
  await enviar();
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].programa, "2026/2");
  assert.equal(chamadas[0].versao, 1);
  assert.equal(chamadas[0].respostas.bolsistaProuni, true);
  assert.match(document.body.textContent, /Versão 1 — substituída/);
  assert.match(document.body.textContent, /Respostas salvas/);
});
test("candidatura bloqueada mostra respostas e histórico sem oferecer salvamento", async () => {
  dados.podeEditar = false;
  dados.motivoBloqueio = "Programa histórico encerrado.";
  await montar();
  assert.equal(document.querySelector("fieldset").disabled, true);
  assert.match(document.body.textContent, /Programa histórico encerrado/);
  assert.doesNotMatch(document.body.textContent, /Revisar alterações/);
});
test("conflito de versão mantém o rascunho e permite recarregar", async () => {
  api.editarCandidatura = async () => {
    throw Object.assign(
      new Error("A candidatura mudou. Recarregue antes de salvar."),
      { status: 409 },
    );
  };
  await montar();
  await enviar();
  await enviar();
  assert.match(document.body.textContent, /A candidatura mudou/);
  assert.ok(document.querySelector("form"));
});
test("destino de outro usuário negado pela API não mostra detalhes", async () => {
  api.encontroAluno = async () => {
    throw Object.assign(new Error("Não encontrado"), { status: 404 });
  };
  await montar(h(Atividade, { tipo: "encontro" }), `/aluno/encontros/${id}`);
  assert.match(document.body.textContent, /não está disponível para sua conta/);
  assert.doesNotMatch(document.body.textContent, /Organizador:/);
});
test("missão que não está na lista autorizada não abre outra missão", async () => {
  api.missoesAluno = async () => ({
    ciclo: "2026/2",
    missoes: [
      {
        id: "outra",
        titulo: "Outra missão",
        descricao: "Dados de outro destino",
      },
    ],
  });
  await act(async () =>
    raiz.render(
      h(
        MemoryRouter,
        { initialEntries: [`/aluno/missoes/${id}`] },
        h(
          Routes,
          null,
          h(
            Route,
            {
              path: "/aluno",
              element: h(Outlet, {
                context: { programa: "2026/2", email: "ana" },
              }),
            },
            h(Route, {
              path: "missoes/:id",
              element: h(Atividade, { tipo: "missao" }),
            }),
          ),
        ),
      ),
    ),
  );
  assert.match(document.body.textContent, /Missão indisponível/);
  assert.doesNotMatch(document.body.textContent, /Dados de outro destino/);
});
test("programa diferente impede mostrar dados da atividade", async () => {
  api.missoesAluno = async () => ({
    ciclo: "2026/1",
    missoes: [{ titulo: "Missão anterior" }],
  });
  await montar(
    h(Atividade, { tipo: "missao" }),
    "/aluno/missoes?ciclo=2026%2F2",
  );
  assert.match(
    document.body.textContent,
    /não pertence ao programa selecionado/,
  );
  assert.doesNotMatch(document.body.textContent, /Missão anterior/);
});
