const ordem = { enviada: 0, entregue: 1, lida: 2 };

export function novoIdClienteChat(cripto = globalThis.crypto) {
  if (typeof cripto?.randomUUID === "function") return cripto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof cripto?.getRandomValues === "function") {
    cripto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++)
      bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function mesmosBytesImagemChat(anteriores, atuais) {
  return (
    anteriores?.length === atuais.length &&
    atuais.every((byte, indice) => byte === anteriores[indice])
  );
}

export function mesclarMensagens(atuais, novas) {
  const porId = new Map(atuais.map((m) => [m.id, m]));
  for (const nova of novas) {
    const anterior = porId.get(nova.id);
    const estado =
      anterior && (ordem[anterior.estado] ?? 0) > (ordem[nova.estado] ?? 0)
        ? anterior.estado
        : nova.estado;
    const recibos =
      anterior?.recibos || nova.recibos
        ? {
            ...anterior?.recibos,
            ...nova.recibos,
            lidas: Math.max(
              anterior?.recibos?.lidas || 0,
              nova.recibos?.lidas || 0,
            ),
            entregues: Math.max(
              anterior?.recibos?.entregues || 0,
              nova.recibos?.entregues || 0,
            ),
          }
        : undefined;
    porId.set(nova.id, {
      ...anterior,
      ...nova,
      estado,
      ...(recibos ? { recibos } : {}),
    });
  }
  return [...porId.values()].sort((a, b) => a.id - b.id);
}
/** Nome legível: contas demo e perfis sem nome chegam como e-mail. */
export function nomeExibicao(valor) {
  const texto = String(valor ?? "").trim();
  if (!texto.includes("@")) return texto;
  return texto
    .split("@")[0]
    .replace(/^demo\./, "")
    .split(/[._-]+/)
    .filter(Boolean)
    .map((parte) => parte[0].toUpperCase() + parte.slice(1))
    .join(" ");
}

export function iniciaisDeNome(nome) {
  return String(nome || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0].toUpperCase())
    .join("");
}

export function tituloConversa(chat) {
  if (chat.tipo === "coletivo") {
    const titulo = chat.titulo || "Conversa do grupo";
    // Títulos automáticos ("Grupo-16") viram o nome do padrinho do grupo.
    if (/^Grupo-\d+$/.test(titulo)) {
      const padrinho = chat.participantes?.find((p) => p.papel === "padrinho");
      if (padrinho) return `Grupo de ${nomeExibicao(padrinho.nome)}`;
    }
    return titulo;
  }
  const outro = chat.participantes?.find(
    (p) => p.participacaoId !== chat.minhaParticipacaoId,
  );
  return outro?.nome ? nomeExibicao(outro.nome) : "Conversa privada";
}

/** "14:05". */
export function horaCurta(data) {
  const d = data ? new Date(data) : null;
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
    : "";
}

/** "Hoje", "Ontem" ou "02/12/2026", para separar as mensagens por dia. */
export function diaMensagem(data, agora = new Date()) {
  const d = data ? new Date(data) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  const inicio = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const dias = Math.round((inicio(agora) - inicio(d)) / 86400000);
  if (dias === 0) return "Hoje";
  if (dias === 1) return "Ontem";
  return d.toLocaleDateString("pt-BR");
}

/** Hora se for hoje; senão a data. Usado na lista de conversas. */
export function quandoMensagem(data, agora = new Date()) {
  const dia = diaMensagem(data, agora);
  return dia === "Hoje" ? horaCurta(data) : dia;
}
export function horarioMensagem(data) {
  return data
    ? new Date(data).toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
}
/** IDs exatos também podem abrir o histórico; e-mail só resolve privado ativo. */
export function alvoConversa(conversas, { vinculo, grupo, pessoa } = {}) {
  if (grupo)
    return conversas.find(
      (c) => c.tipo === "coletivo" && String(c.grupoId) === String(grupo),
    );
  if (vinculo)
    return conversas.find(
      (c) =>
        c.tipo === "privado" && String(c.matchingVinculoId) === String(vinculo),
    );
  return pessoa
    ? conversas.find(
        (c) =>
          c.tipo === "privado" &&
          c.podeEnviar &&
          c.participantes?.some((p) => p.email === pessoa),
      )
    : undefined;
}

/** O cursor pertence às páginas consultadas; respostas de envio não o avançam. */
export async function buscarPaginasChat({
  mensagens,
  cursor,
  anteriores = false,
  buscar,
  aplicar,
  avancarCursor,
  ativo,
}) {
  const inicial = cursor === undefined;
  const antesDe = anteriores ? mensagens[0]?.id : undefined;
  let depoisDe = anteriores ? undefined : cursor;
  let pagina;
  do {
    pagina = await buscar({ antesDe, depoisDe });
    if (!ativo()) return null;
    aplicar(pagina);
    const proximo = pagina.mensagens.at(-1)?.id;
    if (!anteriores) avancarCursor(Math.max(depoisDe ?? 0, proximo ?? 0));
    if (depoisDe === undefined || proximo == null || proximo <= depoisDe) break;
    depoisDe = proximo;
  } while (pagina.temMais && !anteriores && ativo());
  return { inicial, temMais: pagina.temMais };
}
