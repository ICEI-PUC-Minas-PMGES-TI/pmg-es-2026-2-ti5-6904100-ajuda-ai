import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import Modal from '../../components/Modal';
import { useToast } from '../../components/Toast';

const ELEGIBILIDADE = { todos: 'Todos', padrinho: 'Padrinhos', apadrinhado: 'Apadrinhados' };

// Mesma lista que a API aceita (ACOES_XP): uma ação fora dela nunca seria aplicada.
export const ACOES_XP = {
  ENCONTRO_REALIZADO: 'Encontro realizado',
  MISSAO_ENCONTRO: 'Missão de encontro',
  MISSAO_PUCSTOPS: 'Missão de PucStops',
  VISITA_PUCSTOP: 'Visita a um PucStop',
};

const acaoSuportada = (acao) => Object.hasOwn(ACOES_XP, acao);
export const nomeDaAcao = (acao) => acaoSuportada(acao) ? ACOES_XP[acao] : acao;

// O que cada ação usa da regra (CAMPOS_DA_ACAO na API). A combinação só é
// consultada entre encontro e missão de encontro, e entre visita e missão de PucStops.
const AVISO_MISSAO = 'A missão paga o XP com que foi publicada. A regra define quem pode receber e quantas vezes.';
export const CAMPOS_DA_ACAO = {
  ENCONTRO_REALIZADO: { valor: true, elegibilidadeELimite: true, combinaCom: 'MISSAO_ENCONTRO', somaCom: 'Soma com o XP da missão de encontro' },
  MISSAO_ENCONTRO: { valor: false, elegibilidadeELimite: true, combinaCom: 'ENCONTRO_REALIZADO', somaCom: 'Soma com o XP do encontro realizado', aviso: AVISO_MISSAO },
  MISSAO_PUCSTOPS: { valor: false, elegibilidadeELimite: true, combinaCom: 'VISITA_PUCSTOP', somaCom: 'Soma com o XP das próximas visitas ao PucStop', aviso: AVISO_MISSAO },
  VISITA_PUCSTOP: { valor: false, elegibilidadeELimite: false, combinaCom: 'MISSAO_PUCSTOPS', somaCom: 'As próximas visitas somam com o XP da missão de PucStops', aviso: 'Cada PucStop paga o próprio XP. A combinação é definida na hora da visita.' },
};

const camposDe = (acao) => acaoSuportada(acao) ? CAMPOS_DA_ACAO[acao] : { valor: true, elegibilidadeELimite: true, combinaCom: null };

/** Corpo da regra só com os campos que a ação usa: a API recusa os demais. */
export function corpoDaRegra(acao, dados) {
  const campos = camposDe(acao);
  const limite = dados.get('limiteRepeticoes');
  return {
    ...(campos.valor && { valorXp: Number(dados.get('valorXp')) }),
    ...(campos.elegibilidadeELimite && {
      elegibilidade: dados.get('elegibilidade'),
      limiteRepeticoes: limite === '' || limite === null ? null : Number(limite),
    }),
    combinavelCom: dados.getAll('combinavelCom'),
  };
}

function FormularioRegra({ regra, onSalvar, onFechar }) {
  const versao = regra?.versao;
  const [acao, setAcao] = useState(regra?.acao ?? Object.keys(ACOES_XP)[0]);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const campos = camposDe(acao);

  async function salvar(evento) {
    evento.preventDefault();
    if (ocupado) return;
    const dados = new FormData(evento.currentTarget);
    const corpo = corpoDaRegra(acao, dados);
    setOcupado(true);
    setErro('');
    try {
      const salva = regra
        ? await api.editarRegraXp(regra.id, corpo)
        : await api.criarRegraXp({
          acao,
          programa: dados.get('programa').trim() || null,
          ...corpo,
        });
      onSalvar(salva);
    } catch (e) {
      setErro(e.motivo === 'acao-duplicada' ? 'Já existe uma regra ativa para esta ação neste ciclo.' : e.message);
      setOcupado(false);
    }
  }

  return (
    <Modal titulo={regra ? `Editar ${nomeDaAcao(regra.acao)} · ${regra.programa ?? 'Todos os ciclos'}` : 'Nova regra de XP'}
      descricao={regra ? `Salvar cria a versão ${regra.versaoAtual + 1}.` : 'A regra começa inativa.'}
      onFechar={ocupado ? undefined : onFechar}>
      <form className="pucstop-form" onSubmit={salvar}>
        {!regra && (
          <label>Ação
            <select name="acao" value={acao} onChange={(e) => setAcao(e.target.value)}>
              {Object.entries(ACOES_XP).map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}
            </select>
          </label>
        )}
        {!regra && (
          <label>Ciclo
            <input name="programa" pattern="\d{4}/[12]" placeholder="Todos os ciclos (ex. 2026/2)" />
          </label>
        )}
        {campos.aviso && <p className="field-hint">{campos.aviso}</p>}
        {campos.valor && (
          <label>Valor em XP<input name="valorXp" type="number" min={1} required defaultValue={versao?.valorXp ?? ''} /></label>
        )}
        {campos.elegibilidadeELimite && (
          <>
            <label>Elegibilidade
              <select name="elegibilidade" defaultValue={versao?.elegibilidade ?? 'todos'}>
                {Object.entries(ELEGIBILIDADE).map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}
              </select>
            </label>
            <label>Limite de repetições por ciclo
              <input name="limiteRepeticoes" type="number" min={1} defaultValue={versao?.limiteRepeticoes ?? ''} placeholder="Sem limite" />
            </label>
          </>
        )}
        {campos.combinaCom && (
          <label className="pucstop-check">
            <input key={campos.combinaCom} type="checkbox" name="combinavelCom" value={campos.combinaCom}
              defaultChecked={versao?.combinavelCom.includes(campos.combinaCom)} />
            {campos.somaCom}
          </label>
        )}
        {erro && <p className="dash-inline-error" role="alert">{erro}</p>}
        <button className="mini-btn primary" type="submit" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Salvar regra'}</button>
      </form>
    </Modal>
  );
}

