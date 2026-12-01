const rotulos = {
  nome: "Nome",
  curso: "Curso",
  periodo: "Período",
  turno: "Turno",
  motivacao: "Motivação",
  expectativa: "Expectativa",
  experiencias: "Experiências",
  outrasInformacoes: "Outras informações",
  genero: "Gênero",
  areas: "Áreas",
  disponibilidade: "Disponibilidade",
  bolsistaProuni: "Bolsista ProUni",
  deOutraCidade: "De outra cidade",
  declaraPrimeiroPeriodo: "Declara primeiro período",
  interesses: "Interesses",
  requisitos: "Requisitos",
  preferenciaGenero: "Preferência de gênero",
};
function texto(v) {
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  if (Array.isArray(v)) return v.map(texto).join(", ");
  if (v && typeof v === "object")
    return v.descricao
      ? `${v.descricao}: ${texto(v.cumpre)}`
      : v.modo
        ? v.modo === "sem_preferencia"
          ? "Sem preferência"
          : texto(v.generos)
        : Object.entries(v)
            .map(([k, x]) => `${k}: ${texto(x)}`)
            .join("; ");
  return String(v ?? "Não informado");
}
export default function HistoricoCandidatura({ respostas }) {
  const edicoes = respostas?._servidor?.edicoes || [];
  return (
    <section>
      <h2>Histórico de respostas</h2>
      {!edicoes.length ? (
        <p>Nenhuma alteração registrada.</p>
      ) : (
        edicoes.map((e) => (
          <details key={e.versao}>
            <summary>
              Versão {e.versao} — substituída em{" "}
              {new Date(e.em).toLocaleString("pt-BR")} por {e.por}
            </summary>
            <dl>
              {Object.entries(e.respostas)
                .filter(([k]) => k !== "extras" && k !== "_servidor")
                .map(([k, v]) => (
                  <div key={k}>
                    <dt>{rotulos[k] || k}</dt>
                    <dd>{texto(v)}</dd>
                  </div>
                ))}
              {Object.entries(e.respostas.extras || {}).map(([id, v]) => (
                <div key={id}>
                  <dt>
                    {e.formulario?.perguntas?.find((p) => p.id === id)
                      ?.enunciado || id}
                  </dt>
                  <dd>{texto(v)}</dd>
                </div>
              ))}
            </dl>
          </details>
        ))
      )}
    </section>
  );
}
