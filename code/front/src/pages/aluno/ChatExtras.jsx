import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import Icon from "../../components/Icon";
import Modal from "../../components/Modal";
import {
  CORES_CHAT,
  FUNDOS_CHAT,
  TAMANHOS_CHAT,
  TEMAS_CHAT,
  atributosAparencia,
  salvarAparenciaChat,
  useAparenciaChat,
} from "./chatAparencia";
import {
  diaMensagem,
  horaCurta,
  iniciaisDeNome,
  nomeExibicao,
  tituloConversa,
} from "./chatDados";

/** Painel "Personalizar conversa": tema, cor, fundo e tamanho do texto. */
export function PainelAparencia({ onFechar }) {
  const aparencia = useAparenciaChat();
  const grupo = (titulo, conteudo) => (
    <fieldset className="chat-pref-grupo">
      <legend>{titulo}</legend>
      {conteudo}
    </fieldset>
  );
  return (
    <Modal
      titulo="Personalizar conversa"
      descricao="Vale para todas as conversas neste navegador."
      onFechar={onFechar}
      tamanho="sm"
      className="chat-pref-modal"
    >
      {grupo(
        "Tema",
        <div className="chat-pref-segmentos" role="radiogroup">
          {TEMAS_CHAT.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={aparencia.tema === t.id}
              className={aparencia.tema === t.id ? "ativo" : ""}
              onClick={() => salvarAparenciaChat({ tema: t.id })}
            >
              {t.nome}
            </button>
          ))}
        </div>,
      )}
      {grupo(
        "Cor das suas mensagens",
        <div className="chat-pref-cores" role="radiogroup">
          {CORES_CHAT.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={aparencia.cor === c.id}
              aria-label={c.nome}
              title={c.nome}
              className={aparencia.cor === c.id ? "ativo" : ""}
              style={{ background: c.cor }}
              onClick={() => salvarAparenciaChat({ cor: c.id })}
            >
              {aparencia.cor === c.id && <Icon name="check" size={18} />}
            </button>
          ))}
        </div>,
      )}
      {grupo(
        "Fundo",
        <div className="chat-pref-segmentos" role="radiogroup">
          {FUNDOS_CHAT.map((f) => (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={aparencia.fundo === f.id}
              className={aparencia.fundo === f.id ? "ativo" : ""}
              onClick={() => salvarAparenciaChat({ fundo: f.id })}
            >
              {f.nome}
            </button>
          ))}
        </div>,
      )}
      {grupo(
        "Tamanho do texto",
        <div className="chat-pref-segmentos" role="radiogroup">
          {TAMANHOS_CHAT.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={aparencia.tamanho === t.id}
              className={aparencia.tamanho === t.id ? "ativo" : ""}
              onClick={() => salvarAparenciaChat({ tamanho: t.id })}
            >
              {t.nome}
            </button>
          ))}
        </div>,
      )}
      {grupo(
        "Prévia",
        <div className="chat-pref-previa chat-tematizado" {...atributosAparencia(aparencia)}>
          <div className="chat-messages">
            <article className="chat-bubble-row incoming">
              <div className="chat-bubble"><p>Oi! Tudo certo por aí?</p></div>
            </article>
            <article className="chat-bubble-row outgoing">
              <div className="chat-bubble"><p>Tudo ótimo 😄</p></div>
            </article>
          </div>
        </div>,
      )}
    </Modal>
  );
}