export default function RegrasXpPage() {
  const [regras, setRegras] = useState(null);
  const [erro, setErro] = useState('');
  const [form, setForm] = useState(null);
  const [historico, setHistorico] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const toast = useToast();

  const carregar = useCallback(async () => {
    setErro('');
    try { setRegras(await api.regrasXp()); }
    catch (e) { setErro(e.message); }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  async function abrir(regra, paraEditar) {
    setOcupado(true);
    setErro('');
    try {
      const detalhe = await api.regraXp(regra.id);
      if (paraEditar) setForm({ regra: detalhe });
      else setHistorico(detalhe);
    } catch (e) { setErro(e.message); }
    finally { setOcupado(false); }
  }

  async function alterarStatus(regra) {
    setOcupado(true);
    setErro('');
    try {
      const atual = await api.definirStatusRegraXp(regra.id, !regra.ativo);
      setRegras((lista) => lista.map((item) => item.id === atual.id ? atual : item));
      toast(atual.ativo ? 'Regra ativada.' : 'Regra desativada.', 'sucesso');
    } catch (e) { setErro(e.message); }
    finally { setOcupado(false); }
  }

  return (
    <section className="users-page">
      <header className="dash-header">
        <h1>Regras de XP</h1>
        <button type="button" className="mini-btn primary" onClick={() => setForm({})} disabled={ocupado}>Nova regra</button>
      </header>
      {erro && <div className="dash-inline-error" role="alert">{erro} <button type="button" onClick={carregar}>Tentar novamente</button></div>}
      {!regras && !erro && <p role="status">Carregando regras…</p>}
      {regras?.length === 0 && <p className="empty-copy">Nenhuma regra cadastrada.</p>}
      {regras?.length > 0 && (
        <div className="users-table-wrap">
          <table className="users-table">
            <thead><tr><th>Ação</th><th>Ciclo</th><th>Versão</th><th>XP</th><th>Elegibilidade</th><th>Status</th><th>Ações</th></tr></thead>
            <tbody>{regras.map((regra) => {
              const suportada = acaoSuportada(regra.acao);
              const status = suportada ? (regra.ativo ? 'Ativa' : 'Inativa') : 'Ação não suportada';
              return (
                <tr key={regra.id}>
                  <td data-label="Ação">{nomeDaAcao(regra.acao)}</td>
                  <td data-label="Ciclo">{regra.programa ?? 'Todos'}</td>
                  <td data-label="Versão">{regra.versaoAtual}</td>
                  <td data-label="XP">{regra.versao.valorXp ?? '—'}</td>
                  <td data-label="Elegibilidade">{camposDe(regra.acao).elegibilidadeELimite ? ELEGIBILIDADE[regra.versao.elegibilidade] : '—'}</td>
                  <td data-label="Status"><span className={`status-pill ${suportada && regra.ativo ? 'green' : 'muted'}`}>{status}</span></td>
                  <td className="user-actions">
                    {suportada && <button className="mini-btn" type="button" disabled={ocupado} onClick={() => abrir(regra, true)}>Editar</button>}
                    <button className="mini-btn" type="button" disabled={ocupado} onClick={() => abrir(regra, false)}>Histórico</button>
                    {(suportada || regra.ativo) && (
                      <button className="mini-btn" type="button" disabled={ocupado} onClick={() => alterarStatus(regra)}>{regra.ativo ? 'Desativar' : 'Ativar'}</button>
                    )}
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
      {form && <FormularioRegra regra={form.regra} onFechar={() => setForm(null)} onSalvar={() => {
        setForm(null);
        toast('Regra salva.', 'sucesso');
        carregar();
      }} />}
      {historico && (
        <Modal titulo={`Histórico de ${nomeDaAcao(historico.acao)}`} onFechar={() => setHistorico(null)}>
          <ul>
            {historico.versoes.map((v) => (
              <li key={v.id}>
                <strong>Versão {v.versao}{v.valorXp !== null && ` · ${v.valorXp} XP`}</strong>
                {camposDe(historico.acao).elegibilidadeELimite && (
                  <p>{ELEGIBILIDADE[v.elegibilidade]} · {v.limiteRepeticoes ?? 'Sem limite de repetições'}</p>
                )}
                {v.combinavelCom.length > 0 && <p>Combinável com {v.combinavelCom.map(nomeDaAcao).join(', ')}</p>}
                <p>{new Date(v.criadoEm).toLocaleString('pt-BR')} {v.criadoPor && `· ${v.criadoPor}`}</p>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </section>
  );
}
