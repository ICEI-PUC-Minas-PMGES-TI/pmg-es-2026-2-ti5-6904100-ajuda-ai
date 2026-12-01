import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { api, getStoredToken } from '../../api/client';
import { acompanharMatching } from './acompanharMatching';
import { textoPreferenciaGenero } from '../../components/PreferenciaGenero';
import Icon from '../../components/Icon';
import ParesRecusadosMatching, {HistoricoParMatching, ValidadeSugestaoMatching} from '../../components/ParesRecusadosMatching';
import RelatorioMatching from '../../components/RelatorioMatching';
import DiagnosticoMatching from '../../components/DiagnosticoMatching';
import GruposMatching from '../../components/GruposMatching';
import Modal from '../../components/Modal';
import { useToast } from '../../components/Toast';
import './matching.css';

const STATUS = [
  ['pendente', 'Pendentes'],
  ['aprovada', 'Aprovadas'],
  ['recusada', 'Recusadas'],
  ['obsoleta', 'Desatualizadas'],
];

const TIPOS_CRITERIO = [
  { valor: 'sim_nao', rotulo: 'Sim / Não' },
  { valor: 'escolha_unica', rotulo: 'Escolha única' },
  { valor: 'multipla_escolha', rotulo: 'Múltipla escolha' },
];

const OPERACOES = [
  { valor: 'igualdade', rotulo: 'Igualdade' },
  { valor: 'intersecao', rotulo: 'Interseção' },
  { valor: 'diferenca', rotulo: 'Diferença' },
];

function percentual(valor) {
  const pontos = Number(valor || 0) * 100;
  return pontos > 0 && pontos < 0.01 ? '<0,01%' : `${new Intl.NumberFormat('pt-BR', {maximumFractionDigits: 2}).format(pontos)}%`;
}

function dataHora(valor) {
  if (!valor) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(valor));
}

function nomePessoa(pessoa) {
  return pessoa?.nome || pessoa?.respostas?.nome || pessoa?.usuarioId || 'Participante';
}

function rotuloTipo(tipo) {
  return TIPOS_CRITERIO.find((t) => t.valor === tipo)?.rotulo || tipo || '—';
}

function CampoPessoa({ pessoa, titulo }) {
  const respostas = pessoa?.respostas || {};
  return (
    <article className="matching-person">
      <span className="matching-role">{titulo}</span>
      <h3>{nomePessoa(pessoa)}</h3>
      <p>{pessoa?.email || pessoa?.usuarioId}</p>
      <dl>
        <div><dt>Curso</dt><dd>{pessoa?.curso || respostas.curso || '—'}</dd></div>
        <div><dt>Período</dt><dd>{pessoa?.periodo || respostas.periodo || '—'}</dd></div>
        <div><dt>Candidatura</dt><dd>{pessoa?.status || '—'}</dd></div>
      </dl>
    </article>
  );
}

function valorCriterio(valor) {
  if (Array.isArray(valor)) return valor.join(', ');
  if (valor && typeof valor === 'object' && 'modo' in valor) return textoPreferenciaGenero(valor);
  if (typeof valor === 'boolean') return valor ? 'Sim' : 'Não';
  return valor == null ? 'Não informado' : String(valor);
}

