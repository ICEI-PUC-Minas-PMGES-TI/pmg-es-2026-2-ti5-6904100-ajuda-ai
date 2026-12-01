export function criarControleFotoPerfil(atualizarEstado) {
  let versao = 0;

  return {
    iniciarConsulta() {
      versao += 1;
      return versao;
    },
    atualizar(url) {
      versao += 1;
      atualizarEstado(url || null);
    },
    atualizarSeAtual(consulta, url) {
      if (consulta !== versao) return false;
      atualizarEstado(url || null);
      return true;
    },
  };
}
