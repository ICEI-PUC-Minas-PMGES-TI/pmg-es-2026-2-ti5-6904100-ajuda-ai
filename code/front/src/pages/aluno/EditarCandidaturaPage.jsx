import { useEffect, useRef, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { api, getAlunoSession } from "../../api/client";
import PerguntasAdicionais, {
  limparExtras,
  validarExtras,
} from "../../components/PerguntasAdicionais";
import PreferenciaGenero, {
  preferenciaGeneroValida,
} from "../../components/PreferenciaGenero";
import { AREAS_APOIO, DISPONIBILIDADES, GENEROS } from "../cadastro/partes";
import HistoricoCandidatura from "../../components/HistoricoCandidatura";
import "./candidatura-editor.css";

export default function EditarCandidaturaPage() {
  const { programa, email, recarregar } = useOutletContext();
  return (
    <Editor
      key={`${email}:${programa}`}
      programa={programa}
      recarregar={recarregar}
    />
  );
}
function Editor({ programa, recarregar }) {
  const [dados, setDados] = useState(null),
    [respostas, setRespostas] = useState({});
  const [erro, setErro] = useState(""),
    [aviso, setAviso] = useState("");
  const [salvando, setSalvando] = useState(false),
    [confirmar, setConfirmar] = useState(false);
  const vivo = useRef(true),
    token = useRef(getAlunoSession()?.accessToken);
  const vigente = () =>
    vivo.current && token.current === getAlunoSession()?.accessToken;
  async function carregar() {
    setErro("");
    try {
      const d = await api.edicaoCandidatura(programa);
      if (!vigente()) return;
      setDados(d);
      const r = { ...d.registro.respostas };
      delete r._servidor;
      setRespostas(r);
      setConfirmar(false);
    } catch (e) {
      if (vigente()) setErro(e.message);
    }
  }
  useEffect(() => {
    vivo.current = true;
    carregar();
    return () => {
      vivo.current = false;
    };
  }, []);
  function alterar(chave, valor) {
    setRespostas((r) => ({ ...r, [chave]: valor }));
    setConfirmar(false);
    setAviso("");
  }
  async function salvar(e) {
    e.preventDefault();
    setErro("");
    if (
      Object.keys(validarExtras(dados.perguntas, respostas.extras || {}))
        .length ||
      !preferenciaGeneroValida(respostas.preferenciaGenero)
    ) {
      setErro("Confira as perguntas adicionais e a preferência de gênero.");
      return;
    }
    if (!confirmar) {
      setConfirmar(true);
      return;
    }
    setSalvando(true);
    try {
      const d = await api.editarCandidatura(programa, dados.versao, {
        ...respostas,
        extras: limparExtras(dados.perguntas, respostas.extras || {}),
      });
      if (!vigente()) return;
      setDados(d);
      setConfirmar(false);
      setAviso(
        "Respostas salvas. A candidatura aguarda nova análise da coordenação.",
      );
      await recarregar({ silencioso: true });
    } catch (e) {
      if (vigente()) setErro(e.message);
    } finally {
      if (vigente()) setSalvando(false);
    }
  }
  function campo(chave, titulo, { longo = false, ...atributos } = {}) {
    const Tag = longo ? "textarea" : "input";
    return (
      <label className="field-wrap">
        {titulo}
        <Tag
          {...atributos}
          value={respostas[chave] ?? ""}
          onChange={(e) =>
            alterar(
              chave,
              atributos.type === "number"
                ? Number(e.target.value)
                : e.target.value,
            )
          }
        />
      </label>
    );
  }
  function multiplo(chave, titulo, opcoes) {
    const lista = respostas[chave] || [];
    return (
      <fieldset>
        <legend>{titulo}</legend>
        {[...new Set([...opcoes, ...lista])].map((v) => (
          <label key={v} style={{ display: "block" }}>
            <input
              type="checkbox"
              checked={lista.includes(v)}
              onChange={(e) =>
                alterar(
                  chave,
                  e.target.checked
                    ? [...lista, v]
                    : lista.filter((x) => x !== v),
                )
              }
            />
            {v}
          </label>
        ))}
      </fieldset>
    );
  }
  return (
    <section className="aluno-page candidatura-editor">
      <h1>Respostas da candidatura — {programa}</h1>
      <Link to="/aluno/candidatura">Voltar ao acompanhamento</Link>
      {erro && (
        <p role="alert">
          {erro}{" "}
          <button disabled={salvando} onClick={carregar}>
            Recarregar respostas
          </button>
        </p>
      )}
      {aviso && <p role="status">{aviso}</p>}
      {!dados ? (
        !erro && <p>Carregando candidatura…</p>
      ) : (
        <>
          <p>
            Versão {dados.versao}. Alterações são registradas no histórico e
            exigem nova análise. O formulário corresponde à versão utilizada na
            inscrição.
          </p>
          {!dados.podeEditar && <p role="status">{dados.motivoBloqueio}</p>}
          <form onSubmit={salvar}>
            <fieldset disabled={!dados.podeEditar || salvando}>
              {campo("nome", "Nome completo", {
                required: true,
                maxLength: 120,
              })}
              {campo("curso", "Curso", { required: true, maxLength: 120 })}
              {campo("periodo", "Período", {
                required: true,
                type: "number",
                min: dados.tipo === "padrinho" ? 2 : 1,
                max: dados.tipo === "padrinho" ? 12 : 1,
              })}
              {campo("turno", "Turno", { maxLength: 40 })}
              <label className="field-wrap">
                Gênero
                <select
                  required
                  value={respostas.genero || ""}
                  onChange={(e) => alterar("genero", e.target.value)}
                >
                  <option value="">Selecione</option>
                  {[
                    ...new Set([
                      ...GENEROS,
                      ...(respostas.genero ? [respostas.genero] : []),
                    ]),
                  ].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              {campo(
                dados.tipo === "padrinho" ? "motivacao" : "expectativa",
                dados.tipo === "padrinho" ? "Motivação" : "Expectativa",
                { longo: true, required: true, maxLength: 500 },
              )}
              {campo(
                dados.tipo === "padrinho"
                  ? "experiencias"
                  : "outrasInformacoes",
                dados.tipo === "padrinho"
                  ? "Experiências"
                  : "Outras informações",
                { longo: true, maxLength: 300 },
              )}
              {multiplo("areas", "Áreas de apoio", AREAS_APOIO)}
              {multiplo("disponibilidade", "Disponibilidade", DISPONIBILIDADES)}
              <PreferenciaGenero
                valor={respostas.preferenciaGenero}
                onChange={(v) => alterar("preferenciaGenero", v)}
              />
              {[
                "bolsistaProuni",
                "deOutraCidade",
                ...(dados.tipo === "apadrinhado"
                  ? ["declaraPrimeiroPeriodo"]
                  : []),
              ].map((k) => (
                <label key={k} style={{ display: "block" }}>
                  <input
                    type="checkbox"
                    checked={respostas[k] === true}
                    onChange={(e) => alterar(k, e.target.checked)}
                  />
                  {
                    {
                      bolsistaProuni: "Sou bolsista ProUni",
                      deOutraCidade: "Sou de outra cidade",
                      declaraPrimeiroPeriodo: "Declaro que estou no 1º período",
                    }[k]
                  }
                </label>
              ))}
              {!!dados.requisitos.length && (
                <fieldset>
                  <legend>Requisitos do programa</legend>
                  {dados.requisitos.map((r) => (
                    <label key={r.id} style={{ display: "block" }}>
                      <input
                        type="checkbox"
                        required={r.obrigatorio}
                        checked={
                          respostas.requisitos?.some(
                            (x) => x.id === r.id && x.cumpre,
                          ) || false
                        }
                        onChange={(e) =>
                          alterar("requisitos", [
                            ...(respostas.requisitos || []).filter(
                              (x) => x.id !== r.id,
                            ),
                            { id: r.id, cumpre: e.target.checked },
                          ])
                        }
                      />
                      {r.descricao}
                      {r.obrigatorio ? " (obrigatório)" : ""}
                    </label>
                  ))}
                </fieldset>
              )}
              <PerguntasAdicionais
                perguntas={dados.perguntas}
                valores={respostas.extras || {}}
                onChange={(v) => alterar("extras", v)}
              />
              {confirmar && (
                <p role="status">
                  Confirme o envio: sua candidatura voltará a pendente e a
                  conferência anterior será preservada no histórico para nova
                  análise.
                </p>
              )}
              {dados.podeEditar && (
                <button type="submit" disabled={salvando}>
                  {salvando
                    ? "Salvando…"
                    : confirmar
                      ? "Confirmar alterações"
                      : "Revisar alterações"}
                </button>
              )}
            </fieldset>
          </form>
          <HistoricoCandidatura respostas={dados.registro.respostas} />
        </>
      )}
    </section>
  );
}