export function Explicacao({ explicacao }) {
  const criterios = explicacao?.criterios || [];
  return (
    <section className="matching-explanation">
      <div className="matching-score-head">
        <div>
          <h3>{explicacao?.politicaVersao ? 'Aderência comprovada' : 'Compatibilidade calculada'}</h3>
          <p>Este score descreve o cálculo configurado; não é probabilidade de sucesso.</p>
        </div>
        <strong>{percentual(explicacao?.score)}</strong>
      </div>
      {explicacao?.politicaVersao ? <div className="matching-help">
        <p><strong>Cobertura dos dados: {percentual(explicacao.cobertura)}</strong> · Afinidade entre os dados avaliáveis: {explicacao.afinidade == null ? 'Sem dados avaliáveis' : percentual(explicacao.afinidade)}.</p>
        <p>{explicacao.pesoConhecido} de {explicacao.pesoConfigurado} pontos de critérios conhecidos. Neutralidades: {explicacao.pesoNeutro}. Dados ausentes não comprovam afinidade.</p>
        {explicacao.viabilidade === 'inviavel' && <p role="alert">O par não atende a uma condição obrigatória.</p>}
        {explicacao.viabilidade === 'dados_insuficientes' && <p role="alert">Faltam dados para conferir uma condição obrigatória.</p>}
        {explicacao.distribuicao?.padrinho && <p>Ocupação deste padrinho: {explicacao.distribuicao.padrinho.confirmados} vínculo(s) confirmado(s) + {explicacao.distribuicao.padrinho.sugeridos} sugestão(ões), total projetado {explicacao.distribuicao.padrinho.totalProjetado}/{explicacao.distribuicao.padrinho.limite}. Equilíbrio considerado após a qualidade.</p>}
      </div> : <p className="matching-help">Cálculo histórico: cobertura dos dados não registrada nesta versão.</p>}
      <div className="matching-criteria-results">
        {criterios.map((criterio, index) => (
          <article key={`${criterio.criterioPadrinhoId || criterio.campoPadrinho}-${index}`}>
            <div>
              <strong>
                {criterio.rotuloPadrinho
                  || criterio.nomePadrinho
                  || criterio.campoPadrinho
                  || `Critério ${criterio.criterioPadrinhoId || index + 1}`}
              </strong>
              <span>Peso {criterio.peso}{criterio.cobertura != null && criterio.cobertura < 1 ? ` · Dados conhecidos: ${percentual(criterio.cobertura)}` : ''}{criterio.obrigatorio && ' · Correspondência obrigatória'}</span>
            </div>
            {!criterio.considerado ? (
              <p>{criterio.motivo === 'sem_preferencia' ? 'Sem preferência declarada.' : criterio.motivo === 'vivencia_nao_aplicavel' ? 'Vivência não aplicável ao par.' : 'Não considerado: dados insuficientes.'}</p>
            ) : (
              <>
                <p className={criterio.compativel ? 'matching-ok' : 'matching-no'}>
                  {criterio.atendimento > 0 && criterio.atendimento < 1 ? 'Parcialmente atendida' : criterio.compativel ? 'Compatível' : criterio.fator > 0 ? 'Parcialmente atendida' : 'Sem correspondência'}
                  {' · '}contribuição {criterio.contribuicao}/{criterio.peso}
                </p>
                <small>
                  Padrinho: {valorCriterio(criterio.valorPadrinho)}
                  {' · '}Apadrinhado: {valorCriterio(criterio.valorApadrinhado)}
                </small>
              </>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

function DetalheSugestao({ id, onFechar, onAlterado }) {
  const toast = useToast();
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [acao, setAcao] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [motivo, setMotivo] = useState('');
  const vida = useRef(0);
  const emDecisao = useRef(false);

  useEffect(() => {
    let ativo = true;
    vida.current++;
    api.sugestaoMatching(id)
      .then((resposta) => { if (ativo) setDados(resposta); })
      .catch((e) => { if (ativo) setErro(e.message); });
    return () => { ativo = false; vida.current++; };
  }, [id]);

  async function decidir(tipo) {
    if (emDecisao.current) return;
    emDecisao.current = true;
    const consulta = vida.current;
    setAcao(tipo);
    setErro('');
    try {
      if (tipo === 'aprovar') await api.aprovarSugestaoMatching(id);
      else await api.recusarSugestaoMatching(id, motivo.trim());
      if (consulta !== vida.current) return;
      toast(tipo === 'aprovar' ? 'Match aprovado e vínculo confirmado.' : 'Sugestão recusada.', 'sucesso');
      onAlterado();
      onFechar();
    } catch (e) {
      if (consulta !== vida.current) return;
      setErro(e.message || 'Não foi possível registrar a decisão.');
      setConfirmar('');
      api.sugestaoMatching(id).then(d => {if (consulta === vida.current) setDados(d);}).catch(() => {});
    } finally {
      emDecisao.current = false;
      if (consulta === vida.current) setAcao('');
    }
  }

  if (!dados && !erro) {
    return <Modal titulo="Comparar candidatos" onFechar={onFechar}><p role="status">Carregando comparação…</p></Modal>;
  }

  return (
    <>
      <Modal
        titulo="Comparar candidatos"
        descricao={`Programa ${dados?.padrinho?.programa || dados?.apadrinhado?.programa || ''}`}
        onFechar={onFechar}
        tamanho="lg"
        className="matching-detail-modal"
        acoes={dados?.status === 'pendente' && dados?.podeAprovar !== false ? (
          <>
            <button type="button" className="danger-button" onClick={() => setConfirmar('recusar')}>
              Recusar sugestão
            </button>
            <button type="button" className="primary-button inline" onClick={() => setConfirmar('aprovar')}>
              <Icon name="check" size={16} /> Aprovar este par
            </button>
          </>
        ) : null}
      >
        {erro && <p className="dash-inline-error" role="alert">{erro}</p>}
        {dados && (
          <>
            <div className="matching-compare">
              <CampoPessoa pessoa={dados.padrinho} titulo="Padrinho" />
              <span className="matching-compare-link"><Icon name="link" size={22} /></span>
              <CampoPessoa pessoa={dados.apadrinhado} titulo="Apadrinhado" />
            </div>
            <div className="matching-capacity">
              <p>
                <strong>Padrinho:</strong>{' '}
                {dados.capacidade
                  ? `${dados.capacidade.padrinho.restante} de ${dados.capacidade.padrinho.limite} vaga(s) restante(s)`
                  : 'capacidade indisponível'}
              </p>
              <p>
                <strong>Apadrinhado:</strong>{' '}
                {dados.capacidade
                  ? `${dados.capacidade.apadrinhado.restante} de ${dados.capacidade.apadrinhado.limite} vaga(s) restante(s)`
                  : 'capacidade indisponível'}
              </p>
            </div>
            <ValidadeSugestaoMatching dados={dados} />
            <Explicacao explicacao={dados.explicacao} />
            <HistoricoParMatching eventos={dados.historicoPar} />
            {dados.status !== 'pendente' && dados.status !== 'obsoleta' && (
              <p className="matching-decision">
                Decisão: <strong>{dados.status}</strong> por {dados.decididaPor || '—'} em {dataHora(dados.decididaEm)}.
                {dados.motivoDecisao ? ` Motivo: ${dados.motivoDecisao}` : ''}
              </p>
            )}
            {dados.status === 'aprovada' && (
              <p className="matching-chat-note">
                <Icon name="chat" size={16} /> Conversas privada e de grupo disponíveis para este vínculo.
              </p>
            )}
          </>
        )}
      </Modal>
      {confirmar && (
        <Modal
          titulo={confirmar === 'aprovar' ? 'Confirmar este match?' : 'Recusar esta sugestão?'}
          descricao={confirmar === 'aprovar'
            ? `Será criado o vínculo entre ${nomePessoa(dados?.padrinho)} e ${nomePessoa(dados?.apadrinhado)}. As condições serão revalidadas no servidor.`
            : 'O par ficará fora das próximas sugestões deste ciclo até a coordenação escolher Reconsiderar par. A recusa não reprova as candidaturas nem remove vínculos existentes.'}
          onFechar={() => setConfirmar('')}
          acoes={(
            <>
              <button type="button" className="ghost-button" onClick={() => setConfirmar('')}>Cancelar</button>
              <button
                type="button"
                className={confirmar === 'aprovar' ? 'primary-button inline' : 'danger-button'}
                disabled={Boolean(acao)}
                onClick={() => decidir(confirmar)}
              >
                {acao ? 'Registrando…' : confirmar === 'aprovar' ? 'Confirmar match' : 'Confirmar recusa'}
              </button>
            </>
          )}
        >
          {confirmar === 'recusar' && (
            <label className="field-label">
              Motivo administrativo (opcional)
              <textarea maxLength={1000} rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            </label>
          )}
          {erro && <p className="form-error" role="alert">{erro}</p>}
        </Modal>
      )}
    </>
  );
}

function rascunhoCriterioVazio() {
  return {
    nome: '',
    descricao: '',
    enunciadoPadrao: '',
    tipo: 'escolha_unica',
    alternativas: [{ id: '', rotulo: '' }, { id: '', rotulo: '' }],
    ativo: true,
  };
}

function EditorCriterioModal({ inicial, onFechar, onSalvo }) {
  const toast = useToast();
  const editando = Boolean(inicial?.id);
  const versao = inicial?.versao || inicial?.versoes?.[0];
  const [form, setForm] = useState(() => {
    if (!inicial) return rascunhoCriterioVazio();
    return {
      nome: inicial.nome || '',
      descricao: inicial.descricao || '',
      enunciadoPadrao: versao?.enunciadoPadrao || '',
      tipo: versao?.tipo || 'escolha_unica',
      alternativas: (versao?.alternativas?.length
        ? versao.alternativas
        : [{ id: '', rotulo: '' }]).map((a) => ({ id: a.id || '', rotulo: a.rotulo || '' })),
      ativo: inicial.ativo !== false,
    };
  });
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [semelhantes, setSemelhantes] = useState([]);
  const usos = inicial?.usos;

  useEffect(() => {
    const nome = form.nome.trim();
    if (nome.length < 3) {
      setSemelhantes([]);
      return undefined;
    }
    const timer = setTimeout(() => {
      api.criteriosMatchingSemelhantes(nome, inicial?.id)
        .then(setSemelhantes)
        .catch(() => setSemelhantes([]));
    }, 280);
    return () => clearTimeout(timer);
  }, [form.nome, inicial?.id]);

  function alterar(chave, valor) {
    setForm((atual) => {
      const novo = { ...atual, [chave]: valor };
      if (chave === 'tipo' && valor === 'sim_nao') novo.alternativas = [];
      if (chave === 'tipo' && valor !== 'sim_nao' && !atual.alternativas.length) {
        novo.alternativas = [{ id: '', rotulo: '' }, { id: '', rotulo: '' }];
      }
      return novo;
    });
  }

  async function salvar(event) {
    event.preventDefault();
    setSalvando(true);
    setErro('');
    const corpo = {
      nome: form.nome.trim(),
      descricao: form.descricao.trim() || undefined,
      enunciadoPadrao: form.enunciadoPadrao.trim(),
      tipo: form.tipo,
      ativo: form.ativo,
      ...(form.tipo === 'sim_nao'
        ? {}
        : {
          alternativas: form.alternativas
            .map((a) => ({
              ...(a.id.trim() ? { id: a.id.trim() } : {}),
              rotulo: a.rotulo.trim(),
            }))
            .filter((a) => a.rotulo),
        }),
    };
    try {
      if (editando) await api.atualizarCriterioMatching(inicial.id, corpo);
      else await api.criarCriterioMatching(corpo);
      toast(editando ? 'Critério atualizado.' : 'Critério criado no catálogo.', 'sucesso');
      onSalvo();
      onFechar();
    } catch (e) {
      setErro(e.message || 'Não foi possível salvar o critério.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal
      titulo={editando ? `Editar critério · ${inicial.nome}` : 'Novo critério de matching'}
      descricao="Critérios do catálogo alimentam perguntas de matching nos formulários e a configuração do algoritmo."
      onFechar={onFechar}
      tamanho="lg"
    >
      <form className="matching-config-form matching-catalog-form" onSubmit={salvar}>
        <label>Nome<input value={form.nome} maxLength={120} required onChange={(e) => alterar('nome', e.target.value)} /></label>
        {semelhantes.length > 0 && (
          <p className="matching-help" role="status">
            Definições semelhantes já cadastradas (não serão fundidas automaticamente):{' '}
            {semelhantes.map((s) => `${s.nome}${s.ativo === false ? ' (inativo)' : ''}`).join('; ')}.
            Prefira reutilizar um critério existente se for o mesmo conceito.
          </p>
        )}
        <label>Descrição (opcional)<textarea rows={2} maxLength={1000} value={form.descricao} onChange={(e) => alterar('descricao', e.target.value)} /></label>
        <label>Enunciado padrão<input value={form.enunciadoPadrao} maxLength={200} required onChange={(e) => alterar('enunciadoPadrao', e.target.value)} /></label>
        <label>
          Tipo
          <select value={form.tipo} onChange={(e) => alterar('tipo', e.target.value)}>
            {TIPOS_CRITERIO.map((t) => <option key={t.valor} value={t.valor}>{t.rotulo}</option>)}
          </select>
        </label>
        {form.tipo !== 'sim_nao' && (
          <fieldset className="matching-alt-fields">
            <legend>Alternativas</legend>
            {form.alternativas.map((alt, index) => (
              <div className="matching-alt-row" key={index}>
                <input
                  placeholder="Rótulo"
                  maxLength={80}
                  value={alt.rotulo}
                  onChange={(e) => setForm((atual) => ({
                    ...atual,
                    alternativas: atual.alternativas.map((a, i) => (i === index ? { ...a, rotulo: e.target.value } : a)),
                  }))}
                  required
                />
                <button
                  type="button"
                  className="mini-btn danger"
                  aria-label={`Remover alternativa ${index + 1}`}
                  disabled={form.alternativas.length <= 1}
                  onClick={() => setForm((atual) => ({
                    ...atual,
                    alternativas: atual.alternativas.filter((_, i) => i !== index),
                  }))}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="mini-btn"
              disabled={form.alternativas.length >= 30}
              onClick={() => setForm((atual) => ({
                ...atual,
                alternativas: [...atual.alternativas, { id: '', rotulo: '' }],
              }))}
            >
              <Icon name="plus" size={14} /> Alternativa
            </button>
          </fieldset>
        )}
        <label className="matching-check-inline">
          <input type="checkbox" checked={form.ativo} onChange={(e) => alterar('ativo', e.target.checked)} />
          Critério ativo no catálogo
        </label>
        {usos && (
          <p className="matching-help">
            Usos: {(usos.formularios || []).length} formulário(s)
            {(usos.formularios || []).length
              ? ` (${usos.formularios.map((f) => `${f.programa}/${f.tipo}`).join(', ')})`
              : ''}
            {' · '}
            {usos.configuracoes || 0} configuração(ões) de matching.
          </p>
        )}
        {erro && <p className="form-error" role="alert">{erro}</p>}
        <div className="modal-actions matching-inline-actions">
          <button type="button" className="ghost-button" onClick={onFechar}>Cancelar</button>
          <button type="submit" className="primary-button inline" disabled={salvando}>
            {salvando ? 'Salvando…' : editando ? 'Salvar alterações' : 'Criar critério'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CatalogoCriterios() {
  const toast = useToast();
  const [lista, setLista] = useState([]);
  const [busca, setBusca] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [editor, setEditor] = useState(null);
  const [acaoId, setAcaoId] = useState(null);

  const carregar = useCallback(async (termo = busca) => {
    setCarregando(true);
    setErro('');
    try {
      setLista(await api.criteriosMatching(termo.trim() || undefined));
    } catch (e) {
      setErro(e.message || 'Não foi possível carregar o catálogo.');
    } finally {
      setCarregando(false);
    }
  }, [busca]);

  useEffect(() => { carregar(''); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function alternarAtivo(item) {
    setAcaoId(item.id);
    try {
      await api.ativarCriterioMatching(item.id, !item.ativo);
      toast(item.ativo ? 'Critério desativado.' : 'Critério ativado.', 'sucesso');
      await carregar();
    } catch (e) {
      setErro(e.message);
    } finally {
      setAcaoId(null);
    }
  }

  async function excluir(item) {
    if (!window.confirm(`Excluir o critério “${item.nome}”? Só é possível se não houver usos.`)) return;
    setAcaoId(item.id);
    try {
      await api.excluirCriterioMatching(item.id);
      toast('Critério excluído.', 'sucesso');
      await carregar();
    } catch (e) {
      setErro(e.message);
    } finally {
      setAcaoId(null);
    }
  }

  async function abrirEdicao(item) {
    try {
      const detalhe = await api.criterioMatching(item.id);
      setEditor(detalhe);
    } catch (e) {
      setErro(e.message);
    }
  }

  return (
    <section className="matching-catalog">
      <header className="matching-catalog-head">
        <div>
          <h2>Critérios de matching</h2>
          <p>
            Catálogo reutilizável. Crie aqui e use em{' '}
            <Link to="/coordenacao/formularios">Formulários</Link>
            {' '}via <strong>Adicionar pergunta de matching</strong>. Depois selecione os pares na configuração do algoritmo.
          </p>
        </div>
        <button type="button" className="primary-button inline" onClick={() => setEditor({})}>
          <Icon name="plus" size={16} /> Novo critério
        </button>
      </header>

      <form
        className="matching-catalog-search"
        onSubmit={(e) => { e.preventDefault(); carregar(); }}
      >
        <label>
          <span className="sr-only">Buscar critérios</span>
          <input
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por nome ou descrição"
          />
        </label>
        <button type="submit" className="mini-btn">Buscar</button>
      </form>

      {erro && <div className="dash-inline-error" role="alert">{erro}</div>}
      {carregando && <p className="empty-copy" role="status">Carregando catálogo…</p>}

      {!carregando && !lista.length && (
        <div className="matching-empty">
          <Icon name="spark" size={28} />
          <h3>Nenhum critério no catálogo</h3>
          <p>Crie o primeiro critério para usá-lo nos formulários e na configuração do matching.</p>
        </div>
      )}

      <div className="matching-catalog-list">
        {lista.map((item) => {
          const versao = item.versao;
          const usos = item.usos || {};
          const forms = usos.formularios || [];
          return (
            <article key={item.id} className={`matching-catalog-card${item.ativo ? '' : ' inactive'}`}>
              <div>
                <div className="matching-catalog-title">
                  <strong>{item.nome}</strong>
                  <span className={`status-pill ${item.ativo ? 'aprovada' : 'sem-vinculo'}`}>
                    {item.ativo ? 'Ativo' : 'Inativo'}
                  </span>
                  <span className="matching-tag custom">{rotuloTipo(versao?.tipo)}</span>
                </div>
                <p>{item.descricao || versao?.enunciadoPadrao || 'Sem descrição.'}</p>
                <small>
                  v{item.versaoAtual || versao?.versao || 1}
                  {' · '}
                  {forms.length} formulário(s)
                  {forms.length ? `: ${forms.map((f) => `${f.programa}/${f.tipo}`).join(', ')}` : ''}
                  {' · '}
                  {usos.configuracoes || 0} config(s)
                </small>
              </div>
              <div className="matching-inline-actions">
                <button type="button" className="mini-btn" onClick={() => abrirEdicao(item)}>
                  <Icon name="settings" size={14} /> Editar
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  disabled={acaoId === item.id}
                  onClick={() => alternarAtivo(item)}
                >
                  {item.ativo ? 'Desativar' : 'Ativar'}
                </button>
                <button
                  type="button"
                  className="mini-btn danger"
                  disabled={acaoId === item.id}
                  onClick={() => excluir(item)}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            </article>
          );
        })}
      </div>

      {editor && (
        <EditorCriterioModal
          inicial={editor.id ? editor : null}
          onFechar={() => setEditor(null)}
          onSalvo={() => carregar()}
        />
      )}
    </section>
  );
}

export function criterioParaApi(criterio) {
  return {
    ...(criterio.campoCadastro ? {campoCadastro: criterio.campoCadastro} : {criterioPadrinhoId: Number(criterio.criterioPadrinhoId), criterioApadrinhadoId: Number(criterio.criterioApadrinhadoId)}),
    operacao: criterio.operacao,
    peso: Number(criterio.peso),
    ...(typeof criterio.obrigatorio === 'boolean' ? {obrigatorio: criterio.obrigatorio} : {}),
  };
}

export function ConfiguracaoMatching({ programa, visao, onSalvo }) {
  const toast = useToast();
  const atual = visao?.configuracao;
  const disponiveis = visao?.criteriosDisponiveis || [];
  const cadastro = visao?.criteriosCadastroDisponiveis || [];
  const [aberto, setAberto] = useState(false);
  const [capP, setCapP] = useState(3);
  const [capA, setCapA] = useState(1);
  const [criterios, setCriterios] = useState([]);
  const [salvando, setSalvando] = useState(false);
  const [versaoEdicao, setVersaoEdicao] = useState(atual?.versao ?? 0);
  const [conflito, setConflito] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    if (aberto) return;
    setVersaoEdicao(atual?.versao ?? 0); setConflito(false);
    if (!atual) {
      setCapP(3);
      setCapA(1);
      setCriterios([]);
      return;
    }
    setCapP(atual.capacidadePorPadrinho);
    setCapA(atual.capacidadePorApadrinhado);
    setCriterios(
      (atual.criterios || [])
        .filter((c) => c.campoCadastro || (c.criterioPadrinhoId && c.criterioApadrinhadoId))
        .map((c) => ({
          ...(c.campoCadastro ? {campoCadastro: c.campoCadastro} : {criterioPadrinhoId: c.criterioPadrinhoId, criterioApadrinhadoId: c.criterioApadrinhadoId}),
          operacao: c.operacao || 'igualdade',
          peso: c.peso || 10,
          ...(typeof c.obrigatorio === 'boolean' ? {obrigatorio: c.obrigatorio} : {}),
        })),
    );
  }, [atual, aberto]);

  const habilitaveis = disponiveis.filter((c) => c.habilitavel);
  const opcoes = (habilitaveis.length ? habilitaveis : disponiveis).filter((c) => c.ativo !== false);

  function alterar(index, chave, valor) {
    setCriterios((lista) => lista.map((item, i) => {
      if (i !== index) return item;
      const novo = { ...item, [chave]: Number(valor) || valor };
      if (chave === 'criterioPadrinhoId') {
        const meta = disponiveis.find((c) => c.id === Number(valor));
        novo.criterioApadrinhadoId = Number(valor);
        novo.operacao = meta?.tipo === 'multipla_escolha' ? 'intersecao' : 'igualdade';
      }
      return novo;
    }));
  }

  async function salvar(event) {
    event.preventDefault();
    if (salvando || conflito) return;
    setSalvando(true);
    setErro('');
    try {
      await api.salvarMatchingConfiguracao({
        programa,
        versaoBase: versaoEdicao,
        liberado: atual?.liberado === true,
        capacidadePorPadrinho: Number(capP),
        capacidadePorApadrinhado: Number(capA),
        criterios: criterios.map(criterioParaApi),
      });
      toast('Configuração de matching salva em uma nova versão.', 'sucesso');
      setAberto(false);
      onSalvo();
    } catch (e) {
      setErro(e.message || 'Não foi possível salvar a configuração.');
      setConflito(e.status === 409);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <section className="matching-config-card matching-settings-card">
      <div>
        <span className="eyebrow">CONFIGURAÇÃO {atual ? `V${atual.versao}` : ''}</span>
        <h2>Critérios e capacidades</h2>
        <p>
          {atual
            ? `${atual.criterios?.length || 0} ${(atual.criterios?.length || 0) === 1 ? 'critério de compatibilidade em uso' : 'critérios de compatibilidade em uso'}.`
            : 'Defina critérios do catálogo antes de liberar e executar o matching.'}
        </p>
        {atual && <dl className="matching-limits">
          <div><dt>Apadrinhados por padrinho</dt><dd>Até {atual.capacidadePorPadrinho}</dd></div>
          <div><dt>Padrinhos por apadrinhado</dt><dd>Até {atual.capacidadePorApadrinhado}</dd></div>
        </dl>}
        <details className="matching-config-help"><summary>Como configurar os critérios</summary><p className="matching-help">
          Os dados do cadastro já estão disponíveis. Critérios adicionais são geridos na aba <strong>Critérios de matching</strong> e inseridos nos formulários
          com <strong>Adicionar pergunta de matching</strong>. Prefira critérios <em>habilitáveis</em>
          (já coletados nos dois públicos).
        </p></details>
      </div>
      <button type="button" className="mini-btn" onClick={() => setAberto(true)}>
        <Icon name="settings" size={15} /> {atual ? 'Editar configuração' : 'Configurar'}
      </button>
      {aberto && (
        <Modal
          titulo="Configurar matching"
          descricao="Defina a capacidade dos vínculos e o que considerar ao sugerir cada par."
          onFechar={() => setAberto(false)}
          tamanho="lg"
          className="matching-config-modal"
        >
          <form className="matching-config-form" onSubmit={salvar}>
            <section className="matching-editor-section" aria-label="Capacidade dos vínculos">
              <div className="matching-editor-heading"><span>01</span><div><h3>Capacidade dos vínculos</h3><p>Quantas conexões cada participante pode ter?</p></div></div>
              <div className="matching-editor-capacity">
                <label><span>Por padrinho</span><span className="matching-capacity-control"><input aria-label="Limite por padrinho" type="number" min="1" max="20" value={capP} onChange={(e) => setCapP(e.target.value)} required /><span>apadrinhados</span></span></label>
                <label><span>Por apadrinhado</span><span className="matching-capacity-control"><input aria-label="Limite por apadrinhado" type="number" min="1" max="20" value={capA} onChange={(e) => setCapA(e.target.value)} required /><span>padrinhos</span></span></label>
              </div>
            </section>
            <section className="matching-editor-section" aria-label="Dados do cadastro">
              <div className="matching-editor-heading"><span>02</span><div><h3>Dados do cadastro</h3><p>Selecione os dados que entram na comparação. Um peso maior dá mais importância ao critério.</p></div></div>
              <div className="matching-source-list">
              {cadastro.map(fonte => {
                const selecionado = criterios.find(c => c.campoCadastro === fonte.campo);
                return <div key={fonte.campo} className={`matching-source-row${selecionado ? ' selected' : ''}`}>
                  <label className="matching-editor-check"><input type="checkbox" checked={Boolean(selecionado)} onChange={e => setCriterios(lista => e.target.checked ? [...lista, {campoCadastro: fonte.campo, operacao: fonte.operacao, peso: 10}] : lista.filter(c => c.campoCadastro !== fonte.campo))} /><span>{fonte.nome}</span></label>
                  {selecionado && <label className="matching-source-weight">Peso<input aria-label={`Peso de ${fonte.nome}`} type="number" min="1" max="100" required value={selecionado.peso} onChange={e => setCriterios(lista => lista.map(c => c.campoCadastro === fonte.campo ? {...c, peso: e.target.value} : c))} /></label>}
                  {selecionado && fonte.permiteObrigatorio && <label className="matching-editor-check matching-source-required"><input type="checkbox" checked={selecionado.obrigatorio === true} onChange={e => setCriterios(lista => lista.map(c => c.campoCadastro === fonte.campo ? {...c, obrigatorio: e.target.checked} : c))} /><span>{fonte.campo === 'areas' ? 'Exigir pelo menos uma área em comum' : 'Exigir pelo menos um horário em comum'}</span></label>}
                </div>;
              })}
              </div>
              {!cadastro.length && <p className="matching-editor-note">Nenhum dado do cadastro disponível neste programa.</p>}
              <details className="matching-editor-info"><summary>Como esses dados são considerados</summary><p>Preferência de gênero tem peso nos dois sentidos. ProUni e mudança de cidade valorizam a vivência compartilhada. Dados não informados continuam desconhecidos.</p></details>
            </section>
            <section className="matching-editor-section" aria-label="Pares de critérios">
            <div className="matching-editor-heading matching-editor-catalog-head"><span>03</span><div><h3>Pares de critérios</h3><p>Compare as respostas dos formulários de padrinhos e apadrinhados.</p></div>
              <button
                type="button"
                className="mini-btn"
                disabled={!opcoes.length}
                onClick={() => {
                  const primeiro = opcoes[0];
                  setCriterios((lista) => [...lista, {
                    criterioPadrinhoId: primeiro.id,
                    criterioApadrinhadoId: primeiro.id,
                    operacao: primeiro.tipo === 'multipla_escolha' ? 'intersecao' : 'igualdade',
                    peso: 10,
                  }]);
                }}
              >
                <Icon name="plus" size={14} /> Adicionar critério
              </button>
            </div>
            {!opcoes.length && (
              <p className="matching-help">
                Nenhum critério disponível. Cadastre no catálogo e adicione perguntas de matching nos formulários de padrinho e apadrinhado.
              </p>
            )}
            <div className="matching-editor-pairs">
            {criterios.map((criterio, index) => {
              if (criterio.campoCadastro) return null;
              const metaP = disponiveis.find((c) => c.id === Number(criterio.criterioPadrinhoId));
              return (
                <div className="matching-editor-pair" key={`${index}-${criterio.criterioPadrinhoId}`}>
                  <div className="matching-editor-pair-head"><strong>{metaP?.nome || 'Critério do catálogo'}</strong><button type="button" className="matching-remove-criterion" aria-label={`Remover critério ${metaP?.nome || ''}`} onClick={() => setCriterios((lista) => lista.filter((_, i) => i !== index))}><Icon name="trash" size={15} /> Remover</button></div>
                  <div className="matching-editor-pair-fields">
                  <label>
                    Critério do padrinho
                    <select
                      value={criterio.criterioPadrinhoId || ''}
                      onChange={(e) => alterar(index, 'criterioPadrinhoId', e.target.value)}
                      required
                    >
                      <option value="" disabled>Selecione</option>
                      {disponiveis.map((c) => (
                        <option key={`p-${c.id}`} value={c.id} disabled={!c.ativo && !c.coletadoPadrinho}>
                          {c.nome}
                          {c.habilitavel ? '' : c.coletadoPadrinho ? ' (só padrinho)' : ' (não coletado)'}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Critério do apadrinhado
                    <select
                      value={criterio.criterioApadrinhadoId || ''}
                      onChange={(e) => alterar(index, 'criterioApadrinhadoId', e.target.value)}
                      required
                    >
                      <option value="" disabled>Selecione</option>
                      {disponiveis.filter(c => c.id === Number(criterio.criterioPadrinhoId)).map((c) => (
                        <option key={`a-${c.id}`} value={c.id} disabled={!c.ativo && !c.coletadoApadrinhado}>
                          {c.nome}
                          {c.habilitavel ? '' : c.coletadoApadrinhado ? ' (só apadrinhado)' : ' (não coletado)'}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="matching-editor-comparison">
                    Comparação
                    <select value={criterio.operacao} onChange={(e) => alterar(index, 'operacao', e.target.value)}>
                      {OPERACOES.map((op) => (
                        <option
                          key={op.valor}
                          value={op.valor}
                          disabled={metaP?.tipo === 'multipla_escolha' ? op.valor === 'igualdade' : op.valor !== 'igualdade'}
                        >
                          {op.rotulo}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>Peso <span className="matching-weight-range">1 a 100</span><input type="number" min="1" max="100" required value={criterio.peso} onChange={(e) => alterar(index, 'peso', e.target.value)} /></label>
                  </div>
                  <label className="matching-editor-check matching-pair-required"><input type="checkbox" checked={criterio.obrigatorio === true} onChange={e => setCriterios(lista => lista.map((c, i) => i === index ? {...c, obrigatorio: e.target.checked} : c))} /><span>Correspondência obrigatória<small>Só sugerir pares que atendam a este critério.</small></span></label>
                </div>
              );
            })}
            </div>
            {!criterios.some(c => !c.campoCadastro) && opcoes.length > 0 && <p className="matching-editor-note">Nenhum critério do catálogo adicionado. Use “Adicionar critério” para incluir um.</p>}
            <p className="matching-editor-note"><Icon name="info" size={16} /> Critérios obrigatórios sem resposta ou sem correspondência impedem a sugestão do par.</p>
            </section>
            {erro && <p className="form-error" role="alert">{erro}</p>}
            {conflito && <button type="button" className="outline-button" onClick={() => {setAberto(false); onSalvo();}}>Carregar configuração atual</button>}
            <div className="matching-editor-footer">
              <span>{criterios.length} {criterios.length === 1 ? 'critério selecionado' : 'critérios selecionados'}</span>
              <div className="matching-inline-actions">
              <button type="button" className="ghost-button" onClick={() => setAberto(false)}>Cancelar</button>
              <button type="submit" className="primary-button inline" disabled={salvando || conflito || !criterios.length}>{salvando ? 'Salvando…' : 'Salvar configuração'}</button>
              </div>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}

export default function MatchingPage() {
  const { programaQ } = useOutletContext();
  return <MatchingPorPrograma key={programaQ || ''} programa={programaQ} />;
}

function MatchingPorPrograma({ programa }) {
  const toast = useToast();
  const [aba, setAba] = useState('operacao');
  const [visao, setVisao] = useState(null);
  const [execucoes, setExecucoes] = useState([]);
  const [sugestoes, setSugestoes] = useState([]);
  const [status, setStatus] = useState('pendente');
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [executando, setExecutando] = useState(false);
  const [acompanhamento, setAcompanhamento] = useState(null);
  const [confirmarExecucao, setConfirmarExecucao] = useState(false);
  const [detalheId, setDetalheId] = useState(null);
  const [selecionadas, setSelecionadas] = useState([]);
  const [confirmarLote, setConfirmarLote] = useState(false);
  const [aprovandoLote, setAprovandoLote] = useState(false);
  const [resultadoLote, setResultadoLote] = useState(null);
  const ativo = useRef(true);
  const sequencia = useRef(0);
  const retomada = useRef(null);
  const intencaoOperacao = useRef(null);

  const carregar = useCallback(async () => {
    if (!programa || !ativo.current) return;
    const pedido = ++sequencia.current;
    const token = getStoredToken();
    const vigente = () => ativo.current && pedido === sequencia.current && getStoredToken() === token;
    setCarregando(true);
    setErro('');
    try {
      const [v, e, s] = await Promise.all([
        api.matchingVisao(programa),
        api.execucoesMatching(programa),
        api.sugestoesMatching(programa, status),
      ]);
      if (!vigente()) return;
      setVisao(v);
      setExecucoes(e);
      setSugestoes(s);
      setSelecionadas(atual => atual.filter(id => s.some(item => item.id === id && item.status === 'pendente')));
      return e;
    } catch (e) {
      if (!vigente()) return;
      setErro(e.message || 'Não foi possível carregar o matching.');
    } finally {
      if (vigente()) setCarregando(false);
    }
  }, [programa, status]);

  useEffect(() => {
    ativo.current = true;
    carregar();
    return () => {
      ativo.current = false;
      sequencia.current++;
    };
  }, [carregar]);

  async function aprovarLote() {
    if (aprovandoLote || !selecionadas.length) return;
    const token = getStoredToken();
    setAprovandoLote(true); setConfirmarLote(false); setErro('');
    try {
      const dados = await api.aprovarLoteMatching(programa, [...selecionadas]);
      if (!ativo.current || getStoredToken() !== token) return;
      setResultadoLote(dados); setSelecionadas([]);
      await carregar();
    } catch (e) {
      if (ativo.current && getStoredToken() === token) setErro(`Resultado do lote não confirmado. Atualize as sugestões antes de repetir. ${e.message}`);
    } finally { if (ativo.current) setAprovandoLote(false); }
  }

  async function executar() {
    const operacaoId = intencaoOperacao.current ?? crypto.randomUUID();
    intencaoOperacao.current = operacaoId;
    const token = getStoredToken();
    const vigente = () => ativo.current && getStoredToken() === token;
    setExecutando(true);
    setConfirmarExecucao(false);
    setErro('');
    try {
      const resposta = await api.executarMatching(programa, operacaoId);
      if (!vigente()) return;
      if (resposta.status === 'executando') {
        setAcompanhamento({ operacaoId, execucaoId: resposta.id });
        return;
      }
      intencaoOperacao.current = null;
      if (resposta.status === 'falha') {
        await carregar();
        if (vigente()) setErro(resposta.erro || 'A execução falhou.');
        return;
      }
      toast(`Execução concluída: ${resposta.totalSugestoes || 0} sugestão(ões).`, 'sucesso');
      setStatus('pendente');
      if (status === 'pendente') await carregar();
    } catch (e) {
      if (!vigente()) return;
      const atuais = await carregar();
      if (!vigente()) return;
      const minhaRodada = atuais?.find(r => r.operacaoId === operacaoId);
      if (minhaRodada || e.status === 0 || e.status >= 500) {
        setAcompanhamento({ operacaoId, execucaoId: minhaRodada?.id });
      } else {
        intencaoOperacao.current = null;
        setErro(e.message || 'A execução falhou.');
      }
    } finally {
      if (vigente()) setExecutando(false);
    }
  }

  const emCurso = execucoes.find(e => e.status === 'executando');
  const aguardando = executando || !!acompanhamento || !!emCurso;

  // O estado do ciclo continua sendo consultado após expirar a confirmação local.
  useEffect(() => {
    if (!executando && !acompanhamento && emCurso && retomada.current !== emCurso.id) {
      retomada.current = emCurso.id;
      setAcompanhamento({ execucaoId: emCurso.id, operacaoId: emCurso.operacaoId, ciclo: true });
    }
  }, [acompanhamento, emCurso, executando]);

  useEffect(() => {
    if (!acompanhamento) return;
    let cancelado = false;
    const token = getStoredToken();
    const vigente = () => !cancelado && ativo.current && getStoredToken() === token;
    acompanharMatching({
      ...acompanhamento,
      consultar: () => api.execucoesMatching(programa),
      ativo: vigente,
      atualizar: e => { setExecucoes(e); setErro(''); },
      erroRede: () => setErro('Ainda não foi possível confirmar o resultado. Acompanhando a rodada…'),
    }).then(async rodada => {
      if (!rodada || !vigente()) return;
      await carregar();
      if (!vigente()) return;
      setStatus('pendente');
      setAcompanhamento(null);
      const minhaOperacao = !!intencaoOperacao.current && rodada.operacaoId === intencaoOperacao.current;
      if (minhaOperacao) intencaoOperacao.current = null;
      if (rodada.status === 'falha') setErro(rodada.erro || 'A execução falhou.');
      else if (!acompanhamento.ciclo || minhaOperacao) toast('Rodada concluída. Sugestões atualizadas.', 'sucesso');
    }).catch(e => {
      if (!vigente()) return;
      retomada.current = acompanhamento.execucaoId;
      setExecucoes(atuais => atuais.filter(r => r.id !== acompanhamento.execucaoId));
      setAcompanhamento(null);
      setErro(e.message || 'Não foi possível acompanhar a rodada.');
    });
    return () => { cancelado = true; };
  }, [acompanhamento, programa, carregar, toast]);

  const totais = visao?.totais || {};
  const ultimaExecucao = execucoes[0];
  const bloqueios = visao?.bloqueios || [];
  const cards = useMemo(() => [
    ['Pessoas elegíveis', (totais.padrinhosElegiveis || 0) + (totais.apadrinhadosElegiveis || 0), 'users', `${totais.padrinhosElegiveis || 0} padrinhos · ${totais.apadrinhadosElegiveis || 0} apadrinhados`],
    ['Sugestões pendentes', totais.sugestoesPendentes || 0, 'spark', 'Aguardando sua revisão'],
    ['Vínculos confirmados', totais.vinculos || 0, 'link', 'Pares já aprovados'],
    ['Pessoas sem vínculo', totais.pessoasSemVinculo || 0, 'person', 'Ainda aguardando um par'],
  ], [totais]);

  return (
    <section className="matching-page">
      <header className="dash-header compact matching-header">
        <div>
          <h1>Matching</h1>
          <p>Encontre bons pares. Revise as sugestões e transforme afinidades em vínculos.</p>
        </div>
        {aba === 'operacao' && (
          <div className="matching-run-actions">
            <Link to={`/coordenacao/matching/manual?programa=${encodeURIComponent(programa || '')}`} className="mini-btn">
              <Icon name="link" size={16} /> Vínculo manual
            </Link>
            <button type="button" className="primary-button inline" disabled={!visao?.podeExecutar || aguardando} onClick={() => setConfirmarExecucao(true)}>
              <Icon name="spark" size={16} /> {aguardando ? 'Executando…' : 'Gerar sugestões'}
            </button>
          </div>
        )}
      </header>

      <nav className="matching-nav" aria-label="Seções do matching">
        {[['operacao', 'Visão geral', 'spark'], ['grupos', 'Grupos e transferências', 'users'], ['recusados', 'Pares recusados', 'history'], ['criterios', 'Critérios de matching', 'settings']].map(([valor, rotulo, icon]) => (
          <button key={valor} type="button" aria-current={aba === valor ? 'page' : undefined} className={aba === valor ? 'active' : ''} onClick={() => setAba(valor)}>
            <Icon name={icon} size={17} /> {rotulo}
          </button>
        ))}
      </nav>

      {aba === 'criterios' && <CatalogoCriterios />}
      {aba === 'grupos' && <GruposMatching programa={programa} atualizacao={visao} onAlterado={carregar} />}
      {aba === 'recusados' && <ParesRecusadosMatching programa={programa} atualizacao={visao} onReconsiderado={carregar} />}

      {aba === 'operacao' && (
        <>
          {erro && <div className="dash-inline-error" role="alert">{erro}<button type="button" onClick={carregar}>Tentar novamente</button></div>}
          {aguardando && <p role="status">Acompanhando a execução do matching até a conclusão…</p>}
          {carregando && !visao && <p className="empty-copy" role="status">Carregando matching…</p>}

          {visao && (
            <>
              <div role="status" className={`matching-gate ${visao.podeExecutar ? 'ready' : 'blocked'}`}>
                <Icon name={visao.podeExecutar ? 'checkCircle' : 'alert'} size={20} />
                <div>
                  <strong>{visao.podeExecutar ? 'Tudo pronto para gerar sugestões' : 'A geração de sugestões está bloqueada'}</strong>
                  {visao.podeExecutar
                    ? <p>Inscrições encerradas, etapa liberada e candidatos elegíveis disponíveis.</p>
                    : <ul>{bloqueios.map((item) => <li key={item}>{item}</li>)}</ul>}
                </div>
              </div>

              <div className="matching-summary">
                {cards.map(([titulo, valor, icon, detalhe]) => (
                  <article key={titulo}><div className="matching-metric-title"><span>{titulo}</span><Icon name={icon} size={19} /></div><strong>{valor}</strong><small>{detalhe}</small></article>
                ))}
              </div>

              <div className="matching-workspace">
              <div className="matching-primary">
              <section className="matching-results matching-suggestions" aria-label="Sugestões de pares">
                <div className="matching-results-head">
                  <div>
                    <span className="eyebrow">REVISÃO DE PARES</span>
                    <h2>Sugestões de matching</h2>
                    <p>
                      {ultimaExecucao
                        ? `Última execução ${ultimaExecucao.status} em ${dataHora(ultimaExecucao.criadoEm)}.`
                        : 'Nenhuma execução registrada.'}
                    </p>
                  </div>
                </div>
                  <div className="forms-tabs matching-status-tabs" role="tablist" aria-label="Situação das sugestões">
                    {STATUS.map(([valor, rotulo]) => (
                      <button key={valor} type="button" role="tab" aria-selected={status === valor} className={`forms-tab${status === valor ? ' active' : ''}`} onClick={() => setStatus(valor)}>{rotulo}{valor === 'pendente' && <span className="matching-tab-count">{totais.sugestoesPendentes || 0}</span>}</button>
                    ))}
                  </div>

                {!carregando && !sugestoes.length && (
                  <div className="matching-empty">
                    <span className="matching-empty-symbol"><Icon name="userSearch" size={30} /></span>
                    <h3>{({pendente: 'Nenhuma sugestão pendente', aprovada: 'Nenhuma sugestão aprovada', recusada: 'Nenhuma sugestão recusada', obsoleta: 'Nenhuma sugestão desatualizada'})[status]}</h3>
                    <p>{status === 'pendente' ? visao.podeExecutar ? 'Gere uma rodada para encontrar pares entre os participantes elegíveis.' : 'As sugestões aparecerão aqui após a liberação e a execução do matching.' : 'Os pares aparecerão aqui quando houver uma decisão neste estado.'}</p>
                    {status === 'pendente' && <span className="matching-empty-note"><Icon name={visao.podeExecutar ? 'spark' : 'info'} size={15} />{visao.podeExecutar ? 'Use “Gerar sugestões” para começar.' : 'Confira o motivo do bloqueio no aviso acima.'}</span>}
                  </div>
                )}
                <div className="matching-list">
                  {status === 'pendente' && <div className="matching-help">
                    <button type="button" className="mini-btn" disabled={aprovandoLote || carregando} onClick={() => setSelecionadas(sugestoes.filter(s => s.status === 'pendente').slice(0, 50).map(s => s.id))}>Selecionar até 50 pendentes</button>
                    <button type="button" className="mini-btn" disabled={aprovandoLote} onClick={() => setSelecionadas([])}>Limpar seleção</button>
                    <button type="button" className="primary-button inline" disabled={!selecionadas.length || aprovandoLote || carregando} onClick={() => setConfirmarLote(true)}>{aprovandoLote ? 'Aprovando…' : `Aprovar selecionadas (${selecionadas.length})`}</button>
                  </div>}
                  {resultadoLote && <section role="status" aria-label="Resultado da aprovação em lote"><h3>Resultado do lote — {resultadoLote.programa}</h3>
                    <ul>{resultadoLote.resultados.map(r => <li key={r.id}>Sugestão {r.id}: {r.situacao === 'aprovada' ? 'Aprovada' : r.situacao === 'indeterminado' ? 'Resultado não confirmado' : 'Não aprovada'}{r.motivo && ` — ${r.motivo}`}</li>)}</ul></section>}
                  {sugestoes.map((sugestao) => (
                    <article key={sugestao.id} className={`matching-row ${sugestao.status}`}>
                      {sugestao.status === 'pendente' && <input type="checkbox" aria-label={`Selecionar sugestão ${sugestao.id}`} checked={selecionadas.includes(sugestao.id)} disabled={aprovandoLote || (!selecionadas.includes(sugestao.id) && selecionadas.length >= 50)} onChange={e => setSelecionadas(atual => e.target.checked ? [...atual, sugestao.id] : atual.filter(id => id !== sugestao.id))} />}
                      <div className="matching-pair">
                        <div><small>Padrinho</small><strong>{nomePessoa(sugestao.padrinho)}</strong><span>{sugestao.padrinho?.curso || 'Curso não informado'}</span></div>
                        <Icon name="link" size={20} />
                        <div><small>Apadrinhado</small><strong>{nomePessoa(sugestao.apadrinhado)}</strong><span>{sugestao.apadrinhado?.curso || 'Curso não informado'}</span></div>
                      </div>
                      <div className="matching-row-score"><strong>{percentual(sugestao.explicacao?.score ?? sugestao.score)}</strong><span>{sugestao.explicacao?.politicaVersao ? 'aderência comprovada' : 'score histórico'}</span>{sugestao.explicacao?.cobertura != null && <small>Dados conhecidos: {percentual(sugestao.explicacao.cobertura)}</small>}</div>
                      <span className={`status-pill ${sugestao.status === 'aprovada' ? 'aprovada' : sugestao.status === 'recusada' ? 'rejeitada' : sugestao.status === 'obsoleta' ? 'sem-vinculo' : 'analise'}`}>{sugestao.status}</span>
                      <button type="button" className="mini-btn" onClick={() => setDetalheId(sugestao.id)}><Icon name="eye" size={15} /> Comparar</button>
                    </article>
                  ))}
                </div>
              </section>
              {ultimaExecucao?.configSnapshot?.relatorio && <details className="matching-report"><summary><Icon name="clipboard" size={18} /> Relatório da última rodada <Icon name="chevronDown" size={16} /></summary><RelatorioMatching relatorio={ultimaExecucao.configSnapshot.relatorio} /></details>}
              </div>
              <aside className="matching-sidebar" aria-label="Preparação do matching">
                <ConfiguracaoMatching programa={programa} visao={visao} onSalvo={carregar} />
                <DiagnosticoMatching dados={visao.diagnosticoDados} />
              </aside>
              </div>

            </>
          )}
        </>
      )}

      {confirmarLote && <Modal titulo="Confirmar aprovação em lote?" descricao={`Programa ${programa}. Serão processadas ${selecionadas.length} sugestões selecionadas. Cada par será revalidado; uma recusa não aprova nem reprova as candidaturas.`} onFechar={() => setConfirmarLote(false)} acoes={<><button type="button" className="ghost-button" onClick={() => setConfirmarLote(false)}>Cancelar</button><button type="button" className="primary-button inline" onClick={aprovarLote}>Confirmar {selecionadas.length} aprovações</button></>}><p>Você verá o resultado individual de cada sugestão. Repetir uma aprovação já concluída não cria outro vínculo.</p></Modal>}
      {confirmarExecucao && (
        <Modal
          titulo="Gerar nova rodada de sugestões?"
          descricao="A execução usa a configuração atual e os vínculos existentes. Sugestões pendentes de rodadas anteriores ficarão desatualizadas; decisões e vínculos já confirmados serão preservados."
          onFechar={() => setConfirmarExecucao(false)}
          acoes={(
            <>
              <button type="button" className="ghost-button" onClick={() => setConfirmarExecucao(false)}>Cancelar</button>
              <button type="button" className="primary-button inline" onClick={executar}>Executar matching</button>
            </>
          )}
        >
          <p className="matching-help">A rodada respeita as condições obrigatórias, prioriza novos alunos e maximiza a aderência comprovada. Entre soluções de mesma qualidade, equilibra a ocupação total dos padrinhos. Vínculos confirmados permanecem preservados.</p>
        </Modal>
      )}
      {detalheId && <DetalheSugestao key={detalheId} id={detalheId} onFechar={() => setDetalheId(null)} onAlterado={carregar} />}
    </section>
  );
}
