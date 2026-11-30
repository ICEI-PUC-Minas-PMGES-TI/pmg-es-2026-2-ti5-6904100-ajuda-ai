import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import Icon from '../../components/Icon';
import Modal from '../../components/Modal';
import DuplicarFormularioModal from './DuplicarFormularioModal';
import PerguntasAdicionais, {
  TIPOS_COMUNS,
  TIPOS_PERGUNTA,
  tipoPerguntaMatching,
  tipoPerguntaSuportado,
} from '../../components/PerguntasAdicionais';
import Toggle from '../../components/Toggle';
import { useToast } from '../../components/Toast';
import { OPERADORES_CONDICAO, operadorPrecisaValor, perguntasVisiveis, rotuloCondicao } from '../../formularios/visibilidade';
import './formularios.css';

const ABAS = [
  { tipo: 'apadrinhado', rotulo: 'Apadrinhados' },
  { tipo: 'padrinho', rotulo: 'Padrinhos' },
];

/** Rascunho preservado ao ir para o catálogo de matching e voltar. */
const rascunhoFormularioCache = new Map();
function chaveRascunho(tipo, programa) {
  return `${tipo}::${programa || ''}`;
}

let contadorLocal = 0;
function novoId() {
  contadorLocal += 1;
  return `pergunta-${Date.now().toString(36)}-${contadorLocal}`;
}

function comOpcoes(tipo) {
  return tipo === 'checklist' || tipo === 'dropdown';
}

function comAlternativas(tipo) {
  return tipo === 'escolha_unica' || tipo === 'multipla_escolha';
}

const ROTULO_STATUS = { rascunho: 'Rascunho', publicado: 'Publicado', encerrado: 'Encerrado' };
const MENSAGEM_SALVO = {
  rascunho: 'Formulário salvo como rascunho.',
  publicado: 'Formulário salvo e publicado para os alunos.',
  encerrado: 'Alterações salvas. O formulário segue encerrado.',
};

function rotuloSituacao(formulario) {
  if (formulario.status === 'rascunho' && !formulario.salvo) return 'Sugerido';
  return ROTULO_STATUS[formulario.status] ?? 'Rascunho';
}

/** Só rascunhos nunca publicados saem; os demais guardam a versão das respostas. */
function podeExcluir(formulario) {
  return Boolean(formulario?.salvo) && formulario.status === 'rascunho' && formulario.versao === 0;
}

function paraEdicao(formulario) {
  return {
    publicado: Boolean(formulario?.publicado),
    perguntas: (formulario?.perguntas || []).map((p) => ({
      ...p,
      opcoes: p.opcoes ? [...p.opcoes] : [],
      alternativas: p.alternativas ? p.alternativas.map((a) => ({ ...a })) : [],
    })),
  };
}

/** A prévia fica vinculada ao conteúdo e ao ciclo visíveis ao abrir. */
export function criarPreviaFormulario({ tipo, programa, formulario, rascunho, editavel, sujo }) {
  return structuredClone({
    tipo, programa, status: formulario.status, versao: formulario.versao,
    publicado: rascunho.publicado, editavel, sujo,
    perguntas: rascunho.perguntas,
  });
}

function serializarCondicao(condicao) {
  if (!condicao?.perguntaId || !condicao?.operador) return undefined;
  const base = { perguntaId: condicao.perguntaId, operador: condicao.operador };
  if (operadorPrecisaValor(condicao.operador)) return { ...base, valor: (condicao.valor || '').trim() };
  return base;
}

function serializar(rascunho) {
  return JSON.stringify({
    publicado: rascunho.publicado,
    perguntas: rascunho.perguntas.map((p) => {
      const matching = tipoPerguntaMatching(p.tipo);
      return {
        id: p.id,
        enunciado: p.enunciado,
        tipo: p.tipo,
        opcoes: comOpcoes(p.tipo) ? p.opcoes : [],
        ...(comAlternativas(p.tipo) || p.tipo === 'sim_nao'
          ? { alternativas: (p.alternativas || []).map((a) => ({ id: a.id, rotulo: a.rotulo })) }
          : {}),
        obrigatoria: Boolean(p.obrigatoria),
        ajuda: (p.ajuda || '').trim(),
        secao: (p.secao || '').trim(),
        ...(matching
          ? { criterioId: Number(p.criterioId), criterioVersao: Number(p.criterioVersao), matching: true }
          : {}),
        visivelSe: serializarCondicao(p.visivelSe),
      };
    }),
  });
}

/** Remove condições que apontam para perguntas que não estão mais acima. */
function sanitizarCondicoes(perguntas) {
  const vistos = new Set();
  return perguntas.map((p) => {
    const condicao = p.visivelSe;
    const valida = condicao?.perguntaId && vistos.has(condicao.perguntaId);
    vistos.add(p.id);
    return valida ? p : { ...p, visivelSe: undefined };
  });
}

