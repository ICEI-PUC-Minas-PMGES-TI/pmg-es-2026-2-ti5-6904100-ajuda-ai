import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import Icon from '../../components/Icon';
import { textoResposta, TIPOS_PERGUNTA } from '../../components/PerguntasAdicionais';
import { dataCurta } from './comum';
import './respostas.css';

const PUBLICOS = [
  { tipo: 'apadrinhado', rotulo: 'Apadrinhados', icone: 'users' },
  { tipo: 'padrinho', rotulo: 'Padrinhos', icone: 'school' },
];
const VISOES = [
  { visao: 'aluno', rotulo: 'Por aluno', icone: 'person' },
  { visao: 'pergunta', rotulo: 'Por pergunta', icone: 'clipboard' },
];

function normalizar(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export default function FormularioRespostasPage() {
  const [params, setParams] = useSearchParams();
  const tipo = params.get('tipo') === 'padrinho' ? 'padrinho' : 'apadrinhado';
  const programa = params.get('programa') || undefined;
  const visao = params.get('visao') === 'pergunta' ? 'pergunta' : 'aluno';
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const requisicao = useRef(0);

  const carregar = useCallback(async () => {
    const atual = ++requisicao.current;
    setCarregando(true);
    setErro('');
    setDados(null);
    try {
      const resultado = await (visao === 'aluno'
        ? api.respostasFormulario(tipo, programa)
        : api.respostasPorPergunta(tipo, programa));
      if (atual === requisicao.current) setDados(resultado);
    } catch (error) {
      if (atual === requisicao.current) setErro(error.message || 'Não foi possível carregar as respostas.');
    } finally {
      if (atual === requisicao.current) setCarregando(false);
    }
  }, [tipo, programa, visao]);

  useEffect(() => {
    setBusca('');
    carregar();
    return () => { requisicao.current += 1; };
  }, [carregar]);

  function selecionar(chave, valor) {
    const novos = new URLSearchParams(params);
    novos.set(chave, valor);
    setParams(novos);
  }

  const publico = PUBLICOS.find((p) => p.tipo === tipo);
  const outroPublico = PUBLICOS.find((p) => p.tipo !== tipo);
  const lista = (visao === 'aluno' ? dados?.envios : dados?.perguntas) || [];
  const filtrados = useMemo(() => {
    const termo = normalizar(busca.trim());
    return lista.filter((item) => !termo || normalizar(
      visao === 'aluno' ? item.nome + ' ' + item.email : item.enunciado,
    ).includes(termo));
  }, [lista, busca, visao]);
  const destinoFormulario = '/coordenacao/formularios?tipo=' + tipo
    + (programa ? '&programa=' + encodeURIComponent(programa) : '');

  return (
    <section className="responses-page">
      <header className="dash-header">
        <div>
          <span className="eyebrow"><Icon name="clipboard" size={14} /> ESCUTA E ACOMPANHAMENTO</span>
          <h1>Respostas dos formulários</h1>
          <p>Conheça cada participante e transforme as respostas em um acolhimento melhor.</p>
        </div>
        <Link className="mini-btn responses-back" to={destinoFormulario}>
          <Icon name="arrowLeft" size={16} /> Voltar ao formulário
        </Link>
      </header>

      <div className="responses-overview" role="group" aria-label="Resumo das respostas">
        <div className="responses-metric featured">
          <span className="responses-metric-icon"><Icon name="send" size={20} /></span>
          <div><dl><dt>Envios recebidos</dt><dd>{dados ? dados.total : '—'}</dd></dl><small>De {publico.rotulo.toLowerCase()} neste ciclo</small></div>
        </div>
        <div className="responses-metric">
          <span className="responses-metric-icon"><Icon name="calendar" size={20} /></span>
          <div><dl><dt>Ciclo do programa</dt><dd>{dados?.programa || programa || '—'}</dd></dl><small>Respostas organizadas por programa</small></div>
        </div>
        <div className="responses-metric">
          <span className="responses-metric-icon"><Icon name="file" size={20} /></span>
          <div><dl><dt>Formulário atual</dt><dd className="responses-version">{dados ? dados.versaoAtual > 0 ? 'Versão ' + dados.versaoAtual : 'Sem publicação' : '—'}</dd></dl><small>Cada envio mantém a versão respondida</small></div>
        </div>
      </div>

      <section className="responses-panel" aria-labelledby="responses-title">
        <header className="responses-panel-heading">
          <div><h2 id="responses-title">Respostas de {publico.rotulo.toLowerCase()}</h2><p>Escolha o público e a melhor forma de consultar.</p></div>
          <div className="responses-audiences" role="group" aria-label="Público do formulário">
            {PUBLICOS.map((p) => (
              <button key={p.tipo} type="button" aria-pressed={p.tipo === tipo}
                className={p.tipo === tipo ? 'active' : ''}
                onClick={() => p.tipo !== tipo && selecionar('tipo', p.tipo)}>
                <Icon name={p.icone} size={16} /> {p.rotulo}
              </button>
            ))}
          </div>
        </header>

        <div className="responses-toolbar">
          <div className="responses-views" role="group" aria-label="Forma de consulta">
            {VISOES.map((v) => (
              <button key={v.visao} type="button" aria-pressed={v.visao === visao}
                className={v.visao === visao ? 'active' : ''}
                onClick={() => v.visao !== visao && selecionar('visao', v.visao)}>
                <Icon name={v.icone} size={15} /> {v.rotulo}
              </button>
            ))}
          </div>
          <label className="search-field responses-search">
            <Icon name="search" size={16} />
            <span className="sr-only">{visao === 'aluno' ? 'Buscar aluno' : 'Buscar pergunta'}</span>
            <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)}
              placeholder={visao === 'aluno' ? 'Buscar por nome ou e-mail…' : 'Buscar por enunciado…'}
              disabled={carregando || !lista.length} />
          </label>
        </div>

        {carregando && <div className="coord-state responses-loading" role="status"><div className="coord-spinner" aria-hidden="true" /><p>Buscando respostas do formulário…</p></div>}
        {erro && <div className="dash-inline-error" role="alert">{erro}<button type="button" onClick={carregar}>Tentar novamente</button></div>}

        {!carregando && !erro && lista.length === 0 && (
          <div className="responses-empty">
            <div className="responses-empty-illustration" aria-hidden="true">
              <span className="responses-empty-dot dot-one" /><span className="responses-empty-dot dot-two" />
              <span className="responses-empty-paper"><Icon name="clipboard" size={38} /></span>
              <span className="responses-empty-check"><Icon name="chat" size={17} /></span>
            </div>
            <span className="responses-empty-kicker">{publico.rotulo} · Programa {dados?.programa || programa}</span>
            <h3>{dados?.total > 0 ? 'Estes envios não têm perguntas adicionais' : 'As respostas começam por aqui'}</h3>
            <p>{dados?.total > 0
              ? 'Os cadastros recebidos não têm respostas adicionais associadas. Consulte os detalhes na visão por aluno.'
              : 'Quando os ' + publico.rotulo.toLowerCase() + ' enviarem o cadastro neste ciclo, você poderá acompanhar cada envio e consultar as respostas por pergunta.'}</p>
            <div className="responses-empty-actions">
              {dados?.total > 0 && visao === 'pergunta'
                ? <button type="button" className="mini-btn primary" onClick={() => selecionar('visao', 'aluno')}><Icon name="person" size={16} /> Consultar por aluno</button>
                : <Link className="mini-btn primary" to={destinoFormulario}><Icon name="form" size={16} /> Ver formulário</Link>}
              <button type="button" className="responses-text-button" onClick={() => selecionar('tipo', outroPublico.tipo)}>Consultar {outroPublico.rotulo.toLowerCase()} <Icon name="arrow" size={14} /></button>
            </div>
          </div>
        )}

        {!carregando && !erro && lista.length > 0 && (
          <>
            <div className="responses-results" role="status">
              <span>{filtrados.length} {visao === 'aluno' ? filtrados.length === 1 ? 'envio' : 'envios' : filtrados.length === 1 ? 'pergunta' : 'perguntas'}{busca.trim() ? ' encontrado' + (filtrados.length === 1 ? '' : 's') : ''}</span>
              <span><Icon name={visao === 'aluno' ? 'info' : 'chart'} size={13} />{visao === 'aluno' ? 'Abra um envio para ler as respostas' : 'Respostas agrupadas por pergunta'}</span>
            </div>
            {filtrados.length === 0 ? (
              <div className="responses-no-results"><Icon name="search" size={26} /><h3>Nenhum resultado para esta busca</h3><p>Tente outro termo ou limpe o campo de busca.</p><button type="button" className="mini-btn" onClick={() => setBusca('')}>Limpar busca</button></div>
            ) : (
              <ul className="responses-list">
                {visao === 'aluno'
                  ? filtrados.map((envio, indice) => <EnvioCard key={envio.participacaoId} envio={envio} aberto={indice === 0} />)
                  : filtrados.map((pergunta, indice) => <PerguntaCard key={pergunta.perguntaId} pergunta={pergunta} indice={indice} />)}
              </ul>
            )}
          </>
        )}

        <footer className="responses-panel-footer"><Icon name="lock" size={13} /><span>As respostas preservam o formulário que o aluno preencheu, mesmo após novas publicações.</span></footer>
      </section>
    </section>
  );
}

