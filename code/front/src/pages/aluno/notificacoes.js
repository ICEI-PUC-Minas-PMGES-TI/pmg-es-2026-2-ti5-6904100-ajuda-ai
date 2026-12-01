export const ICONE_NOTIFICACAO = {
  MISSAO_NOVA: 'trophy',
  NIVEL_SUBIU: 'star',
  RESGATE_ENTREGUE: 'checkCircle',
  RESGATE_CANCELADO: 'alert',
  CANDIDATURA_APROVADA: 'checkCircle',
  CANDIDATURA_NAO_APROVADA: 'info',
  VINCULO_CONFIRMADO: 'users',
  CONQUISTA_DESBLOQUEADA: 'trophy',
};

/** Link da notificação (o mesmo do app) para a rota do portal. */
const ROTAS_WEB = {
  '/perfil': '/aluno/perfil',
  '/candidatura': '/aluno/candidatura',
  '/dupla': '/aluno/padrinho',
  '/conquistas': '/aluno/conquistas',
  '/missoes': '/aluno/missoes',
};

export function partesDoLink(link) {
  const vazio = {caminho:null, ciclo:null};
  if (typeof link !== 'string' || !link.startsWith('/') || link.startsWith('//') || /[\\\s]/.test(link)) return vazio;
  try {
    const url = new URL(link, 'https://ajuda-ai.local');
    const ciclos = url.searchParams.getAll('ciclo');
    if (url.origin !== 'https://ajuda-ai.local' || url.hash || ciclos.length > 1 || (ciclos.length && !/^\d{4}\/[12]$/.test(ciclos[0]))) return vazio;
    return {caminho:url.pathname, ciclo:ciclos[0] || null};
  } catch { return vazio; }
}

export function rotaDaNotificacao(link) {
  const { caminho, ciclo } = partesDoLink(link);
  if (!caminho) return null;
  if (!ciclo && ['/candidatura','/dupla'].includes(caminho)) return '/aluno/historico';
  const registro = /^\/(encontros|missoes|lojinha\/resgates)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(caminho);
  const rota = ROTAS_WEB[caminho] || (registro && `/aluno/${registro[1]==='lojinha/resgates'?'resgates':registro[1]}/${registro[2]}`);
  return rota ? `${rota}${ciclo?`?ciclo=${encodeURIComponent(ciclo)}`:''}` : null;
}

export function cicloParaAbrir(link, cicloAtual, programas = []) {
  const { ciclo } = partesDoLink(link);
  if (!ciclo) return null;
  if (!programas.some((p) => p.codigo === ciclo)) throw new Error('O programa desta notificação não está disponível para sua conta. Consulte seu histórico.');
  return ciclo === cicloAtual ? null : ciclo;
}

export function destinoNoApp(link) {
  const { caminho } = partesDoLink(link);
  if (caminho === '/missoes' || caminho?.startsWith('/missoes/')) return 'A execução da missão ocorre no app Ajuda-aí.';
  if (caminho?.startsWith('/encontros/')) return 'Responda ao convite e confirme presença no app Ajuda-aí.';
  return null;
}

export function tempoRelativo(iso, agora = new Date()) {
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return '';
  const minutos = Math.max(0, Math.floor((agora - data) / 60000));
  if (minutos < 1) return 'agora';
  if (minutos < 60) return `há ${minutos} min`;
  const hoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
  const dia = new Date(data.getFullYear(), data.getMonth(), data.getDate());
  const dias = Math.round((hoje - dia) / 86400000);
  if (dias <= 0) return `há ${Math.floor(minutos / 60)} h`;
  if (dias === 1) return 'ontem';
  return `${String(data.getDate()).padStart(2, '0')}/${String(data.getMonth() + 1).padStart(2, '0')}`;
}

export function marcarLidaLocal(estado, id, resposta) {
  return {
    ...estado,
    naoLidas: resposta?.naoLidas ?? Math.max(0, estado.naoLidas - 1),
    itens: estado.itens.map((n) => (n.id === id ? { ...n, lida: true, lidaEm: resposta?.lidaEm ?? n.lidaEm ?? new Date().toISOString() } : n)),
  };
}

/** Marca como lidas as notificações que a tela mostra (o servidor devolve o total real depois). */
export function marcarTodasLocal(estado) {
  const agora = new Date().toISOString();
  return { ...estado, naoLidas: 0, itens: estado.itens.map((n) => (n.lida ? n : { ...n, lida: true, lidaEm: agora })) };
}

/** Junta uma página de notificações mais antigas, sem repetir itens. */
export function juntarPagina(estado, pagina) {
  const ids = new Set(estado.itens.map((n) => n.id));
  return {
    naoLidas: pagina?.naoLidas ?? estado.naoLidas,
    itens: [...estado.itens, ...(pagina?.itens ?? []).filter((n) => !ids.has(n.id))],
    temMais: Boolean(pagina?.temMais),
  };
}

export const NOTIFICACOES_VAZIAS = { naoLidas: 0, itens: [], temMais: false };