/** Dados da conversa: participantes e fotos já enviadas. */
export function PainelInfoConversa({
  chat,
  email,
  meusIds = [],
  mensagensConhecidas = [],
  onAmpliar,
  onFechar,
}) {
  const grupo = chat.tipo === "coletivo";
  const [pessoas, setPessoas] = useState(chat.participantes || []);
  const [midias, setMidias] = useState(() => filtrarMidias(mensagensConhecidas));
  const [carregando, setCarregando] = useState(true);
  const [haMais, setHaMais] = useState(false);

  useEffect(() => {
    let vivo = true;
    api
      .participantesChat(chat.id, email)
      .then((lista) => {
        if (vivo && Array.isArray(lista) && lista.length) setPessoas(lista);
      })
      .catch(() => {});
    (async () => {
      // Percorre o histórico visível atrás das fotos (até 10 páginas).
      let antesDe;
      let temMais = true;
      try {
        for (let pagina = 0; pagina < 10 && temMais; pagina++) {
          const resposta = await api.mensagensChat(chat.id, email, { antesDe });
          if (!vivo) return;
          const lista = resposta?.mensagens || [];
          setMidias((atuais) => juntarMidias(atuais, filtrarMidias(lista)));
          temMais = Boolean(resposta?.temMais) && lista.length > 0;
          if (lista.length) antesDe = Math.min(...lista.map((m) => m.id));
        }
      } catch {
        // Fotos são complementares: mantém as já conhecidas.
      }
      if (vivo) {
        setCarregando(false);
        setHaMais(temMais);
      }
    })();
    return () => {
      vivo = false;
    };
  }, [chat.id, email]);

  const ordenadas = [...pessoas].sort((a, b) => {
    const pa = a.papel === "padrinho" ? 0 : 1;
    const pb = b.papel === "padrinho" ? 0 : 1;
    return pa - pb || nomeExibicao(a.nome).localeCompare(nomeExibicao(b.nome), "pt-BR");
  });

  return (
    <Modal
      titulo={grupo ? "Dados do grupo" : "Dados da conversa"}
      descricao={`${tituloConversa(chat)} · ${pessoas.length} participante${pessoas.length === 1 ? "" : "s"} · Programa ${chat.programa}`}
      onFechar={onFechar}
      tamanho="md"
      className="chat-info-modal"
    >
      <section className="chat-info-secao" aria-label="Mídias">
        <h3>
          Mídias <span className="chat-info-contagem">{midias.length}</span>
          {carregando && <span className="chat-info-carregando" role="status">Buscando fotos…</span>}
        </h3>
        {midias.length ? (
          <ul className="chat-info-grade">
            {midias.map((m, i) => (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => onAmpliar?.(midias, i)}
                  aria-label={`Ampliar foto enviada por ${nomeExibicao(m.remetenteNome) || "participante"}`}
                >
                  <img src={m.imagemUrl} alt="" loading="lazy" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="chat-info-vazio">
            {carregando ? "Buscando fotos…" : "Nenhuma foto enviada nesta conversa."}
          </p>
        )}
        {haMais && (
          <p className="chat-info-vazio">Mostrando as fotos das mensagens mais recentes.</p>
        )}
      </section>
      <section className="chat-info-secao" aria-label="Participantes">
        <h3>
          Participantes <span className="chat-info-contagem">{pessoas.length}</span>
        </h3>
        <ul className="chat-info-pessoas">
          {ordenadas.map((p) => {
            const nome = nomeExibicao(p.nome || p.email);
            const voce = meusIds.includes(p.participacaoId);
            return (
              <li key={p.participacaoId ?? p.email}>
                <span className="chat-avatar" aria-hidden="true">
                  {p.fotoUrl && (
                    <img
                      src={p.fotoUrl}
                      alt=""
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                    />
                  )}
                  {iniciaisDeNome(nome)}
                </span>
                <span className="chat-info-pessoa">
                  <strong>{voce ? `${nome} (você)` : nome}</strong>
                  {p.email && <small>{p.email}</small>}
                </span>
                <span className={`chat-info-papel ${p.papel === "padrinho" ? "padrinho" : ""}`}>
                  {p.papel === "padrinho" ? "Padrinho" : "Apadrinhado"}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </Modal>
  );
}

export function filtrarMidias(mensagens) {
  return (mensagens || []).filter((m) => m?.imagemUrl);
}

function juntarMidias(atuais, novas) {
  const porId = new Map(atuais.map((m) => [m.id, m]));
  for (const m of novas) porId.set(m.id, m);
  return [...porId.values()].sort((a, b) => b.id - a.id);
}

/** Baixa a foto: tenta salvar o arquivo; se o navegador bloquear, abre numa aba. */
export async function baixarImagem(url, nome = `ajuda-ai-${Date.now()}`) {
  try {
    const resposta = await fetch(url);
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
    const blob = await resposta.blob();
    const extensao = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${nome}.${extensao}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    return "baixada";
  } catch {
    window.open(url, "_blank", "noopener");
    return "aberta";
  }
}

/** Fotos em tela cheia: zoom, navegação entre elas e download. */
export function VisualizadorImagens({ imagens, inicial = 0, onFechar, baixar = baixarImagem }) {
  const [atual, setAtual] = useState(inicial);
  const [zoom, setZoom] = useState(1);
  const [aviso, setAviso] = useState("");
  const [baixando, setBaixando] = useState(false);
  const [falhas, setFalhas] = useState(() => new Set());
  const painelRef = useRef(null);
  const total = imagens.length;
  const m = imagens[atual] || {};

  const ir = useCallback(
    (delta) => {
      setAtual((i) => (i + delta + total) % total);
      setZoom(1);
      setAviso("");
    },
    [total],
  );

  useEffect(() => {
    painelRef.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e) {
      if (e.key === "Escape") onFechar?.();
      else if (e.key === "ArrowRight" && total > 1) ir(1);
      else if (e.key === "ArrowLeft" && total > 1) ir(-1);
      else if (e.key === "+" || e.key === "=") setZoom((z) => Math.min(4, z + 0.5));
      else if (e.key === "-") setZoom((z) => Math.max(1, z - 0.5));
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [ir, onFechar, total]);

  async function onBaixar() {
    if (!m.imagemUrl || baixando) return;
    setBaixando(true);
    const resultado = await baixar(m.imagemUrl, `ajuda-ai-conversa-${m.id}`);
    setAviso(resultado === "aberta" ? "A imagem abriu em uma nova aba para salvar." : "Imagem baixada.");
    setBaixando(false);
  }

  const data = m.criadaEm ? `${diaMensagem(m.criadaEm)} · ${horaCurta(m.criadaEm)}` : "";
  return (
    <div
      className="chat-visualizador"
      role="dialog"
      aria-modal="true"
      aria-label="Imagem ampliada"
      tabIndex={-1}
      ref={painelRef}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onFechar?.();
      }}
    >
      <header className="chat-visualizador-topo">
        <div>
          <strong>{nomeExibicao(m.remetenteNome) || "Participante"}</strong>
          <span>
            {[data, total > 1 ? `${atual + 1} de ${total}` : ""].filter(Boolean).join("  ·  ")}
          </span>
        </div>
        <div className="chat-visualizador-acoes">
          <button type="button" onClick={() => setZoom((z) => Math.max(1, z - 0.5))} disabled={zoom <= 1} aria-label="Diminuir zoom">
            <Icon name="zoomOut" size={20} />
          </button>
          <button type="button" onClick={() => setZoom((z) => Math.min(4, z + 0.5))} disabled={zoom >= 4} aria-label="Aumentar zoom">
            <Icon name="zoomIn" size={20} />
          </button>
          <button type="button" onClick={onBaixar} disabled={!m.imagemUrl || baixando} aria-label="Baixar imagem">
            <Icon name="download" size={20} />
          </button>
          <button type="button" onClick={onFechar} aria-label="Fechar imagem">
            <Icon name="close" size={20} />
          </button>
        </div>
      </header>
      <div
        className={`chat-visualizador-area${zoom > 1 ? " ampliada" : ""}`}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onFechar?.();
        }}
      >
        {m.imagemUrl && !falhas.has(m.imagemUrl) ? (
          <img
            src={m.imagemUrl}
            alt="Imagem enviada na conversa"
            onError={() =>
              setFalhas((atuais) => new Set(atuais).add(m.imagemUrl))
            }
            style={{ transform: `scale(${zoom})` }}
            onClick={() => setZoom((z) => (z > 1 ? 1 : 2.5))}
            onWheel={(e) => setZoom((z) => Math.min(4, Math.max(1, z - Math.sign(e.deltaY) * 0.25)))}
          />
        ) : (
          <p>Esta imagem não está mais disponível.</p>
        )}
      </div>
      {total > 1 && (
        <>
          <button type="button" className="chat-visualizador-nav anterior" onClick={() => ir(-1)} aria-label="Imagem anterior">
            <Icon name="arrowLeft" size={22} />
          </button>
          <button type="button" className="chat-visualizador-nav proxima" onClick={() => ir(1)} aria-label="Próxima imagem">
            <Icon name="chevron" size={22} />
          </button>
        </>
      )}
      {aviso && <p className="chat-visualizador-aviso" role="status">{aviso}</p>}
    </div>
  );
}
