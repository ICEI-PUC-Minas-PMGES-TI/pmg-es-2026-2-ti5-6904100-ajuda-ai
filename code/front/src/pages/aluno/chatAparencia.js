import { useSyncExternalStore } from "react";

/** Cores que a pessoa escolhe para as próprias mensagens (iguais ao app). */
export const CORES_CHAT = [
  { id: 0, nome: "Roxo", cor: "#420594" },
  { id: 1, nome: "Lavanda", cor: "#7c4ddb" },
  { id: 2, nome: "Azul", cor: "#2563eb" },
  { id: 3, nome: "Verde", cor: "#15803d" },
  { id: 4, nome: "Rosa", cor: "#db2777" },
  { id: 5, nome: "Laranja", cor: "#ea580c" },
];
export const FUNDOS_CHAT = [
  { id: "claro", nome: "Claro" },
  { id: "lilas", nome: "Lilás" },
  { id: "degrade", nome: "Degradê" },
  { id: "pontilhado", nome: "Pontilhado" },
];
export const TAMANHOS_CHAT = [
  { id: "pequeno", nome: "Pequeno", fonte: "14px" },
  { id: "medio", nome: "Médio", fonte: "15.5px" },
  { id: "grande", nome: "Grande", fonte: "17.5px" },
];
export const TEMAS_CHAT = [
  { id: "sistema", nome: "Sistema" },
  { id: "claro", nome: "Claro" },
  { id: "escuro", nome: "Escuro" },
];

export const APARENCIA_PADRAO = Object.freeze({
  cor: 0,
  fundo: "lilas",
  tamanho: "medio",
  tema: "claro",
});
const CHAVE = "ajudaai.chat.aparencia.v1";

/** Normaliza o que veio do armazenamento: valores inválidos caem no padrão. */
export function normalizarAparencia(valor) {
  const v = valor && typeof valor === "object" ? valor : {};
  const valido = (lista, id, padrao) =>
    lista.some((item) => item.id === id) ? id : padrao;
  return {
    cor: valido(CORES_CHAT, Number(v.cor), APARENCIA_PADRAO.cor),
    fundo: valido(FUNDOS_CHAT, v.fundo, APARENCIA_PADRAO.fundo),
    tamanho: valido(TAMANHOS_CHAT, v.tamanho, APARENCIA_PADRAO.tamanho),
    tema: valido(TEMAS_CHAT, v.tema, APARENCIA_PADRAO.tema),
  };
}

function ler() {
  try {
    const texto = globalThis.localStorage?.getItem(CHAVE);
    return normalizarAparencia(texto ? JSON.parse(texto) : null);
  } catch {
    return { ...APARENCIA_PADRAO };
  }
}

let atual = null;
const ouvintes = new Set();

export function aparenciaChat() {
  atual ??= ler();
  return atual;
}

/** Salva no navegador (preferência só deste aparelho) e avisa as telas. */
export function salvarAparenciaChat(parcial) {
  atual = normalizarAparencia({ ...aparenciaChat(), ...parcial });
  try {
    globalThis.localStorage?.setItem(CHAVE, JSON.stringify(atual));
  } catch {
    // Sem armazenamento a escolha vale só nesta aba.
  }
  for (const ouvinte of ouvintes) ouvinte();
}

function assinar(ouvinte) {
  ouvintes.add(ouvinte);
  return () => ouvintes.delete(ouvinte);
}

export function useAparenciaChat() {
  return useSyncExternalStore(assinar, aparenciaChat, () => APARENCIA_PADRAO);
}

/** "escuro" ou "claro", resolvendo "sistema" pelo modo do navegador. */
export function temaEfetivo(aparencia, prefereEscuro) {
  if (aparencia.tema === "sistema") {
    const escuro =
      prefereEscuro ??
      globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches;
    return escuro ? "escuro" : "claro";
  }
  return aparencia.tema;
}

/** Atributos e variáveis CSS que aplicam a aparência na página do chat. */
export function atributosAparencia(aparencia, prefereEscuro) {
  return {
    "data-chat-tema": temaEfetivo(aparencia, prefereEscuro),
    "data-chat-fundo": aparencia.fundo,
    style: {
      "--chat-minha": CORES_CHAT[aparencia.cor]?.cor ?? CORES_CHAT[0].cor,
      "--chat-fonte":
        TAMANHOS_CHAT.find((t) => t.id === aparencia.tamanho)?.fonte ??
        "15.5px",
    },
  };
}