/** Mensagem do primeiro problema que o servidor também recusaria; '' se estiver válido. */
function validarRascunho(perguntas) {
  const anteriores = new Set();
  for (let i = 0; i < perguntas.length; i += 1) {
    const p = perguntas[i];
    const n = i + 1;
    if (!tipoPerguntaSuportado(p.tipo)) return 'Tipo não suportado: remova ou substitua a pergunta antes de salvar ou publicar.';
    if (!p.enunciado.trim()) return `A pergunta ${n} precisa de um enunciado.`;
    if (comOpcoes(p.tipo)) {
      const opcoes = p.opcoes.map((o) => o.trim()).filter(Boolean);
      if (opcoes.length === 0) return `A pergunta ${n} precisa de pelo menos uma opção.`;
      if (new Set(opcoes).size !== opcoes.length) return `A pergunta ${n} tem opções repetidas.`;
    }
    if (tipoPerguntaMatching(p.tipo)) {
      if (!p.criterioId || !p.criterioVersao) {
        return `A pergunta ${n} de matching precisa estar vinculada a um critério do catálogo.`;
      }
      if (comAlternativas(p.tipo) && !(p.alternativas || []).length) {
        return `A pergunta ${n} precisa das alternativas do critério.`;
      }
    }
    if (p.visivelSe) {
      if (!anteriores.has(p.visivelSe.perguntaId)) return `A pergunta ${n} só pode depender de uma pergunta anterior.`;
      if (operadorPrecisaValor(p.visivelSe.operador) && !(p.visivelSe.valor || '').trim()) {
        return `A condição da pergunta ${n} precisa de um valor para comparar.`;
      }
    }
    anteriores.add(p.id);
  }
  return '';
}

