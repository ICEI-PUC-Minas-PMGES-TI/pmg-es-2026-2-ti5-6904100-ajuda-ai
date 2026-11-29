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

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function sha256(bytes) {
  const tamanho = Math.ceil((bytes.length + 9) / 64) * 64;
  const dados = new Uint8Array(tamanho);
  dados.set(bytes);
  dados[bytes.length] = 0x80;
  new DataView(dados.buffer).setUint32(tamanho - 4, bytes.length * 8);
  const estado = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ];
  const girar = (x, n) => (x >>> n) | (x << (32 - n));
  for (let bloco = 0; bloco < tamanho; bloco += 64) {
    const palavras = new Uint32Array(64);
    const vista = new DataView(dados.buffer, bloco, 64);
    for (let i = 0; i < 16; i++) palavras[i] = vista.getUint32(i * 4);
    for (let i = 16; i < 64; i++) {
      const a = palavras[i - 15],
        b = palavras[i - 2];
      const s0 = girar(a, 7) ^ girar(a, 18) ^ (a >>> 3);
      const s1 = girar(b, 17) ^ girar(b, 19) ^ (b >>> 10);
      palavras[i] = (palavras[i - 16] + s0 + palavras[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = estado;
    for (let i = 0; i < 64; i++) {
      const s1 = girar(e, 6) ^ girar(e, 11) ^ girar(e, 25);
      const escolha = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + escolha + SHA256_K[i] + palavras[i]) >>> 0;
      const s0 = girar(a, 2) ^ girar(a, 13) ^ girar(a, 22);
      const maioria = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maioria) >>> 0;
      [a, b, c, d, e, f, g, h] = [
        (temp1 + temp2) >>> 0,
        a,
        b,
        c,
        (d + temp1) >>> 0,
        e,
        f,
        g,
      ];
    }
    estado[0] = (estado[0] + a) >>> 0;
    estado[1] = (estado[1] + b) >>> 0;
    estado[2] = (estado[2] + c) >>> 0;
    estado[3] = (estado[3] + d) >>> 0;
    estado[4] = (estado[4] + e) >>> 0;
    estado[5] = (estado[5] + f) >>> 0;
    estado[6] = (estado[6] + g) >>> 0;
    estado[7] = (estado[7] + h) >>> 0;
  }
  return estado
    .map((palavra) => palavra.toString(16).padStart(8, "0"))
    .join("");
}

export async function hashArquivoChat(arquivo, cripto = globalThis.crypto) {
  const buffer = await arquivo.arrayBuffer();
  if (typeof cripto?.subtle?.digest === "function") {
    const digest = new Uint8Array(
      await cripto.subtle.digest("SHA-256", buffer),
    );
    return [...digest]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }
  return sha256(new Uint8Array(buffer));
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
export function tituloConversa(chat) {
  return chat.tipo === "coletivo"
    ? chat.titulo || "Conversa do grupo"
    : chat.participantes?.find(
        (p) => p.participacaoId !== chat.minhaParticipacaoId,
      )?.nome || "Conversa privada";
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
