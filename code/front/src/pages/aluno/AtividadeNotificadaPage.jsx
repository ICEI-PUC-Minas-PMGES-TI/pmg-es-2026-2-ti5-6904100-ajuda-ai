import { useEffect, useState } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from "react-router-dom";
import { api, getAlunoSession } from "../../api/client";

export default function AtividadeNotificadaPage({ tipo }) {
  const { id } = useParams(),
    { programa, email } = useOutletContext();
  return (
    <Registro
      key={`${email}:${programa}:${tipo}:${id}`}
      tipo={tipo}
      id={id}
      programa={programa}
    />
  );
}
function Registro({ tipo, id, programa }) {
  const [dados, setDados] = useState(null),
    [erro, setErro] = useState("");
  const location = useLocation(),
    navigate = useNavigate();
  useEffect(() => {
    let ativo = true;
    const token = getAlunoSession()?.accessToken;
    const consulta =
      tipo === "encontro"
        ? api.encontroAluno(id)
        : tipo === "resgate"
          ? api.comprovanteLojinhaAluno(id)
          : api.missoesAluno();
    consulta
      .then((d) => {
        if (!ativo || token !== getAlunoSession()?.accessToken) return;
        const ciclo = d.programa || d.ciclo;
        const solicitado = new URLSearchParams(location.search).get("ciclo");
        if (ciclo && ciclo !== programa) {
          if ((tipo === "encontro" || tipo === "resgate") && !solicitado) {
            navigate(
              `${location.pathname}?ciclo=${encodeURIComponent(ciclo)}`,
              { replace: true },
            );
            return;
          }
          throw new Error(
            "O registro não pertence ao programa selecionado. Consulte o histórico do programa original.",
          );
        }
        if (tipo === "missao" && id) {
          const missao = d.missoes?.find((m) => m.id === id);
          if (!missao)
            throw new Error(
              "Missão indisponível para sua participação: pode ter encerrado ou mudado de público.",
            );
          setDados(missao);
        } else setDados(d);
      })
      .catch((e) => {
        if (ativo && token === getAlunoSession()?.accessToken)
          setErro(
            [403, 404].includes(e.status)
              ? "Este registro não está disponível para sua conta."
              : e.message,
          );
      });
    return () => {
      ativo = false;
    };
  }, [tipo, id, programa, location.pathname, location.search, navigate]);
  const titulo =
    tipo === "encontro"
      ? "Encontro"
      : tipo === "resgate"
        ? "Comprovante do resgate"
        : "Missão";
  return (
    <section className="aluno-page">
      <h1>{titulo}</h1>
      <Link to="/aluno/historico">Histórico de participação</Link>
      {erro ? (
        <p role="alert">{erro}</p>
      ) : !dados ? (
        <p role="status">Consultando registro…</p>
      ) : (
        <article>
          <p>
            {tipo === "resgate" && !dados.programa
              ? "Programa não identificado no registro legado."
              : `Programa ${dados.programa || dados.ciclo || programa}`}
          </p>
          {tipo === "encontro" ? (
            <>
              <h2>{dados.local?.nome || "Encontro do programa"}</h2>
              <p>{dados.descricao}</p>
              <p>Organizador: {dados.organizador?.nome}</p>
              <p>
                De {new Date(dados.inicio).toLocaleString("pt-BR")} até{" "}
                {new Date(dados.fim).toLocaleString("pt-BR")}
              </p>
              <p>Situação: {dados.status}</p>
              <p>
                Responda ao convite, acompanhe alterações e confirme presença no
                app Ajuda-aí.
              </p>
            </>
          ) : tipo === "resgate" ? (
            <>
              <h2>{dados.nome}</h2>
              <p>Código: {dados.codigo || dados.id}</p>
              <p>Situação: {dados.situacao}</p>
              <p>Valor: {dados.custoXp} moedas</p>
              <p>{dados.condicoesRetirada}</p>
              <Link to="/aluno/lojinha">Lojinha e histórico de resgates</Link>
            </>
          ) : (
            <>
              <p>
                A execução e a coleta de recompensas das missões ocorrem no app
                Ajuda-aí.
              </p>
              {(id ? [dados] : dados.missoes || []).map((m) => (
                <section key={m.id}>
                  <h2>{m.titulo}</h2>
                  <p>{m.descricao}</p>
                  <p>
                    {m.xp} XP · Situação: {m.status}
                  </p>
                  {m.fim && (
                    <p>Até {new Date(m.fim).toLocaleString("pt-BR")}</p>
                  )}
                </section>
              ))}
              {!id && !dados.missoes?.length && (
                <p>Nenhuma missão disponível para sua participação.</p>
              )}
            </>
          )}
        </article>
      )}
    </section>
  );
}