export default function FormulariosPage() {
  const [params, setParams] = useSearchParams();
  const tipo = params.get('tipo') === 'padrinho' ? 'padrinho' : 'apadrinhado';
  const programaParam = params.get('programa') || '';
  const mostrarToast = useToast();

  const [programas, setProgramas] = useState([]);
  const [formulario, setFormulario] = useState(null);
  const [rascunho, setRascunho] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [erroSalvar, setErroSalvar] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [previa, setPrevia] = useState(null);
  const [contextoCarregado, setContextoCarregado] = useState('');
  const requisicaoFormulario = useRef(0);
  const [descartar, setDescartar] = useState(null);
  const [resumo, setResumo] = useState([]);
  const [confirmarExclusao, setConfirmarExclusao] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [confirmarEncerrar, setConfirmarEncerrar] = useState(false);
  const [encerrando, setEncerrando] = useState(false);
  const [duplicando, setDuplicando] = useState(false);
  const [arrastando, setArrastando] = useState(null);
  const [sobre, setSobre] = useState(null);
  const [modalMatching, setModalMatching] = useState(false);

  useEffect(() => {
    api.programas().then((lista) => {
      setProgramas(lista);
      if (!programaParam) {
        const vigente = lista.find((p) => p.vigente) || lista[0];
        if (vigente?.codigo) {
          const novos = new URLSearchParams(params);
          novos.set('programa', vigente.codigo);
          setParams(novos, { replace: true });
        }
      }
    }).catch(() => setProgramas([]));
    // Só na montagem / quando ainda não há programa na URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Situação de cada público no programa (alimenta os selos das abas). */
  const atualizarResumo = useCallback(() => {
    api.formulariosCoordenacao(programaParam || undefined).then(setResumo).catch(() => setResumo([]));
  }, [programaParam]);

  useEffect(() => {
    atualizarResumo();
  }, [atualizarResumo]);

  const carregar = useCallback(async () => {
    const requisicao = ++requisicaoFormulario.current;
    setCarregando(true);
    setErro('');
    setErroSalvar('');
    setFormulario(null);
    setRascunho(null);
    try {
      const dados = await api.formularioCoordenacao(tipo, programaParam || undefined);
      if (requisicao !== requisicaoFormulario.current) return;
      setFormulario(dados);
      setContextoCarregado(chaveRascunho(tipo, programaParam));
      const chave = chaveRascunho(tipo, dados.programa || programaParam);
      const preservado = rascunhoFormularioCache.get(chave);
      if (preservado) {
        setRascunho(preservado);
        rascunhoFormularioCache.delete(chave);
      } else {
        setRascunho(paraEdicao(dados));
      }
    } catch (error) {
      if (requisicao === requisicaoFormulario.current) setErro(error.message || 'Não foi possível carregar o formulário.');
    } finally {
      if (requisicao === requisicaoFormulario.current) setCarregando(false);
    }
  }, [tipo, programaParam]);

  useEffect(() => {
    setPrevia(null);
    carregar();
    return () => { requisicaoFormulario.current += 1; };
  }, [carregar]);

  const sujo = useMemo(() => formulario && rascunho && serializar(rascunho) !== serializar(paraEdicao(formulario)), [formulario, rascunho]);
  const programaAtual = formulario?.programa || programaParam;
  const metaPrograma = programas.find((p) => p.codigo === programaAtual);
  // Sem meta ainda (lista carregando): não trava a UI. Com meta: só o vigente edita.
  const editavel = !metaPrograma || (Boolean(metaPrograma.vigente) && !metaPrograma.encerrado);

  function abrirPrevia() {
    if (carregando || !rascunho || contextoCarregado !== chaveRascunho(tipo, programaParam)) return;
    setPrevia(criarPreviaFormulario({ tipo, programa: programaAtual, formulario, rascunho, editavel, sujo: Boolean(sujo) }));
  }

  function trocar(chave, valor) {
    const aplicar = () => {
      const novos = new URLSearchParams(params);
      novos.set(chave, valor);
      setParams(novos);
    };
    if (sujo) setDescartar(() => aplicar);
    else aplicar();
  }

  function editarPergunta(indice, parcial) {
    setRascunho((atual) => ({
      ...atual,
      perguntas: sanitizarCondicoes(atual.perguntas.map((p, i) => {
        if (i !== indice) return p;
        if (tipoPerguntaMatching(p.tipo) && parcial.tipo && !tipoPerguntaMatching(parcial.tipo)) {
          return p;
        }
        const nova = { ...p, ...parcial };
        if (parcial.tipo && comOpcoes(parcial.tipo) && (!nova.opcoes || nova.opcoes.length === 0)) {
          nova.opcoes = ['Opção 1'];
        }
        if (parcial.tipo && !comOpcoes(parcial.tipo) && !tipoPerguntaMatching(parcial.tipo)) {
          nova.matching = false;
          nova.criterioId = undefined;
          nova.criterioVersao = undefined;
          nova.alternativas = [];
          nova.criterioNome = undefined;
        }
        if (parcial.visivelSe === null) nova.visivelSe = undefined;
        return nova;
      })),
    }));
    setErroSalvar('');
  }

  function reordenar(origem, destino) {
    if (origem === destino || origem == null || destino == null) return;
    setRascunho((atual) => {
      const lista = [...atual.perguntas];
      if (origem < 0 || origem >= lista.length || destino < 0 || destino >= lista.length) return atual;
      const [item] = lista.splice(origem, 1);
      lista.splice(destino, 0, item);
      return { ...atual, perguntas: sanitizarCondicoes(lista) };
    });
    setErroSalvar('');
  }

  function mover(indice, direcao) {
    reordenar(indice, indice + direcao);
  }

  function remover(indice) {
    setRascunho((atual) => ({
      ...atual,
      perguntas: sanitizarCondicoes(atual.perguntas.filter((_, i) => i !== indice)),
    }));
  }

  function adicionarComum() {
    setRascunho((atual) => ({
      ...atual,
      perguntas: [...atual.perguntas, {
        id: novoId(),
        enunciado: '',
        tipo: 'texto_curto',
        opcoes: [],
        alternativas: [],
        obrigatoria: false,
      }],
    }));
    window.setTimeout(() => {
      const campos = document.querySelectorAll('.question-card .question-statement');
      campos[campos.length - 1]?.focus();
    }, 0);
  }

  function adicionarMatching(criterio) {
    const versao = criterio.versao || {};
    const criterioId = Number(criterio.id);
    setRascunho((atual) => {
      if (atual.perguntas.some((p) => Number(p.criterioId) === criterioId)) {
        setErroSalvar(`O critério “${criterio.nome}” já está neste formulário.`);
        return atual;
      }
      return {
        ...atual,
        perguntas: [...atual.perguntas, {
          id: novoId(),
          enunciado: versao.enunciadoPadrao || criterio.nome || '',
          tipo: versao.tipo,
          opcoes: [],
          alternativas: (versao.alternativas || []).map((a) => ({ id: a.id, rotulo: a.rotulo })),
          obrigatoria: false,
          matching: true,
          criterioId,
          criterioVersao: Number(versao.versao || criterio.versaoAtual || 1),
          criterioNome: criterio.nome,
        }],
      };
    });
    setModalMatching(false);
    setErroSalvar('');
  }

  function irParaCatalogoMatching() {
    if (rascunho) {
      rascunhoFormularioCache.set(
        chaveRascunho(tipo, formulario?.programa || programaParam),
        rascunho,
      );
    }
  }

  async function salvar() {
    if (!editavel) {
      setErroSalvar('Este ciclo é somente leitura. Abra o ciclo vigente para editar.');
      return;
    }
    const problema = validarRascunho(rascunho.perguntas);
    if (problema) {
      setErroSalvar(problema);
      return;
    }
    setSalvando(true);
    setErroSalvar('');
    try {
      const corpo = JSON.parse(serializar(rascunho));
      const salvo = await api.salvarFormulario(tipo, { programa: formulario.programa, ...corpo });
      setFormulario(salvo);
      setRascunho(paraEdicao(salvo));
      atualizarResumo();
      mostrarToast(MENSAGEM_SALVO[salvo.status] ?? MENSAGEM_SALVO.rascunho, 'sucesso');
    } catch (error) {
      setErroSalvar(error.message || 'Não foi possível salvar o formulário.');
    } finally {
      setSalvando(false);
    }
  }

  async function excluirRascunho() {
    setExcluindo(true);
    setErroSalvar('');
    try {
      const padrao = await api.excluirFormulario(tipo, formulario.programa);
      setFormulario(padrao);
      setRascunho(paraEdicao(padrao));
      atualizarResumo();
      mostrarToast('Rascunho excluído. Voltamos às perguntas sugeridas.', 'sucesso');
    } catch (error) {
      setErroSalvar(error.message || 'Não foi possível excluir o rascunho.');
    } finally {
      setExcluindo(false);
      setConfirmarExclusao(false);
    }
  }

  async function encerrar() {
    setEncerrando(true);
    setErroSalvar('');
    try {
      const encerrado = await api.encerrarFormulario(tipo, { programa: formulario.programa });
      setFormulario(encerrado);
      setRascunho(paraEdicao(encerrado));
      atualizarResumo();
      mostrarToast('Formulário encerrado. As respostas já enviadas foram mantidas.', 'sucesso');
    } catch (error) {
      setErroSalvar(error.message || 'Não foi possível encerrar o formulário.');
    } finally {
      setEncerrando(false);
      setConfirmarEncerrar(false);
    }
  }

  function aposDuplicar(copia) {
    setDuplicando(false);
    mostrarToast(`Formulário duplicado como rascunho para o programa ${copia.programa}.`, 'sucesso');
    const novos = new URLSearchParams(params);
    novos.set('programa', copia.programa);
    setParams(novos);
  }

  const aba = ABAS.find((a) => a.tipo === tipo);
  const status = formulario?.status || 'rascunho';

  return (
    <section className="forms-page forms-studio">
      <header className="dash-header">
        <div>
          <span className="eyebrow"><Icon name="clipboard" size={15} /> INSCRIÇÕES DO PROGRAMA</span>
          <h1>Formulários</h1>
          <p>Boas perguntas são o começo de boas conexões. Prepare o cadastro de cada público.</p>
        </div>
        {rascunho && <div className="studio-header-actions">
          <Link className="mini-btn" to={`/coordenacao/formularios/respostas?tipo=${tipo}&programa=${encodeURIComponent(programaAtual)}`}><Icon name="chart" size={16} /> Consultar respostas</Link>
          <button type="button" className="mini-btn" disabled={carregando || contextoCarregado !== chaveRascunho(tipo, programaParam)} onClick={abrirPrevia}><Icon name="eye" size={16} /> Ver prévia</button>
        </div>}
      </header>

      <div className="forms-tabs" role="tablist" aria-label="Tipo de formulário">
        {ABAS.map((a) => {
          const situacao = resumo.find((f) => f.tipo === a.tipo);
          return (
          <button key={a.tipo} type="button" role="tab" aria-selected={a.tipo === tipo} className={`forms-tab${a.tipo === tipo ? ' active' : ''}`} onClick={() => a.tipo !== tipo && trocar('tipo', a.tipo)}>
            <span className="studio-audience-icon"><Icon name={a.tipo === 'apadrinhado' ? 'users' : 'school'} size={22} /></span>
            <span className="studio-audience-copy"><strong>{a.rotulo}</strong><span>{a.tipo === 'apadrinhado' ? 'Conheça quem vai receber apoio' : 'Conheça quem vai acolher'}</span></span>
            <span className="studio-audience-meta">{situacao && <small className={`forms-tab-status ${situacao.status}`}>{rotuloSituacao(situacao)}</small>}<Icon name="chevron" size={16} /></span>
          </button>
          );
        })}
      </div>

      {carregando && !rascunho && <div className="coord-state" role="status"><div className="coord-spinner" aria-hidden="true" /><p>Carregando formulário…</p></div>}
      {erro && <div className="dash-inline-error" role="alert">{erro}<button type="button" onClick={carregar}>Tentar novamente</button></div>}
      {!editavel && rascunho && (
        <p className="detail-warn" role="status">
          <Icon name="lock" size={15} /> Ciclo {metaPrograma?.encerrado ? 'encerrado' : 'histórico'}: formulário somente leitura.
          Para alterar perguntas, abra o ciclo vigente ou use &quot;Duplicar para outro programa&quot;.
        </p>
      )}

      {rascunho && (
        <>
          <div className="studio-workspace">
            <div className="studio-questions">
              <header className="studio-section-head">
                <div><span className="studio-kicker">EDITOR DO FORMULÁRIO</span><h2>Perguntas para {aba.rotulo.toLowerCase()} <span>{rascunho.perguntas.length}</span></h2><p>Organize o que você precisa saber sobre cada participante.</p></div>
                <span className="studio-question-limit">{rascunho.perguntas.length} de 30 perguntas</span>
              </header>
              {rascunho.perguntas.length === 0 && <div className="studio-empty"><Icon name="form" size={30} /><h3>Que tal começar uma conversa?</h3><p>Adicione a primeira pergunta para conhecer melhor os participantes.</p></div>}

              <fieldset className="forms-editor">
                <ol className="question-list">
                  {rascunho.perguntas.map((pergunta, indice) => (
                    <PerguntaEditor
                      key={pergunta.id}
                      pergunta={pergunta}
                      indice={indice}
                      anteriores={rascunho.perguntas.slice(0, indice)}
                      secoes={[...new Set(rascunho.perguntas.map((p) => (p.secao || '').trim()).filter(Boolean))]}
                      total={rascunho.perguntas.length}
                      somenteLeitura={!editavel}
                      arrastando={arrastando === indice}
                      sobre={sobre === indice}
                      onDragStart={() => editavel && setArrastando(indice)}
                      onDragOver={() => editavel && setSobre(indice)}
                      onDrop={() => { if (!editavel) return; reordenar(arrastando, indice); setArrastando(null); setSobre(null); }}
                      onDragEnd={() => { setArrastando(null); setSobre(null); }}
                      onChange={(parcial) => editarPergunta(indice, parcial)}
                      onMover={(d) => mover(indice, d)}
                      onRemover={() => remover(indice)}
                    />
                  ))}
                </ol>

                <div className="forms-add-actions">
                  <button type="button" className="add-question" onClick={adicionarComum} disabled={!editavel || rascunho.perguntas.length >= 30}>
                    <Icon name="plus" size={18} /> Adicionar pergunta
                  </button>
                  <button
                    type="button"
                    className="add-question matching"
                    onClick={() => setModalMatching(true)}
                    disabled={!editavel || rascunho.perguntas.length >= 30}
                  >
                    <Icon name="spark" size={18} /> Usar critério de matching
                  </button>
                </div>
              </fieldset>

            </div>
            <aside className="studio-sidebar" aria-label="Configurações do formulário">
              <section className="studio-settings-card">
                <header><span className="studio-settings-icon"><Icon name="settings" size={18} /></span><div><h2>Configurações</h2><p>Defina onde e quando publicar.</p></div></header>
                <div className="studio-settings-body">
                  <span className="studio-field-label">Ciclo do programa</span>
                  <div className="forms-toolbar">
                    <span className={`publish-badge${status === 'publicado' ? ' on' : ''}${status === 'encerrado' ? ' closed' : ''}`}>
                      <span className="dot" aria-hidden="true" />
                      {status === 'publicado' && 'Formulário publicado'}
                      {status === 'encerrado' && 'Formulário encerrado'}
                      {status === 'rascunho' && (formulario?.salvo === false ? 'Rascunho (nunca salvo)' : 'Rascunho')}
                      {formulario?.versao > 0 && <> · versão {formulario.versao}</>}
                      {sujo && <em> · alterações não salvas</em>}
                    </span>
                    <label className="filter-select program-picker">
                      <Icon name="calendar" size={16} />
                      <span className="sr-only">Programa</span>
                      <select value={programaAtual} onChange={(e) => trocar('programa', e.target.value)}>
                        {!programas.some((p) => p.codigo === programaAtual) && programaAtual && <option value={programaAtual}>Programa {programaAtual}</option>}
                        {programas.map((p) => (
                          <option key={p.codigo} value={p.codigo}>
                            {p.nome || `Programa ${p.codigo}`}
                            {p.vigente ? ' (vigente)' : p.encerrado ? ' (encerrado)' : ' (histórico)'}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="studio-status-divider" />
                  <div className="forms-publish">
                    <Toggle
                      label="Publicar para os alunos"
                      descricao={
                        !editavel
                          ? 'Somente o ciclo vigente pode publicar ou alterar o formulário.'
                          : status === 'encerrado' && !rascunho.publicado
                          ? 'Encerrado: não aceita novas respostas. Publique e salve para reabrir (nova versão).'
                          : rascunho.publicado
                            ? 'As perguntas ficam disponíveis no cadastro após salvar.'
                            : 'Enquanto for rascunho, os alunos não veem estas perguntas.'
                      }
                      checked={rascunho.publicado}
                      disabled={!editavel}
                      onChange={(v) => setRascunho((atual) => ({ ...atual, publicado: v }))}
                    />
                  </div>

                  <p className="studio-version-note"><Icon name="info" size={15} /><span>Ao salvar um formulário publicado, uma nova versão é criada. As respostas anteriores são preservadas.</span></p>
                </div>
              </section>
              <section className="studio-profile-card">
                <div className="studio-side-heading"><Icon name="lock" size={17} /><h2>O perfil já vem pronto</h2></div>
                <p>Os dados básicos já fazem parte do cadastro. Aqui você cuida das perguntas adicionais.</p>
                {formulario?.camposFixos?.length > 0 && (
                  <details className="fixed-fields">
                    <summary><Icon name="lock" size={15} /> Campos fixos do perfil ({formulario.camposFixos.length})</summary>
                    <p>Sempre aparecem no cadastro e não podem ser editados aqui. As perguntas do editor são <strong>personalizadas</strong> e aparecem depois dos dados do perfil.</p>
                    <ul>
                      {formulario.camposFixos.map((campo) => (
                        <li key={campo.id}>
                          {campo.rotulo}
                          {campo.matching && <span className="matching-tag">matching</span>}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

              </section>
              <div className="studio-management">
                {formulario?.salvo && (
                  <button type="button" className="outline-button" onClick={() => setDuplicando(true)} disabled={sujo || programas.length < 2} title={sujo ? 'Salve as alterações antes de duplicar.' : undefined}>
                    <Icon name="file" size={18} /> Duplicar para outro programa
                  </button>
                )}
                {editavel && status === 'publicado' && (
                  <button type="button" className="outline-button" onClick={() => setConfirmarEncerrar(true)} disabled={sujo || encerrando} title={sujo ? 'Salve as alterações antes de encerrar.' : undefined}>
                    <Icon name="lock" size={18} /> Encerrar novas respostas
                  </button>
                )}
                {editavel && podeExcluir(formulario) && (
                  <button type="button" className="danger-button" onClick={() => setConfirmarExclusao(true)} disabled={excluindo}>
                    <Icon name="trash" size={16} /> Excluir rascunho
                  </button>
                )}
              </div>
            </aside>
          </div>
          {erroSalvar && <p className="form-error" role="alert"><Icon name="alert" size={16} /> {erroSalvar}</p>}
          <footer className={`studio-savebar${sujo ? ' has-changes' : ''}`}>
            <div className="studio-save-status" role="status"><Icon name={sujo ? 'edit' : 'checkCircle'} size={19} /><div><strong>{sujo ? 'Você tem alterações não salvas' : 'Tudo em dia por aqui'}</strong><span>{!editavel ? 'Este formulário está disponível apenas para consulta.' : sujo ? 'Salve para aplicar as mudanças ao formulário.' : 'Edite as perguntas e confira a prévia antes de salvar.'}</span></div></div>
            {editavel && <div className="studio-save-actions">
              <button type="button" className="link-btn" onClick={() => (sujo ? setDescartar(() => carregar) : carregar())} disabled={salvando}>Cancelar</button>
              <button type="button" className="primary-button" onClick={salvar} disabled={salvando || (!sujo && formulario.salvo)}><Icon name="save" size={17} /> {salvando ? 'Salvando…' : 'Salvar alterações'}</button>
            </div>}
          </footer>
        </>
      )}

      {modalMatching && (
        <ModalCriterioMatching
          usados={rascunho.perguntas.map((p) => Number(p.criterioId)).filter(Boolean)}
          onFechar={() => setModalMatching(false)}
          onSelecionar={adicionarMatching}
          onIrCatalogo={irParaCatalogoMatching}
        />
      )}

      {previa && <PreviaFormulario previa={previa} onFechar={() => setPrevia(null)} />}

      {confirmarEncerrar && (
        <Modal
          titulo="Encerrar novas respostas?"
          descricao={`Os ${aba.rotulo.toLowerCase()} deixam de poder se cadastrar enquanto o formulário estiver encerrado. As respostas já enviadas são mantidas.`}
          onFechar={() => setConfirmarEncerrar(false)}
          acoes={(
            <>
              <button type="button" className="ghost-button" onClick={() => setConfirmarEncerrar(false)} data-autofocus>Cancelar</button>
              <button type="button" className="danger-button" onClick={encerrar} disabled={encerrando}>{encerrando ? 'Encerrando…' : 'Encerrar'}</button>
            </>
          )}
        />
      )}

      {duplicando && (
        <DuplicarFormularioModal
          tipo={tipo}
          origem={formulario.programa}
          programas={programas}
          onFechar={() => setDuplicando(false)}
          onDuplicado={aposDuplicar}
        />
      )}

      {confirmarExclusao && (
        <Modal
          titulo="Excluir rascunho?"
          descricao={`O rascunho de ${aba.rotulo.toLowerCase()} será apagado e o programa volta às perguntas sugeridas.`}
          onFechar={() => setConfirmarExclusao(false)}
          acoes={(
            <>
              <button type="button" className="ghost-button" onClick={() => setConfirmarExclusao(false)} data-autofocus>Cancelar</button>
              <button type="button" className="danger-button" onClick={excluirRascunho} disabled={excluindo}>{excluindo ? 'Excluindo…' : 'Excluir'}</button>
            </>
          )}
        />
      )}

      {descartar && (
        <Modal
          titulo="Descartar alterações?"
          descricao="As alterações não salvas neste formulário serão perdidas."
          onFechar={() => setDescartar(null)}
          acoes={(
            <>
              <button type="button" className="ghost-button" onClick={() => setDescartar(null)} data-autofocus>Continuar editando</button>
              <button type="button" className="danger-button" onClick={() => { const fn = descartar; setDescartar(null); fn(); }}>Descartar</button>
            </>
          )}
        />
      )}
    </section>
  );
}

export function PreviaFormulario({ previa, onFechar }) {
  const [respostas, setRespostas] = useState({});
  const publico = ABAS.find((a) => a.tipo === previa.tipo)?.rotulo.toLowerCase();
  const total = previa.perguntas.length;
  const visiveis = perguntasVisiveis(previa.perguntas, respostas).length;
  const temCondicoes = previa.perguntas.some((p) => p.visivelSe);
  const problema = validarRascunho(previa.perguntas);

  return (
    <Modal
      titulo={`Prévia: cadastro de ${publico}`}
      descricao="Veja como este formulário ficará para o aluno após a publicação. As respostas aqui são apenas para teste."
      onFechar={onFechar}
      tamanho="lg"
      className="studio-preview-modal"
    >
      <div className="studio-preview-context">
        <span><Icon name="calendar" size={15} /> Programa {previa.programa}</span>
        <span><Icon name="eye" size={15} /> Simulação de publicação</span>
        <strong>{total} {total === 1 ? 'pergunta' : 'perguntas'}</strong>
      </div>
      <div className="preview-form">
        {problema ? (
          <p className="form-error" role="alert"><Icon name="alert" size={16} /> {problema} Corrija no editor para visualizar o formulário como publicado.</p>
        ) : total === 0 ? (
          <p className="empty-copy">Sem perguntas adicionais. O cadastro tem apenas os campos fixos do perfil.</p>
        ) : (
          <>
            {temCondicoes && <p className="studio-preview-notice" role="status"><Icon name="info" size={16} /> {visiveis} de {total} perguntas visíveis. As perguntas condicionais aparecem conforme suas respostas, como no cadastro publicado.</p>}
            <PerguntasAdicionais
              perguntas={previa.perguntas}
              valores={respostas}
              onChange={(id, valor) => setRespostas((atual) => ({ ...atual, [id]: valor }))}
            />
          </>
        )}
      </div>
    </Modal>
  );
}

function ModalCriterioMatching({ usados, onFechar, onSelecionar, onIrCatalogo }) {
  const [lista, setLista] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');

  useEffect(() => {
    let ativo = true;
    api.criteriosMatchingAtivos()
      .then((dados) => { if (ativo) setLista(dados); })
      .catch((e) => { if (ativo) setErro(e.message || 'Não foi possível carregar os critérios.'); })
      .finally(() => { if (ativo) setCarregando(false); });
    return () => { ativo = false; };
  }, []);

  const disponiveis = lista.filter((c) => !usados.includes(Number(c.id)));

  return (
    <Modal
      titulo="Adicionar pergunta de matching"
      descricao="Selecione um critério ativo do catálogo. O enunciado e o tipo vêm da versão atual."
      onFechar={onFechar}
      tamanho="lg"
    >
      {carregando && <p className="empty-copy" role="status">Carregando critérios…</p>}
      {erro && <p className="form-error" role="alert">{erro}</p>}
      {!carregando && !lista.length && (
        <div className="matching-empty">
          <Icon name="spark" size={28} />
          <h3>Catálogo vazio</h3>
          <p>
            Cadastre critérios em Matching → Critérios de matching.
            Seu rascunho deste formulário fica preservado em memória local ao voltar.
          </p>
          <Link className="primary-button inline" to="/coordenacao/matching" onClick={onIrCatalogo}>
            Abrir catálogo de critérios
          </Link>
        </div>
      )}
      {!carregando && lista.length > 0 && !disponiveis.length && (
        <p className="empty-copy">Todos os critérios ativos já estão neste formulário.</p>
      )}
      <div className="matching-catalog-list">
        {disponiveis.map((criterio) => {
          const versao = criterio.versao || {};
          return (
            <button
              key={criterio.id}
              type="button"
              className="matching-catalog-pick"
              onClick={() => onSelecionar(criterio)}
            >
              <strong>{criterio.nome}</strong>
              <span>{versao.enunciadoPadrao || criterio.descricao || 'Sem enunciado'}</span>
              <small>
                {TIPOS_PERGUNTA.find((t) => t.valor === versao.tipo)?.rotulo || versao.tipo}
                {' · '}v{versao.versao || criterio.versaoAtual || 1}
              </small>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

export function PerguntaEditor({
  pergunta, indice, total, anteriores = [], secoes = [], somenteLeitura = false,
  arrastando, sobre, onDragStart, onDragOver, onDrop, onDragEnd,
  onChange, onMover, onRemover,
}) {
  const [expandida, setExpandida] = useState(indice === 0 || !pergunta.enunciado.trim() || !tipoPerguntaSuportado(pergunta.tipo));
  const corpoId = useId();
  const enunciadoId = useId();
  const tipoId = useId();
  const ajudaId = useId();
  const secaoId = useId();
  const secoesId = useId();
  const condicaoId = useId();
  const [confirmar, setConfirmar] = useState(false);
  const ehMatching = tipoPerguntaMatching(pergunta.tipo);
  const precisaOpcoes = comOpcoes(pergunta.tipo);
  const alternativas = pergunta.alternativas || [];
  const condicao = pergunta.visivelSe;
  const perguntaAlvo = anteriores.find((p) => p.id === condicao?.perguntaId);
  const opcoesAlvo = comOpcoes(perguntaAlvo?.tipo)
    ? (perguntaAlvo.opcoes || []).filter((o) => o.trim())
    : (perguntaAlvo?.alternativas || []).map((a) => a.rotulo);

  function editarOpcao(i, valor) {
    onChange({ opcoes: pergunta.opcoes.map((o, j) => (j === i ? valor : o)) });
  }

  function editarCondicao(parcial) {
    if (parcial === null) {
      onChange({ visivelSe: null });
      return;
    }
    const atual = condicao || { perguntaId: anteriores[0]?.id || '', operador: 'igual', valor: '' };
    onChange({ visivelSe: { ...atual, ...parcial } });
  }

  return (
    <li
      className={`question-card${arrastando ? ' dragging' : ''}${sobre ? ' drop-target' : ''}${ehMatching ? ' matching-q' : ''}${expandida ? ' expanded' : ''}`}
      id={`editor-${pergunta.id}`}
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; onDragOver?.(); }}
      onDrop={(e) => { e.preventDefault(); onDrop?.(); }}
    >
      <div className="question-head">
        <button
          type="button"
          className="question-grip"
          draggable={!somenteLeitura}
          disabled={somenteLeitura}
          aria-label={`Arrastar pergunta ${indice + 1}`}
          title="Arraste para reordenar"
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', String(indice));
            onDragStart?.();
          }}
          onDragEnd={() => onDragEnd?.()}
        >
          <Icon name="grip" size={16} />
        </button>
        <button type="button" className="studio-question-toggle" aria-expanded={expandida} aria-controls={corpoId} onClick={() => setExpandida((v) => !v)}>
          <span className="studio-question-number">{String(indice + 1).padStart(2, '0')}</span>
          <span className="studio-question-title"><strong>{pergunta.enunciado.trim() || 'Sua nova pergunta'}</strong><span>{TIPOS_PERGUNTA.find((t) => t.valor === pergunta.tipo)?.rotulo || 'Tipo não suportado'}<span aria-hidden="true"> · </span>{pergunta.obrigatoria ? 'Obrigatória' : 'Opcional'}{condicao && ' · Condicional'}</span></span>
          <Icon name="chevronDown" size={17} />
        </button>
        <div className="question-tools">
          <button type="button" className="icon-square" onClick={() => onMover(-1)} disabled={somenteLeitura || indice === 0} aria-label={`Mover pergunta ${indice + 1} para cima`}><Icon name="arrowUp" size={16} /></button>
          <button type="button" className="icon-square" onClick={() => onMover(1)} disabled={somenteLeitura || indice === total - 1} aria-label={`Mover pergunta ${indice + 1} para baixo`}><Icon name="arrowDown" size={16} /></button>
          <button type="button" className="icon-square danger" disabled={somenteLeitura} onClick={() => setConfirmar(true)} aria-label={`Excluir pergunta ${indice + 1}`}><Icon name="trash" size={16} /></button>
        </div>
      </div>

      <fieldset className="studio-question-body" id={corpoId} hidden={!expandida} disabled={somenteLeitura}>
        <div className="studio-question-tags"><span className={`matching-tag${ehMatching ? '' : ' custom'}`}>{ehMatching ? `Critério: ${pergunta.criterioNome || '#' + pergunta.criterioId}` : 'Pergunta personalizada'}</span>{condicao && <span className="matching-tag" title={rotuloCondicao(condicao, anteriores)}>Condicional</span>}</div>
        <label className="q-label" htmlFor={enunciadoId}>Enunciado</label>
        <span className="q-input-wrap">
          <Icon name="chat" size={16} />
          <input id={enunciadoId} className="question-statement" value={pergunta.enunciado} maxLength={200} placeholder="Digite a pergunta" onChange={(e) => onChange({ enunciado: e.target.value })} aria-invalid={!pergunta.enunciado.trim() || undefined} />
        </span>
        {!pergunta.enunciado.trim() && <span className="error-message">O enunciado é obrigatório.</span>}

        <label className="q-label" htmlFor={tipoId}>Tipo de resposta</label>
        {!tipoPerguntaSuportado(pergunta.tipo) && <p className="error-message" role="alert">Tipo não suportado ({String(pergunta.tipo)}). Remova ou substitua esta pergunta.</p>}
        {ehMatching ? (
          <p className="q-hint locked-type">
            {TIPOS_PERGUNTA.find((t) => t.valor === pergunta.tipo)?.rotulo || pergunta.tipo}
            {' · '}versão do critério {pergunta.criterioVersao}
          </p>
        ) : (
          <select id={tipoId} className="q-select" value={pergunta.tipo} onChange={(e) => onChange({ tipo: e.target.value })}>
            {!tipoPerguntaSuportado(pergunta.tipo) && <option value={pergunta.tipo} disabled>Tipo não suportado ({String(pergunta.tipo)})</option>}
            {TIPOS_COMUNS.map((t) => <option key={t.valor} value={t.valor}>{t.rotulo}</option>)}
          </select>
        )}

        {precisaOpcoes && (
          <fieldset className="q-options">
            <legend>Opções</legend>
            {pergunta.opcoes.map((opcao, i) => (
              <div key={i} className="q-option">
                <span className={`q-option-mark ${pergunta.tipo}`} aria-hidden="true" />
                <input value={opcao} maxLength={80} onChange={(e) => editarOpcao(i, e.target.value)} aria-label={`Opção ${i + 1} da pergunta ${indice + 1}`} placeholder={`Opção ${i + 1}`} />
                <button type="button" className="icon-square danger" onClick={() => onChange({ opcoes: pergunta.opcoes.filter((_, j) => j !== i) })} disabled={pergunta.opcoes.length <= 1} aria-label={`Remover opção ${i + 1}`}><Icon name="trash" size={15} /></button>
              </div>
            ))}
            <button type="button" className="add-option" onClick={() => onChange({ opcoes: [...pergunta.opcoes, `Opção ${pergunta.opcoes.length + 1}`] })} disabled={pergunta.opcoes.length >= 20}>
              <Icon name="plus" size={15} /> Adicionar opção
            </button>
          </fieldset>
        )}

        {ehMatching && alternativas.length > 0 && (
          <fieldset className="q-options readonly">
            <legend>Alternativas do critério</legend>
            <ul className="matching-alt-readonly">
              {alternativas.map((alt) => (
                <li key={alt.id}>{alt.rotulo}</li>
              ))}
            </ul>
          </fieldset>
        )}

        <Toggle className="q-required" label="Resposta obrigatória" checked={pergunta.obrigatoria} onChange={(v) => onChange({ obrigatoria: v })} />

        <details className="studio-question-options" open={condicao ? true : undefined}>
          <summary><Icon name="settings" size={14} /> Mais configurações <span>Ajuda, seção e lógica condicional</span><Icon name="chevronDown" size={15} /></summary>
          <div className="studio-optional-grid">
        <div className="studio-question-field"><label className="q-label" htmlFor={ajudaId}>Texto de ajuda (opcional)</label>
        <span className="q-input-wrap">
          <Icon name="help" size={16} />
          <input id={ajudaId} value={pergunta.ajuda || ''} maxLength={300} placeholder="Explique como responder" onChange={(e) => onChange({ ajuda: e.target.value })} />
        </span>

        </div><div className="studio-question-field"><label className="q-label" htmlFor={secaoId}>Seção (opcional)</label>
        <span className="q-input-wrap">
          <Icon name="form" size={16} />
          <input id={secaoId} list={secoesId} value={pergunta.secao || ''} maxLength={60} placeholder="Ex.: Rotina e disponibilidade" onChange={(e) => onChange({ secao: e.target.value })} />
          <datalist id={secoesId}>{secoes.map((s) => <option key={s} value={s} />)}</datalist>
        </span>

        </div>
          </div>
        {anteriores.length > 0 && (
          <div className="q-condition" id={condicaoId}>
            <Toggle
              className="q-required"
              label="Lógica condicional"
              descricao="Mostrar esta pergunta só se a resposta de outra pergunta anterior cumprir a condição."
              checked={Boolean(condicao)}
              onChange={(ligado) => {
                if (!ligado) editarCondicao(null);
                else editarCondicao({ perguntaId: anteriores[anteriores.length - 1].id, operador: 'igual', valor: '' });
              }}
            />
            {condicao && (
              <div className="q-condition-fields">
                <label>
                  <span>Pergunta</span>
                  <select value={condicao.perguntaId} onChange={(e) => editarCondicao({ perguntaId: e.target.value, valor: '' })}>
                    {anteriores.map((p, i) => (
                      <option key={p.id} value={p.id}>{i + 1}. {p.enunciado.trim() || '(sem enunciado)'}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Condição</span>
                  <select value={condicao.operador} onChange={(e) => editarCondicao({ operador: e.target.value })}>
                    {OPERADORES_CONDICAO.map((op) => <option key={op.valor} value={op.valor}>{op.rotulo}</option>)}
                  </select>
                </label>
                {operadorPrecisaValor(condicao.operador) && (
                  <label>
                    <span>Valor</span>
                    {opcoesAlvo.length > 0 ? (
                      <select value={condicao.valor || ''} onChange={(e) => editarCondicao({ valor: e.target.value })}>
                        <option value="">Selecione</option>
                        {opcoesAlvo.map((opcao) => <option key={opcao} value={opcao}>{opcao}</option>)}
                      </select>
                    ) : (
                      <input value={condicao.valor || ''} maxLength={300} placeholder="Valor esperado" onChange={(e) => editarCondicao({ valor: e.target.value })} />
                    )}
                  </label>
                )}
                <p className="q-hint"><Icon name="info" size={14} /> {rotuloCondicao(condicao, anteriores)}</p>
              </div>
            )}
          </div>
        )}

        </details>
      </fieldset>
      {confirmar && (
        <Modal
          titulo={`Excluir pergunta ${indice + 1}?`}
          descricao={pergunta.enunciado ? `“${pergunta.enunciado}” será removida ao salvar.` : 'A pergunta será removida ao salvar.'}
          onFechar={() => setConfirmar(false)}
          acoes={(
            <>
              <button type="button" className="ghost-button" onClick={() => setConfirmar(false)} data-autofocus>Cancelar</button>
              <button type="button" className="danger-button" onClick={() => { setConfirmar(false); onRemover(); }}>Excluir</button>
            </>
          )}
        />
      )}
    </li>
  );
}
