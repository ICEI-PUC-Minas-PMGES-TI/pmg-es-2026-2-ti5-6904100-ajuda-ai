import { escolherCiclo } from "./resolverAluno.js";

/** Uma fotografia aplicada somente enquanto conta e ciclo continuam vigentes. */
export async function consultarContextoAluno({ api, email, codigo, vigente }) {
  if (!vigente()) return null;
  const [perfil, programas, permissoesFeed] = await Promise.all([
    api.perfilAluno(),
    api.programasAluno(),
    api.permissoesFeed(email),
  ]);
  if (!vigente()) return null;
  const programa = codigo || escolherCiclo(programas);
  if (codigo && (!/^\d{4}\/[12]$/.test(codigo) || !programas.some(p => p.codigo === codigo))) {
    const erro = new Error('O programa solicitado não está disponível para sua conta. Selecione um programa disponível.');
    erro.programas = programas;
    throw erro;
  }
  const situacao =
    programa || programas.length === 0
      ? await api.situacao(email, programa)
      : null;
  return vigente()
    ? { perfil, programas, permissoesFeed, programa, situacao }
    : null;
}
