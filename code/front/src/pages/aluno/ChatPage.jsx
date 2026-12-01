import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useOutletContext, useSearchParams } from "react-router-dom";
import { api, streamChatMessages } from "../../api/client";
import Icon from "../../components/Icon";
import { PageHeader } from "./partes";
import {
  alvoConversa,
  mesclarMensagens,
  buscarPaginasChat,
  mesmosBytesImagemChat,
  novoIdClienteChat,
  tituloConversa,
  horarioMensagem,
  horaCurta,
  diaMensagem,
  quandoMensagem,
  nomeExibicao,
  iniciaisDeNome,
} from "./chatDados";
import { atributosAparencia, useAparenciaChat } from "./chatAparencia";
import {
  PainelAparencia,
  PainelInfoConversa,
  VisualizadorImagens,
  filtrarMidias,
} from "./ChatExtras";
import "./chat.css";
import "./chat-tema.css";

/** Cores dos nomes no grupo, estáveis por participante. */
const CORES_NOMES = ["#7c4ddb", "#2563eb", "#15803d", "#db2777", "#ea580c", "#0e7490"];

const TAMANHO_MAXIMO_IMAGEM = 5 * 1024 * 1024;
const TIPOS_IMAGEM = ["image/png", "image/jpeg", "image/webp"];

/**
 * Imagens cujo envio não foi confirmado, por conta e conversa. Fica fora do
 * componente para sobreviver à troca de conversa (a Thread é remontada).
 */
const imagensPendentes = new Map();
export function chavePendenciasImagem(email, chatId) {
  return `${String(email || "").trim().toLowerCase()}|${chatId}`;
}

export function EstadoMensagem({ estado, recibos }) {
  const descricao =
    estado === "lida"
      ? "Lida por todos os destinatários"
      : estado === "entregue"
        ? "Entregue a todos os destinatários"
        : "Enviada ao servidor";
  return (
    <span
      className={`chat-message-state ${estado === "lida" ? "read" : estado}`}
      title={`${descricao}${recibos ? ` · ${recibos.lidas}/${recibos.total} leitura(s)` : ""}`}
      aria-label={descricao}
    >
      {estado === "entregue" || estado === "lida" ? "✓✓" : "✓"}
    </span>
  );
}

