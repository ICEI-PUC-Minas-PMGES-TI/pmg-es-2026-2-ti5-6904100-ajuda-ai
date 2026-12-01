const STORAGE_KEY = 'ajudaai.lojinha.resgates-pendentes.v1';
const STORAGE_LOCK = 'ajudaai.lojinha.resgates-pendentes';
const ERROS_DEFINITIVOS = new Set([400, 401, 403, 404, 409, 422]);

function novaChaveIdempotencia() {
  if (!globalThis.crypto?.randomUUID) {
    throw new Error('Este navegador não permite gerar uma chave segura para o resgate.');
  }
  return globalThis.crypto.randomUUID();
}

function armazenamentoPadrao() {
  try {
    if (typeof localStorage === 'undefined') throw new Error('localStorage indisponível');
    return localStorage;
  } catch {
    throw new Error('O armazenamento local necessário para proteger o resgate não está disponível.');
  }
}

function lerOperacoes(storage) {
  let conteudo;
  try {
    conteudo = storage.getItem(STORAGE_KEY);
  } catch {
    throw new Error('Não foi possível ler o registro local de resgates.');
  }
  if (conteudo === null) return [];

  let estado;
  try {
    estado = JSON.parse(conteudo);
  } catch {
    throw new Error('O registro local de resgates está inválido; nenhum resgate foi enviado.');
  }
  if (
    estado?.versao !== 1
    || !Array.isArray(estado.operacoes)
    || !estado.operacoes.every((item) =>
      typeof item?.usuario === 'string'
      && typeof item?.recompensaId === 'string'
      && typeof item?.chave === 'string',
    )
  ) {
    throw new Error('O registro local de resgates está inválido; nenhum resgate foi enviado.');
  }
  return estado.operacoes;
}

function salvarOperacoes(storage, operacoes) {
  try {
    if (operacoes.length) {
      storage.setItem(STORAGE_KEY, JSON.stringify({ versao: 1, operacoes }));
    } else {
      storage.removeItem(STORAGE_KEY);
    }
  } catch {
    throw new Error('Não foi possível atualizar o registro local de resgates.');
  }
}

function normalizarUsuario(usuario) {
  const normalizado = typeof usuario === 'string' ? usuario.trim().toLowerCase() : '';
  if (!normalizado) throw new Error('Não foi possível identificar a conta do aluno.');
  return normalizado;
}

/**
 * localStorage não tem leitura e gravação atômicas entre abas: sem Web Locks,
 * duas abas poderiam gerar chaves diferentes para o mesmo resgate e debitar
 * duas vezes. Por isso o resgate é recusado quando não há como coordenar.
 */
async function executarComBloqueio(locks, acao) {
  if (typeof locks?.request !== 'function') {
    throw new Error(
      'Este navegador não permite proteger o resgate contra envios duplicados entre abas. '
      + 'Atualize o navegador ou use outro para resgatar.',
    );
  }
  return locks.request(STORAGE_LOCK, { mode: 'exclusive' }, acao);
}

export function criarOperacaoResgate({
  storage,
  criarChave = novaChaveIdempotencia,
  locks = globalThis.navigator?.locks,
} = {}) {
  const obterStorage = () => storage ?? armazenamentoPadrao();

  return {
    chavePara(usuario, recompensaId) {
      const conta = normalizarUsuario(usuario);
      const recompensa = String(recompensaId);
      if (!recompensa) throw new Error('Recompensa inválida para o resgate.');

      return executarComBloqueio(locks, async () => {
        const local = obterStorage();
        const operacoes = lerOperacoes(local);
        const existente = operacoes.find(
          (item) => item.usuario === conta && item.recompensaId === recompensa,
        );
        if (existente) return existente.chave;

        const chave = criarChave();
        salvarOperacoes(local, [
          ...operacoes,
          { usuario: conta, recompensaId: recompensa, chave },
        ]);
        return chave;
      });
    },
    limpar(usuario, recompensaId, chave) {
      const conta = normalizarUsuario(usuario);
      const recompensa = String(recompensaId);

      return executarComBloqueio(locks, async () => {
        const local = obterStorage();
        const operacoes = lerOperacoes(local);
        const restante = operacoes.filter(
          (item) =>
            item.usuario !== conta
            || item.recompensaId !== recompensa
            || item.chave !== chave,
        );
        if (restante.length === operacoes.length) return false;
        salvarOperacoes(local, restante);
        return true;
      });
    },
  };
}

/** Folga para diferença de relógio entre o navegador e a API. */
const FOLGA_RESGATE_RECUPERADO_MS = 5 * 60 * 1000;

/**
 * A chave pendente sobrevive a uma resposta perdida. Se ela for reaproveitada
 * depois, a API devolve o resgate antigo sem novo débito: o comprovante deve
 * dizer isso, em vez de anunciar um resgate novo.
 */
export function resgateRecuperado(resultado, enviadoEm, folgaMs = FOLGA_RESGATE_RECUPERADO_MS) {
  const criado = new Date(resultado?.criadoEm ?? NaN).getTime();
  return Number.isFinite(criado) && criado < enviadoEm - folgaMs;
}

export function erroRejeicaoDefinitiva(erro) {
  return ERROS_DEFINITIVOS.has(Number(erro?.status));
}

export function criarControleDetalhe() {
  let versao = 0;

  return {
    iniciar() {
      versao += 1;
      return versao;
    },
    invalidar() {
      versao += 1;
    },
    estaAtual(consulta) {
      return consulta === versao;
    },
  };
}
