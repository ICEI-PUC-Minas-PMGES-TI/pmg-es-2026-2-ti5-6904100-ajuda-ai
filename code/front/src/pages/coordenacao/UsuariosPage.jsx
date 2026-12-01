import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import Icon from '../../components/Icon';
import Modal from '../../components/Modal';
import { useToast } from '../../components/Toast';
import CandidaturaDetalhe from './CandidaturaDetalhe';
import { Avatar, DefinirPadrinho, ROTULO_SITUACAO_COORD, situacaoTom } from './comum';
import './usuarios.css';

const PAPEIS = [
  { valor: '', rotulo: 'Todos os papéis' },
  { valor: 'candidato', rotulo: 'Candidatos' },
  { valor: 'padrinho', rotulo: 'Padrinhos' },
  { valor: 'apadrinhado', rotulo: 'Apadrinhados' },
];

const ROTULO_PAPEL = { candidato: 'Candidato', padrinho: 'Padrinho', apadrinhado: 'Apadrinhado' };

function normalizar(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export default function UsuariosPage() {
  const [params, setParams] = useSearchParams();
  const programa = params.get('programa') || '';
  const papel = params.get('papel') || '';
  const situacao = params.get('situacao') || '';
  const mostrarToast = useToast();
  const [usuarios, setUsuarios] = useState(null);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [vincular, setVincular] = useState(null);
  const requisicao = useRef(0);
  /** Participante cujo perfil (papel, respostas, situação, grupo) está aberto. */
  const [perfil, setPerfil] = useState(null);

  const carregar = useCallback(async () => {
    const atual = ++requisicao.current;
    setErro('');
    setUsuarios(null);
    try {
      const lista = await api.usuarios(programa || undefined);
      if (atual === requisicao.current) setUsuarios(lista);
    } catch (error) {
      if (atual === requisicao.current) setErro(error.message || 'Não foi possível carregar os usuários.');
    }
  }, [programa]);

  useEffect(() => {
    carregar();
    return () => { requisicao.current += 1; };
  }, [carregar]);

  function filtrar(chave, valor) {
    const novos = new URLSearchParams(params);
    if (valor) novos.set(chave, valor);
    else novos.delete(chave);
    setParams(novos, { replace: true });
  }

  function limparFiltros() {
    const novos = new URLSearchParams(params);
    novos.delete('papel');
    novos.delete('situacao');
    setParams(novos, { replace: true });
    setBusca('');
  }

  function atalho(valor) {
    if (valor === 'todos') {
      limparFiltros();
      return;
    }
    const novos = new URLSearchParams(params);
    novos.delete('papel');
    novos.delete('situacao');
    if (valor === 'aguardando') {
      if (situacao !== 'apadrinhado_aguardando') novos.set('situacao', 'apadrinhado_aguardando');
    } else if (papel !== valor) novos.set('papel', valor);
    setParams(novos, { replace: true });
    setBusca('');
  }

  const padrinhos = useMemo(() => (usuarios || []).filter((u) => u.situacao === 'candidatura_aprovada_aguardando_matching' || u.situacao === 'padrinho_ativo'), [usuarios]);
  const situacoesPresentes = useMemo(() => Array.from(new Set((usuarios || []).map((u) => u.situacao))), [usuarios]);
  const lista = useMemo(() => {
    const termo = normalizar(busca.trim());
    return (usuarios || []).filter((u) =>
      (!papel || u.papel === papel)
      && (!situacao || u.situacao === situacao)
      && (!termo || [u.nome, u.email, u.curso, u.grupo, u.periodo ? `${u.periodo}º` : ''].some((c) => normalizar(c).includes(termo))));
  }, [usuarios, papel, situacao, busca]);

  const contagem = useMemo(() => {
    const base = { todos: usuarios?.length || 0, candidato: 0, padrinho: 0, apadrinhado: 0, aguardando: 0 };
    (usuarios || []).forEach((u) => {
      base[u.papel] = (base[u.papel] || 0) + 1;
      if (u.situacao === 'apadrinhado_aguardando') base.aguardando += 1;
    });
    return base;
  }, [usuarios]);

  return (
    <section className="users-page users-directory">
      <header className="dash-header">
        <div>
          <h1>Usuários</h1>
          <p>Encontre participantes, acompanhe a situação de cada um e gerencie seus vínculos.</p>
        </div>
      </header>

      <div className="users-summary">
        {[
          ['todos', 'Todos os participantes', 'Candidatos, padrinhos e apadrinhados', 'groups', !papel && !situacao && !busca],
          ['padrinho', 'Padrinhos', 'Alunos que oferecem apoio', 'person', papel === 'padrinho'],
          ['apadrinhado', 'Apadrinhados', 'Alunos que recebem apoio', 'users', papel === 'apadrinhado'],
          ['aguardando', 'Aguardando padrinho', 'Apadrinhados aprovados sem vínculo', 'link', situacao === 'apadrinhado_aguardando'],
        ].map(([valor, titulo, detalhe, icone, ativo]) => (
          <button key={valor} type="button" className={`summary-tile${ativo ? ' active' : ''}${valor === 'aguardando' ? ' warn' : ''}`} aria-pressed={ativo} onClick={() => atalho(valor)}>
            <span className="directory-metric-label">{titulo}<Icon name={icone} size={18} /></span>
            <strong>{usuarios ? contagem[valor] : '—'}</strong><small>{detalhe}</small>
          </button>
        ))}
      </div>

      <section className="directory-panel" aria-labelledby="directory-title">
      <header className="directory-heading"><div><h2 id="directory-title">Participantes <span>{usuarios ? usuarios.length : '—'}</span></h2><p>Todos os perfis do ciclo, em um só lugar.</p></div>{(busca || papel || situacao) && <button type="button" className="directory-reset" onClick={limparFiltros}><Icon name="close" size={14} /> Limpar filtros</button>}</header>
      <div className="cand-tools users-tools">
        <label className="search-field">
          <Icon name="search" size={17} />
          <span className="sr-only">Buscar usuário</span>
          <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome, e-mail, curso ou grupo…" />
        </label>
        <label className="filter-select">
          <Icon name="users" size={16} />
          <span className="sr-only">Filtrar por papel</span>
          <select value={papel} onChange={(e) => filtrar('papel', e.target.value)}>
            {PAPEIS.map((p) => <option key={p.valor} value={p.valor}>{p.rotulo}</option>)}
          </select>
        </label>
        <label className="filter-select">
          <Icon name="filter" size={16} />
          <span className="sr-only">Filtrar por situação</span>
          <select value={situacao} onChange={(e) => filtrar('situacao', e.target.value)}>
            <option value="">Todas as situações</option>
            {Object.entries(ROTULO_SITUACAO_COORD)
              .filter(([valor]) => situacoesPresentes.includes(valor) || valor === situacao)
              .map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}
          </select>
        </label>
      </div>

      {usuarios && <div className="directory-results" role="status">{lista.length} {lista.length === 1 ? 'participante encontrado' : 'participantes encontrados'}{usuarios.length !== lista.length ? ` de ${usuarios.length}` : ''}</div>}

      {erro && <div className="dash-inline-error" role="alert">{erro}<button type="button" onClick={carregar}>Tentar novamente</button></div>}
      {!usuarios && !erro && <div className="coord-state" role="status"><div className="coord-spinner" aria-hidden="true" /><p>Carregando usuários…</p></div>}
      {usuarios && lista.length === 0 && <div className="directory-empty"><Icon name="userSearch" size={30} /><h3>Nenhum participante encontrado</h3><p>{usuarios.length ? 'Tente outro nome ou ajuste os filtros da busca.' : 'Os participantes aparecerão aqui quando entrarem neste ciclo.'}</p>{(busca || papel || situacao) && <button type="button" className="mini-btn" onClick={limparFiltros}>Limpar filtros</button>}</div>}

      {usuarios && lista.length > 0 && (
        <div className="users-table-wrap">
          <table className="users-table">
            <caption className="sr-only">Participantes do programa</caption>
            <thead>
              <tr>
                <th scope="col">Participante</th>
                <th scope="col">Curso</th>
                <th scope="col">Papel</th>
                <th scope="col">Situação</th>
                <th scope="col">Grupo</th>
                <th scope="col"><span className="sr-only">Ações</span></th>
              </tr>
            </thead>
            <tbody>
              {lista.map((u) => (
                <tr key={u.id}>
                  <td data-label="Participante">
                    <span className="user-cell">
                      <Avatar pessoa={u} />
                      <span><strong>{u.nome}</strong><small>{u.email}</small></span>
                    </span>
                  </td>
                  <td data-label="Curso"><span className="directory-course">{u.curso || 'Curso não informado'}{u.periodo && <small>{u.periodo}º período</small>}</span></td>
                  <td data-label="Papel"><span className={`directory-role ${u.papel}`}>{ROTULO_PAPEL[u.papel] || u.papel}</span>{u.papel === 'padrinho' && <small className="directory-capacity">{u.apadrinhados || 0} {u.apadrinhados === 1 ? 'apadrinhado' : 'apadrinhados'}</small>}</td>
                  <td data-label="Situação"><span className={`status-pill ${situacaoTom(u.situacao)}`}>{ROTULO_SITUACAO_COORD[u.situacao] || u.situacao}</span></td>
                  <td data-label="Grupo">{u.grupo ? <span className="directory-group"><Icon name="groups" size={14} />{u.grupo}</span> : <span className="directory-no-group">Sem grupo</span>}</td>
                  <td className="user-actions">
                    <button type="button" className="mini-btn" onClick={() => setPerfil(u)} aria-label={`Ver perfil de ${u.nome}`}>
                      <Icon name="eye" size={14} /> Ver perfil
                    </button>
                    {u.situacao === 'apadrinhado_aguardando' && (
                      <button type="button" className="mini-btn primary" onClick={() => setVincular(u)}><Icon name="link" size={14} /> Definir padrinho</button>
                    )}
                    {u.papel !== 'apadrinhado' && (
                      <Link className="mini-btn" to={`/coordenacao/candidaturas?${new URLSearchParams({ ...(programa ? { programa } : {}), ...(u.papel === 'padrinho' ? { status: 'aprovadas' } : {}), id: String(u.id) })}`}>
                        Ver candidatura <Icon name="arrow" size={14} />
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </section>

      {perfil && (
        <Modal
          titulo="Perfil do participante"
          descricao={`${perfil.nome} · ${ROTULO_PAPEL[perfil.papel] || perfil.papel} · ${ROTULO_SITUACAO_COORD[perfil.situacao] || perfil.situacao}${perfil.grupo ? ` · ${perfil.grupo}` : ''}`}
          tamanho="lg"
          onFechar={() => setPerfil(null)}
        >
          <CandidaturaDetalhe
            id={perfil.id}
            programa={perfil.programa}
            modoApadrinhado={perfil.papel === 'apadrinhado'}
            onFechar={() => setPerfil(null)}
            onAtualizado={(_atualizado, mensagem) => {
              if (mensagem) mostrarToast(mensagem, 'sucesso');
              carregar();
            }}
          />
        </Modal>
      )}

      {vincular && (
        <Modal titulo="Definir padrinho" descricao={`${vincular.nome} · ${vincular.curso}`} onFechar={() => setVincular(null)}>
          <DefinirPadrinho
            apadrinhado={vincular}
            programa={vincular.programa}
            padrinhos={padrinhos}
            onVinculado={(res) => {
              setVincular(null);
              mostrarToast(`${res.apadrinhado?.nome || vincular.nome} vinculado(a) a ${res.padrinho?.nome} (${res.padrinho?.grupo || res.apadrinhado?.grupo}).`, 'sucesso');
              carregar();
            }}
          />
        </Modal>
      )}
    </section>
  );
}