export function ListaConversas({ conversas, selecionada, onSelecionar }) {
  return (
    <div className="chat-list" aria-label="Lista de conversas">
      {conversas.map((chat) => (
        <button
          type="button"
          key={chat.id}
          className={`chat-list-item${String(chat.id) === selecionada ? " active" : ""}`}
          onClick={() => onSelecionar(chat.id)}
        >
          <AvatarConversa chat={chat} />
          <span className="chat-list-copy">
            <span className="chat-list-title">
              <strong>{tituloConversa(chat)}</strong>
              <time className={chat.naoLidas > 0 ? "nao-lida" : ""}>
                {quandoMensagem(chat.ultimaMensagem?.criadaEm)}
              </time>
            </span>
            <span className="chat-list-preview">
              {chat.ultimaMensagem &&
                chat.ultimaMensagem.remetenteParticipacaoId ===
                  chat.minhaParticipacaoId && (
                  <span className="chat-list-voce">Você: </span>
                )}
              {chat.ultimaMensagem?.temImagem && (
                <Icon name="image" size={14} />
              )}
              <span className="chat-list-texto">
                {chat.ultimaMensagem
                  ? chat.ultimaMensagem.temImagem
                    ? "Foto"
                    : chat.ultimaMensagem.texto
                  : "Nenhuma mensagem no seu período de participação."}
              </span>
              {chat.naoLidas > 0 && (
                <span
                  className="chat-list-badge"
                  aria-label={`${chat.naoLidas} não lida(s)`}
                >
                  {chat.naoLidas}
                </span>
              )}
            </span>
            <span className="chat-list-meta">
              <span className="chat-tag">
                {chat.tipo === "coletivo" ? "Grupo" : "Privado"}
              </span>
              <span className="chat-tag">{chat.programa}</span>
              {!chat.podeEnviar && <span className="chat-tag">Histórico</span>}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

export function MensagensChat({
  mensagens,
  meusIds,
  onRenovarImagem,
  imagensIndisponiveis = new Set(),
  errosRenovacaoImagem = {},
  onAmpliarImagem,
}) {
  const [falhasImagem, setFalhasImagem] = useState({});
  return mensagens.map((m, i) => {
    const minha = meusIds.includes(m.remetenteParticipacaoId);
    const anterior = mensagens[i - 1];
    const dia = diaMensagem(m.criadaEm);
    const novoDia = dia && dia !== diaMensagem(anterior?.criadaEm);
    const emSequencia =
      !novoDia &&
      anterior?.remetenteParticipacaoId === m.remetenteParticipacaoId;
    return (
      <div key={m.id} className="chat-bubble-grupo">
        {novoDia && (
          <div className="chat-day-divider" role="separator">
            <span>{dia}</span>
          </div>
        )}
      <article
        className={`chat-bubble-row ${minha ? "outgoing" : "incoming"}${emSequencia ? " sequencia" : ""}`}
      >
        <div className="chat-bubble">
          {!minha && m.remetenteNome && !emSequencia && (
            <strong
              className="chat-bubble-autor"
              style={{
                color:
                  CORES_NOMES[
                    Math.abs(Number(m.remetenteParticipacaoId) || 0) %
                      CORES_NOMES.length
                  ],
              }}
            >
              {nomeExibicao(m.remetenteNome)}
            </strong>
          )}
          {m.temImagem && imagensIndisponiveis.has(m.id) ? (
            <p>Esta imagem não está mais disponível.</p>
          ) : m.temImagem && m.imagemUrl ? (
            <>
              <button
                type="button"
                className="chat-image-open"
                onClick={() => onAmpliarImagem?.(m.id)}
                aria-label="Ampliar imagem enviada"
                title="Clique para ampliar"
              >
                <img
                  className="chat-message-image"
                  src={m.imagemUrl}
                  alt="Imagem enviada na conversa"
                  loading="lazy"
                  onError={() => {
                    setFalhasImagem((atual) => ({
                      ...atual,
                      [m.id]: m.imagemUrl,
                    }));
                    onRenovarImagem?.(m.id);
                  }}
                  onLoad={() =>
                    setFalhasImagem((atual) => {
                      if (!(m.id in atual)) return atual;
                      const proximo = { ...atual };
                      delete proximo[m.id];
                      return proximo;
                    })
                  }
                />
              </button>
              {falhasImagem[m.id] === m.imagemUrl && (
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => onRenovarImagem?.(m.id, true)}
                >
                  Tentar abrir imagem novamente
                </button>
              )}
            </>
          ) : m.temImagem ? (
            <button
              type="button"
              className="mini-btn"
              onClick={() => onRenovarImagem?.(m.id, true)}
            >
              Tentar obter link da imagem
            </button>
          ) : (
            <p>{m.texto}</p>
          )}
          {errosRenovacaoImagem[m.id] && (
            <p className="chat-image-error" role="status">
              {errosRenovacaoImagem[m.id]}
            </p>
          )}
          <span className="chat-bubble-meta">
            <time dateTime={m.criadaEm} title={horarioMensagem(m.criadaEm)}>
              {horaCurta(m.criadaEm)}
            </time>
            {minha && <EstadoMensagem estado={m.estado} recibos={m.recibos} />}
          </span>
        </div>
      </article>
      </div>
    );
  });
}

function AvatarConversa({ chat, pequeno = false }) {
  const participante =
    chat.tipo === "coletivo"
      ? null
      : chat.participantes?.find(
          (p) => p.participacaoId !== chat.minhaParticipacaoId,
        );
  const nome = nomeExibicao(participante?.nome) || tituloConversa(chat);
  const grupo = chat.tipo === "coletivo";
  if (grupo)
    return (
      <span
        className={`chat-avatar grupo${pequeno ? " small" : ""}`}
        aria-hidden="true"
      >
        <Icon name="groups" size={pequeno ? 18 : 22} />
      </span>
    );
  const iniciais = iniciaisDeNome(nome);
  return (
    <span className={`chat-avatar${pequeno ? " small" : ""}`} aria-hidden="true">
      {participante?.fotoUrl && (
        <img
          src={participante.fotoUrl}
          alt=""
          onError={(event) => {
            event.currentTarget.style.display = "none";
          }}
        />
      )}
      {iniciais}
    </span>
  );
}

function Thread({ chat, email, onVoltar, onAtualizarLista }) {
  // "info" (participantes e mídias) ou "aparencia" (personalizar).
  const [painel, setPainel] = useState(null);
  // Fotos abertas em tela cheia: { imagens, inicial }.
  const [visualizador, setVisualizador] = useState(null);
  const [mensagens, setMensagens] = useState([]),
    [texto, setTexto] = useState(""),
    [erro, setErro] = useState("");
  const [acesso, setAcesso] = useState(chat),
    [temMais, setTemMais] = useState(false),
    [imagensIndisponiveis, setImagensIndisponiveis] = useState(
      () => new Set(),
    ),
    [errosRenovacaoImagem, setErrosRenovacaoImagem] = useState({}),
    [carregando, setCarregando] = useState(false),
    [enviando, setEnviando] = useState(false),
    [incerta, setIncerta] = useState(false),
    [conectado, setConectado] = useState(false);
  const vivo = useRef(true),
    versaoAcesso = useRef(0),
    carregandoRef = useRef(false),
    repetir = useRef(false),
    mensagensRef = useRef([]),
    cursorMensagens = useRef(undefined),
    recibosRevisao = useRef(0),
    intencao = useRef(null),
    envioRef = useRef(false),
    listaRef = useRef(null),
    arquivoRef = useRef(null),
    tentativasReconexao = useRef(0),
    imagensTentadas = useRef(new Set());
  const chaveImagens = chavePendenciasImagem(email, chat.id);
  const [pendentesImagem, setPendentesImagem] = useState(
    () => imagensPendentes.get(chaveImagens) ?? [],
  );
  const gravarPendentesImagem = useCallback(
    (lista) => {
      if (lista.length) imagensPendentes.set(chaveImagens, lista);
      else imagensPendentes.delete(chaveImagens);
      setPendentesImagem(lista);
    },
    [chaveImagens],
  );
  const atualizarMensagens = useCallback((novas) => {
    mensagensRef.current = mesclarMensagens(mensagensRef.current, novas);
    setMensagens(mensagensRef.current);
  }, []);
  const acessoVigente = useCallback(
    (versao) => vivo.current && versao === versaoAcesso.current,
    [],
  );
  const limparHistorico = useCallback(() => {
    versaoAcesso.current++;
    mensagensRef.current = [];
    cursorMensagens.current = undefined;
    recibosRevisao.current = 0;
    imagensTentadas.current.clear();
    setMensagens([]);
    setTemMais(false);
    setImagensIndisponiveis(new Set());
    setErrosRenovacaoImagem({});
  }, []);
  const bloquear = useCallback(
    (error) => {
      if ([401, 403, 404].includes(error.status)) {
        limparHistorico();
        setAcesso((a) => ({ ...a, podeEnviar: false }));
      }
      setErro(error.message || "Não foi possível atualizar a conversa.");
    },
    [limparHistorico],
  );
  const carregar = useCallback(
    async (anteriores = false) => {
      if (!vivo.current) return;
      if (carregandoRef.current) {
        repetir.current = true;
        return;
      }
      const versao = versaoAcesso.current;
      carregandoRef.current = true;
      setCarregando(true);
      try {
        const resultado = await buscarPaginasChat({
          mensagens: mensagensRef.current, cursor: cursorMensagens.current, anteriores,
          buscar: cursores => api.mensagensChat(chat.id, email, cursores),
          ativo: () => acessoVigente(versao),
          avancarCursor: cursor => { cursorMensagens.current = cursor; },
          aplicar: pagina => {
            setAcesso(a => ({ ...a, ...pagina }));
            atualizarMensagens(pagina.mensagens);
          },
        });
        if (!resultado || !acessoVigente(versao)) return;
        if (resultado.inicial || anteriores) setTemMais(resultado.temMais);
        const ultimaId = mensagensRef.current.at(-1)?.id;
        if (!anteriores && ultimaId != null) {
          // A revisão das páginas não confirma recibos das mensagens já em memória.
          const estados = await api.recibosChat(chat.id, email, recibosRevisao.current, ultimaId);
          if (!acessoVigente(versao)) return;
          const conhecidas = new Set(mensagensRef.current.map(m => m.id));
          atualizarMensagens((estados.recibos || []).filter(r => conhecidas.has(r.id)));
          recibosRevisao.current = Math.max(
            recibosRevisao.current,
            estados.recibosRevisao ?? 0,
          );
          setAcesso(a => ({ ...a, ...estados }));
        }
        setErro("");
      } catch (error) {
        if (acessoVigente(versao)) bloquear(error);
      } finally {
        carregandoRef.current = false;
        if (vivo.current) {
          setCarregando(false);
          if (repetir.current) {
            repetir.current = false;
            queueMicrotask(() => carregar());
          }
        }
      }
    },
    [chat.id, email, atualizarMensagens, bloquear, acessoVigente],
  );
  useEffect(() => {
    vivo.current = true;
    carregar();
    return () => {
      vivo.current = false;
    };
  }, [carregar]);
  useEffect(() => {
    carregar();
  }, [chat.revisao, carregar]);
  useEffect(() => {
    if (!acesso.podeEnviar) return undefined;
    let cancelado = false,
      parar = false,
      timer;
    const controller = new AbortController();
    async function conectar() {
      if (cancelado || parar) return;
      const inicio = Date.now();
      try {
        await streamChatMessages(
          chat.id,
          email,
          (event) => {
            if (cancelado || parar) return;
            if (event.tipo === "chat.access") {
              parar = true;
              setConectado(false);
              setAcesso((a) => ({
                ...a,
                podeEnviar: false,
                motivoBloqueio:
                  event.dados.motivoBloqueio ||
                  "Acesso alterado. Atualize suas conversas.",
              }));
              intencao.current = null;
              setIncerta(false);
              limparHistorico();
              if (!event.dados.revogado) carregar();
              onAtualizarLista();
            } else if (
              ["chat.ready", "chat.changed"].includes(event.tipo)
            ) {
              if (Date.now() - inicio >= 30_000)
                tentativasReconexao.current = 0;
              setConectado(true);
              carregar();
            } else if (event.tipo === "chat.heartbeat") {
              if (Date.now() - inicio >= 30_000)
                tentativasReconexao.current = 0;
              setConectado(true);
            }
          },
          controller.signal,
          (status) => {
            if (!cancelado && !parar) setConectado(status);
          },
        );
      } catch (error) {
        if (!cancelado && [401, 403, 404].includes(error.status)) {
          parar = true;
          bloquear(error);
          onAtualizarLista();
        }
      } finally {
        if (!cancelado && !parar) {
          setConectado(false);
          if (Date.now() - inicio >= 30_000)
            tentativasReconexao.current = 0;
          const espera = [1000, 2000, 4000, 8000, 16000, 30000][
            Math.min(tentativasReconexao.current, 5)
          ];
          tentativasReconexao.current++;
          timer = window.setTimeout(conectar, espera);
        }
      }
    }
    conectar();
    return () => {
      cancelado = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    chat.id,
    email,
    acesso.podeEnviar,
    carregar,
    bloquear,
    limparHistorico,
    onAtualizarLista,
  ]);
  useEffect(() => {
    listaRef.current?.scrollTo({ top: listaRef.current.scrollHeight });
  }, [mensagens.at(-1)?.id]);
  async function transmitir(intencaoEnvio) {
    if (envioRef.current || !acesso.podeEnviar) return;
    const versao = versaoAcesso.current;
    envioRef.current = true;
    setEnviando(true);
    setErro("");
    try {
      const m = await api.enviarMensagemChat(
        chat.id,
        intencaoEnvio.texto,
        email,
        intencaoEnvio.clientId,
      );
      if (!acessoVigente(versao)) return;
      atualizarMensagens([m]);
      setTexto((atual) => (atual === intencaoEnvio.rascunho ? "" : atual));
      if (intencao.current === intencaoEnvio) {
        intencao.current = null;
        setIncerta(false);
      }
      await carregar();
      onAtualizarLista();
    } catch (error) {
      if (acessoVigente(versao)) {
        if (intencao.current !== intencaoEnvio) {
          setIncerta(false);
          bloquear(error);
        } else if (error.motivo === "chat-idempotency-conflict") {
          intencao.current = null;
          setIncerta(false);
          setErro(
            "Este identificador já pertence a outra mensagem. O rascunho foi liberado; confira a conversa antes de tentar novamente.",
          );
          await carregar();
        } else if (error.status === 409 || [401, 403, 404].includes(error.status)) {
          intencao.current = null;
          setIncerta(false);
          if (error.status === 409)
            setAcesso((a) => ({ ...a, podeEnviar: false }));
          bloquear(error);
        } else {
          setIncerta(true);
          bloquear(error);
        }
      }
    } finally {
      envioRef.current = false;
      if (vivo.current) setEnviando(false);
    }
  }
  async function enviar(event) {
    event.preventDefault();
    if (incerta || envioRef.current || !acesso.podeEnviar || !texto.trim())
      return;
    const novaIntencao = {
      rascunho: texto,
      texto: texto.trim(),
      clientId: novoIdClienteChat(),
    };
    intencao.current = novaIntencao;
    await transmitir(novaIntencao);
  }
  async function tentarEnviarNovamente() {
    if (!intencao.current || !incerta) return;
    await transmitir(intencao.current);
  }
  function descartarRascunho() {
    intencao.current = null;
    setIncerta(false);
    setTexto("");
    setErro("");
  }
  async function enviarImagem(event) {
    const arquivo = event.target.files?.[0];
    event.target.value = "";
    if (!arquivo || !acesso.podeEnviar || envioRef.current) return;
    if (!TIPOS_IMAGEM.includes(arquivo.type)) {
      setErro("Escolha uma imagem PNG, JPEG ou WebP.");
      return;
    }
    if (!arquivo.size || arquivo.size > TAMANHO_MAXIMO_IMAGEM) {
      setErro("A imagem deve ter até 5 MB.");
      return;
    }
    const versao = versaoAcesso.current;
    let bytes;
    try {
      bytes = new Uint8Array(await arquivo.arrayBuffer());
    } catch (error) {
      if (acessoVigente(versao))
        setErro(error.message || "Não foi possível ler a imagem.");
      return;
    }
    if (!acessoVigente(versao)) return;
    // Cada arquivo pendente mantém o próprio clientId, mesmo após trocar de
    // conversa ou tentar outro arquivo: repetir o mesmo arquivo nunca duplica.
    const pendentes = imagensPendentes.get(chaveImagens) ?? [];
    const existente = pendentes.find((p) =>
      mesmosBytesImagemChat(p.bytes, bytes),
    );
    const pendente = existente ?? {
      arquivo,
      bytes,
      clientId: novoIdClienteChat(),
    };
    if (!existente) gravarPendentesImagem([...pendentes, pendente]);
    await transmitirImagem(pendente);
  }
  function removerPendenteImagem(pendente) {
    gravarPendentesImagem(
      (imagensPendentes.get(chaveImagens) ?? []).filter(
        (p) => p.clientId !== pendente.clientId,
      ),
    );
  }
  async function transmitirImagem(pendente) {
    if (!acesso.podeEnviar || envioRef.current) return;
    const versao = versaoAcesso.current;
    envioRef.current = true;
    setEnviando(true);
    setErro("");
    try {
      const mensagem = await api.enviarImagemChat(
        chat.id,
        pendente.arquivo,
        email,
        pendente.clientId,
      );
      removerPendenteImagem(pendente);
      if (!acessoVigente(versao)) return;
      atualizarMensagens([mensagem]);
      imagensTentadas.current.delete(mensagem.id);
      await carregar();
      onAtualizarLista();
    } catch (error) {
      // Rejeição definitiva libera a pendência; falha incerta a mantém para
      // um reenvio explícito com o mesmo clientId.
      if ([400, 409, 410].includes(error.status))
        removerPendenteImagem(pendente);
      if (acessoVigente(versao)) {
        if (error.motivo === "chat-access-blocked")
          setAcesso((a) => ({ ...a, podeEnviar: false }));
        bloquear(error);
      }
    } finally {
      envioRef.current = false;
      if (vivo.current) setEnviando(false);
    }
  }
  async function renovarImagem(mensagemId, forcar = false) {
    if (imagensTentadas.current.has(mensagemId) && !forcar) return;
    const versao = versaoAcesso.current;
    imagensTentadas.current.add(mensagemId);
    setErrosRenovacaoImagem((atuais) => {
      const proximos = { ...atuais };
      delete proximos[mensagemId];
      return proximos;
    });
    try {
      const imagem = await api.renovarImagemChat(
        chat.id,
        mensagemId,
        email,
      );
      if (!acessoVigente(versao)) return;
      setImagensIndisponiveis((atuais) => {
        const proximas = new Set(atuais);
        proximas.delete(mensagemId);
        return proximas;
      });
      const mensagem = mensagensRef.current.find((m) => m.id === mensagemId);
      if (mensagem) atualizarMensagens([{ ...mensagem, ...imagem }]);
    } catch (error) {
      if (acessoVigente(versao)) {
        if ([404, 410].includes(error.status)) {
          setImagensIndisponiveis((atuais) => new Set(atuais).add(mensagemId));
        } else {
          setErrosRenovacaoImagem((atuais) => ({
            ...atuais,
            [mensagemId]:
              error.message || "Não foi possível renovar o link da imagem.",
          }));
        }
      }
    }
  }
  const ids = acesso.minhasParticipacoesIds || [acesso.minhaParticipacaoId];
  function ampliarImagem(id) {
    const imagens = filtrarMidias(mensagensRef.current);
    const inicial = imagens.findIndex((m) => m.id === id);
    if (inicial >= 0) setVisualizador({ imagens, inicial });
  }
  return (
    <section
      className="chat-thread"
      aria-label={`Conversa ${tituloConversa(chat)}`}
    >
      <header className="chat-thread-head">
        <button
          type="button"
          className="chat-back"
          onClick={onVoltar}
          aria-label="Voltar para conversas"
        >
          <Icon name="arrowLeft" size={20} />
        </button>
        <button
          type="button"
          className="chat-thread-identidade"
          onClick={() => setPainel("info")}
          title={
            chat.tipo === "coletivo"
              ? "Ver participantes e mídias"
              : "Ver dados e mídias"
          }
        >
          <AvatarConversa chat={chat} pequeno />
          <span className="chat-thread-person">
            <strong>{tituloConversa(chat)}</strong>
            <span>
              {acesso.podeEnviar && (
                <span
                  className={`chat-status-dot${conectado ? " online" : ""}`}
                  aria-hidden="true"
                />
              )}
              {chat.tipo === "coletivo" ? "Grupo" : "Privado"} ·{" "}
              {chat.programa}
            </span>
          </span>
        </button>
        <div className="chat-thread-acoes">
          <button
            type="button"
            className="chat-icon-btn"
            onClick={() => setPainel("info")}
            aria-label={
              chat.tipo === "coletivo"
                ? "Participantes e mídias"
                : "Dados e mídias da conversa"
            }
            title={
              chat.tipo === "coletivo"
                ? "Participantes e mídias"
                : "Dados e mídias"
            }
          >
            <Icon name="users" size={18} />
          </button>
          <button
            type="button"
            className="chat-icon-btn"
            onClick={() => setPainel("aparencia")}
            aria-label="Personalizar conversa"
            title="Personalizar conversa"
          >
            <Icon name="palette" size={18} />
          </button>
          <button
            type="button"
            className="chat-icon-btn"
            onClick={() => carregar()}
            aria-label="Atualizar conversa"
            title="Atualizar conversa"
          >
            <Icon name="refresh" size={18} />
          </button>
        </div>
      </header>
      {painel === "aparencia" && (
        <PainelAparencia onFechar={() => setPainel(null)} />
      )}
      {painel === "info" && (
        <PainelInfoConversa
          chat={{ ...chat, ...acesso }}
          email={email}
          meusIds={ids}
          mensagensConhecidas={mensagens}
          onAmpliar={(imagens, inicial) => setVisualizador({ imagens, inicial })}
          onFechar={() => setPainel(null)}
        />
      )}
      {visualizador && (
        <VisualizadorImagens
          imagens={visualizador.imagens}
          inicial={visualizador.inicial}
          onFechar={() => setVisualizador(null)}
        />
      )}
      {!acesso.podeEnviar && (
        <p className="chat-demo-notice" role="status">
          {acesso.motivoBloqueio ||
            "Conversa disponível somente para consulta."}
        </p>
      )}
      <div className="chat-messages" ref={listaRef} aria-live="polite">
        {temMais && (
          <button
            type="button"
            className="mini-btn"
            disabled={carregando}
            onClick={() => carregar(true)}
          >
            Mensagens anteriores
          </button>
        )}
        {carregando && !mensagens.length && (
          <p role="status">Carregando mensagens.</p>
        )}
        {!carregando && !mensagens.length && (
          <p>Nenhuma mensagem no seu período de participação.</p>
        )}
        <MensagensChat
          mensagens={mensagens}
          meusIds={ids}
          imagensIndisponiveis={imagensIndisponiveis}
          errosRenovacaoImagem={errosRenovacaoImagem}
          onRenovarImagem={(id, forcar) => renovarImagem(id, forcar)}
          onAmpliarImagem={ampliarImagem}
        />
      </div>
      <div className="chat-composer-wrap">
        <p role="status">
          {acesso.podeEnviar
            ? conectado
              ? "Atualização conectada"
              : "Reconectando à conversa…"
            : "Histórico"}
        </p>
        {erro && (
          <p className="chat-compose-error" role="alert">
            {erro}
          </p>
        )}
        {pendentesImagem.map((pendente) => (
          <div className="chat-pending-actions" key={pendente.clientId}>
            <p>
              O envio da imagem “{pendente.arquivo.name}” não foi confirmado.
              Reenviar usa o mesmo identificador e não duplica a mensagem.
            </p>
            <button
              type="button"
              className="mini-btn"
              disabled={enviando || !acesso.podeEnviar}
              onClick={() => transmitirImagem(pendente)}
            >
              Reenviar imagem
            </button>
            <button
              type="button"
              className="mini-btn"
              disabled={enviando}
              onClick={() => removerPendenteImagem(pendente)}
            >
              Descartar imagem
            </button>
          </div>
        ))}
        {incerta && (
          <div className="chat-pending-actions">
            <p>
              O envio não foi confirmado. Tentar novamente reenviará a mesma
              mensagem sem duplicá-la; o texto editado ficará como próximo
              rascunho.
            </p>
            <button
              type="button"
              className="mini-btn"
              disabled={enviando}
              onClick={tentarEnviarNovamente}
            >
              Reenviar mensagem pendente
            </button>
            <button
              type="button"
              className="mini-btn"
              disabled={enviando}
              onClick={descartarRascunho}
            >
              Descartar rascunho
            </button>
          </div>
        )}
        {texto && !acesso.podeEnviar && (
          <button
            type="button"
            className="mini-btn"
            disabled={enviando}
            onClick={descartarRascunho}
          >
            Descartar rascunho
          </button>
        )}
        <form className="chat-composer" onSubmit={enviar}>
          <label className="sr-only" htmlFor="chat-image">
            Enviar imagem
          </label>
          <input
            id="chat-image"
            ref={arquivoRef}
            className="chat-image-input"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={enviarImagem}
            disabled={!acesso.podeEnviar || enviando || incerta}
          />
          <button
            type="button"
            className="chat-image-button"
            onClick={() => arquivoRef.current?.click()}
            disabled={!acesso.podeEnviar || enviando || incerta}
            aria-label="Anexar imagem"
            title="Enviar imagem (até 5 MB)"
          >
            <span aria-hidden="true">＋</span>
          </button>
          <label className="sr-only" htmlFor="chat-message">
            Digite uma mensagem
          </label>
          <textarea
            id="chat-message"
            value={texto}
            maxLength={4000}
            rows={2}
            disabled={!acesso.podeEnviar || enviando}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Digite uma mensagem."
          />
          <button
            type="submit"
            disabled={!acesso.podeEnviar || enviando || incerta || !texto.trim()}
            aria-label="Enviar mensagem"
          >
            <Icon name="send" size={18} />
          </button>
        </form>
        <p className="chat-compose-hint">
          Imagens PNG, JPEG ou WebP até 5 MB.
        </p>
      </div>
    </section>
  );
}

export default function ChatPage() {
  const { email, programa } = useOutletContext();
  return (
    <ConversasDaConta
      key={`${email}|${programa}`}
      email={email}
      programa={programa}
    />
  );
}
function ConversasDaConta({ email, programa }) {
  const aparencia = useAparenciaChat();
  const [personalizando, setPersonalizando] = useState(false);
  const [params, setParams] = useSearchParams();
  const [conversas, setConversas] = useState([]),
    [busca, setBusca] = useState(""),
    [erro, setErro] = useState(""),
    [carregando, setCarregando] = useState(true);
  const vivo = useRef(true),
    pedido = useRef(0),
    aplicada = useRef(false);
  const carregar = useCallback(async () => {
    const atual = ++pedido.current;
    try {
      const lista = await api.chats(email, programa);
      if (vivo.current && atual === pedido.current) {
        setConversas(lista);
        setErro("");
      }
    } catch (error) {
      if (vivo.current && atual === pedido.current) {
        setErro(error.message);
        if ([401, 403].includes(error.status)) setConversas([]);
      }
    } finally {
      if (vivo.current && atual === pedido.current) setCarregando(false);
    }
  }, [email, programa]);
  useEffect(() => {
    vivo.current = true;
    carregar();
    const timer = setInterval(() => {
      if (!document.hidden) carregar();
    }, 10000);
    return () => {
      vivo.current = false;
      clearInterval(timer);
      pedido.current++;
    };
  }, [carregar]);
  useEffect(() => {
    if (aplicada.current || !conversas.length) return;
    const alvo = alvoConversa(conversas, {
      vinculo: params.get("vinculo"),
      grupo: params.get("grupo"),
      pessoa: params.get("pessoa"),
    });
    if (alvo) {
      aplicada.current = true;
      setParams({ conversa: String(alvo.id) }, { replace: true });
    }
  }, [conversas, params, setParams]);
  const selecionada = params.get("conversa"),
    ativa = conversas.find((c) => String(c.id) === selecionada);
  const filtradas = useMemo(
    () =>
      conversas.filter((c) =>
        `${tituloConversa(c)} ${c.ultimaMensagem?.texto || ""}`
          .toLocaleLowerCase("pt-BR")
          .includes(busca.toLocaleLowerCase("pt-BR")),
      ),
    [conversas, busca],
  );
  return (
    <div
      className="aluno-page chat-page chat-tematizado"
      {...atributosAparencia(aparencia)}
    >
      <PageHeader
        titulo="Conversas"
        subtitulo="Converse em particular ou com o seu grupo."
      >
        <button
          type="button"
          className="ghost-button chat-personalizar"
          onClick={() => setPersonalizando(true)}
        >
          <Icon name="palette" size={17} /> Personalizar
        </button>
      </PageHeader>
      {personalizando && (
        <PainelAparencia onFechar={() => setPersonalizando(false)} />
      )}
      {erro && (
        <p role="alert">
          {erro}
          <button type="button" onClick={carregar}>
            Tentar novamente
          </button>
        </p>
      )}
      <section className="chat-workspace" aria-label="Mensagens">
        <aside className={`chat-inbox${ativa ? " has-conversation" : ""}`}>
          <div className="chat-inbox-heading">
            <h2>Mensagens</h2>
            <button type="button" className="mini-btn" onClick={carregar}>
              Atualizar
            </button>
          </div>
          <label className="chat-search">
            <span className="sr-only">Buscar conversa</span>
            <input
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar conversa"
            />
          </label>
          {carregando && <p role="status">Carregando conversas.</p>}
          <ListaConversas
            conversas={filtradas}
            selecionada={selecionada}
            onSelecionar={(id) => setParams({ conversa: String(id) })}
          />
          {!carregando && !filtradas.length && (
            <p className="chat-empty-search">
              Suas conversas aparecem após a confirmação de um vínculo.
            </p>
          )}
        </aside>
        {ativa ? (
          <Thread
            key={ativa.id}
            chat={ativa}
            email={email}
            onVoltar={() => setParams({})}
            onAtualizarLista={carregar}
          />
        ) : (
          <div className="chat-empty-search">
            Selecione uma conversa para consultar ou enviar mensagens.
          </div>
        )}
      </section>
    </div>
  );
}