function rotuloVersao(versao) {
  return versao == null ? 'Sem formulário' : 'Versão ' + versao;
}

function EnvioCard({ envio, aberto }) {
  const iniciais = envio.nome.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((n) => n[0]).join('');
  const respondidas = envio.respostas.filter((r) => r.resposta !== null).length;
  return (
    <li className="response-submission">
      <details open={aberto}>
        <summary>
          <span className="response-avatar" aria-hidden="true">{iniciais}</span>
          <span className="response-person"><strong>{envio.nome}</strong><span>{envio.email}</span></span>
          <span className="response-date"><Icon name="calendar" size={13} /> {dataCurta(envio.enviadoEm)}</span>
          <span className="response-version-tag">{rotuloVersao(envio.versao)}</span>
          <Icon name="chevronDown" size={17} className="response-disclosure" />
        </summary>
        <div className="response-submission-body">
          {envio.respostas.length > 0 && <div className="response-submission-caption"><Icon name="clipboard" size={14} /><span>{respondidas} de {envio.respostas.length} perguntas respondidas</span></div>}
          {envio.respostas.length === 0
            ? <p className="response-no-extras">Este cadastro foi enviado sem perguntas adicionais.</p>
            : <dl className="response-pairs">{envio.respostas.map((r, indice) => (
              <div key={r.perguntaId}><dt><span>{String(indice + 1).padStart(2, '0')}</span>{r.enunciado}</dt><dd className={r.resposta === null ? 'unanswered' : undefined}>{r.resposta === null ? 'Sem resposta' : textoResposta(r.resposta)}</dd></div>
            ))}</dl>}
        </div>
      </details>
    </li>
  );
}

function PerguntaCard({ pergunta, indice }) {
  const opcoes = Object.entries(pergunta.contagem).sort((a, b) => b[1] - a[1]);
  return (
    <li className="response-question">
      <header>
        <span className="response-question-number">{String(indice + 1).padStart(2, '0')}</span>
        <div><span className="response-question-type">{TIPOS_PERGUNTA.find((t) => t.valor === pergunta.tipo)?.rotulo || 'Pergunta'}</span><h3>{pergunta.enunciado}</h3></div>
        <span className="response-count-tag">{pergunta.total} {pergunta.total === 1 ? 'resposta' : 'respostas'}</span>
      </header>
      <p className="response-question-versions">Presente nas versões {[...pergunta.versoes].sort((a, b) => a - b).join(', ')}</p>
      {opcoes.length > 0 ? (
        <ul className="response-bars">{opcoes.map(([opcao, total]) => (
          <li key={opcao}>
            <div><span>{opcao}</span><strong>{total}<small> · {pergunta.total ? Math.round(total / pergunta.total * 100) : 0}%</small></strong></div>
            <span className="response-bar" aria-hidden="true"><i style={{ width: (pergunta.total ? Math.min(100, total / pergunta.total * 100) : 0) + '%' }} /></span>
          </li>
        ))}</ul>
      ) : pergunta.respostas.length > 0 ? (
        <dl className="response-text-answers">{pergunta.respostas.map((r) => (
          <div key={r.usuarioId + '-' + r.versao}><dt>{r.nome}<span>{rotuloVersao(r.versao)}</span></dt><dd>{textoResposta(r.resposta)}</dd></div>
        ))}</dl>
      ) : <p className="response-no-extras">Esta pergunta ainda não recebeu respostas.</p>}
    </li>
  );
}
