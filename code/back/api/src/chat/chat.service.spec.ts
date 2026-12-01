import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Subject } from 'rxjs';
import { vi, afterEach } from 'vitest';
import { cenarioMatching } from '../../test/helpers/matching-cenario.js';
import { repositorioEmMemoria } from '../../test/helpers/repositorio-memoria.js';
import { UsuarioEntity } from '../usuarios/entities/usuario.entity.js';
import { ChatService } from './chat.service.js';

const autor = 'coord@pucminas.edu.br';
const cenario = (alunos = 3) =>
  cenarioMatching({ chatReal: true, padrinhos: 2, alunos });
const email = (c: ReturnType<typeof cenario>, id: number) =>
  c.participantes.find((p) => p.id === id)!.usuarioId;
const grupo = (c: ReturnType<typeof cenario>, padrinho = 1) =>
  c.conversas.find(
    (chat) =>
      chat.tipo === 'coletivo' &&
      chat.grupoId ===
        c.grupos.find((g) => g.padrinhoParticipacaoId === padrinho)!.id,
  )!;
const privado = (c: ReturnType<typeof cenario>, aluno = 100) =>
  c.conversas.find(
    (chat) =>
      chat.matchingVinculoId ===
      c.vinculos.find((v) => v.apadrinhadoParticipacaoId === aluno)!.id,
  )!;
const enviar = (
  c: ReturnType<typeof cenario>,
  chat: number,
  autorId: number,
  texto: string,
) => c.servicoChat.enviarMensagem(chat, email(c, autorId), texto, randomUUID());
afterEach(() => vi.useRealTimers());

describe('Chat integrado ao domínio de vínculos', () => {
  it('busca os perfis pelo manager transacional e consulta o Azure após liberar a transação', async () => {
    const c = cenario(1);
    await c.operacoes.vincular(100, 1, autor);

    const registrosUsuarios = c.participantes.map((participante, indice) => ({
      id: indice + 1,
      email: participante.usuarioId,
      nome: participante.respostas?.nome ?? participante.usuarioId,
    })) as UsuarioEntity[];
    const repositorioUsuarios = repositorioEmMemoria(registrosUsuarios);
    c.repos.UsuarioEntity = repositorioUsuarios;

    let transacaoAberta = false;
    const transacoes = c.dados.transaction.bind(c.dados);
    vi.spyOn(c.dados, 'transaction').mockImplementation(
      (async (executar: (manager: any) => Promise<unknown>) => {
        transacaoAberta = true;
        try {
          return await transacoes(executar as never);
        } finally {
          transacaoAberta = false;
        }
      }) as never,
    );
    const consultasDeUsuario: boolean[] = [];
    const encontrarUsuarios = repositorioUsuarios.find.bind(
      repositorioUsuarios,
    );
    vi.spyOn(repositorioUsuarios, 'find').mockImplementation(
      (async (opcoes: any) => {
        consultasDeUsuario.push(transacaoAberta);
        return encontrarUsuarios(opcoes);
      }) as never,
    );
    const consultasAzure: boolean[] = [];
    const storage = {
      urlFotoPerfil: vi.fn(async (id: number) => {
        consultasAzure.push(transacaoAberta);
        return `foto-${id}`;
      }),
    };
    const buscarAutoresPorEmails = vi.fn();
    const service = new ChatService(
      c.dados,
      storage as never,
      undefined,
      { buscarAutoresPorEmails } as never,
    );

    const conversas = await service.listar(email(c, 100));
    const participantes = conversas[0].participantes;

    expect(participantes).toHaveLength(2);
    expect(participantes.every((p) => p.fotoUrl?.startsWith('foto-'))).toBe(
      true,
    );
    expect(consultasDeUsuario).toEqual([true, true]);
    expect(consultasAzure).toEqual([false, false, false, false]);
    expect(buscarAutoresPorEmails).not.toHaveBeenCalled();
  });

  it('recibos de mensagens antigas avançam por revisão, sem repetir o histórico', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    await c.operacoes.vincular(101, 1, autor);
    const chat = grupo(c).id;
    const m = await enviar(c, chat, 1, 'Mensagem antiga');
    await c.servicoChat.listarMensagens(chat, email(c, 100));
    const a = await c.servicoChat.listarRecibos(chat, email(c, 1), 0, m.id);
    expect(a.recibos).toEqual([
      expect.objectContaining({
        id: m.id,
        recibos: { total: 2, entregues: 1, lidas: 1 },
      }),
    ]);
    expect(a.recibos[0]).not.toHaveProperty('texto');
    expect(
      (
        await c.servicoChat.listarRecibos(
          chat,
          email(c, 1),
          a.recibosRevisao,
          m.id,
        )
      ).recibos,
    ).toEqual([]);
    await c.servicoChat.listarMensagens(chat, email(c, 101));
    const b = await c.servicoChat.listarRecibos(
      chat,
      email(c, 1),
      a.recibosRevisao,
      m.id,
    );
    expect(b.recibos[0].recibos.lidas).toBe(2);
    expect(b.recibosRevisao).toBeGreaterThan(a.recibosRevisao);
    await expect(
      c.servicoChat.listarRecibos(chat, 'fora@teste.local', 0, m.id),
    ).rejects.toThrow(/encontrada/);
  });

  it('delta de recibos limita mensagens e não gera SAS de imagens', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    const imagem = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const mensagem = await c.servicoChat.enviarImagem(
      chat,
      email(c, 1),
      imagem,
    );
    const sasLeitura = vi.spyOn(c.armazenamento, 'sasLeitura');
    sasLeitura.mockClear();

    const delta = await c.servicoChat.listarRecibos(
      chat,
      email(c, 1),
      0,
      mensagem.id,
    );

    expect(delta.recibos).toHaveLength(1);
    expect(sasLeitura).not.toHaveBeenCalled();
  });

  it('entrega atrasada não apaga a leitura confirmada em outra sessão', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = privado(c).id;
    await enviar(c, chat, 1, 'Leitura concorrente');
    const repo = c.repos.ChatDestinatarioEntity,
      buscar = repo.find.bind(repo);
    const leituraConfirmada = new Date();
    let simular = true;
    vi.spyOn(repo, 'find').mockImplementation(async (opcoes: any) => {
      const copia = structuredClone(await buscar(opcoes));
      const filtros: Array<Record<string, unknown> | undefined> =
        Array.isArray(opcoes?.where)
        ? opcoes.where
        : [opcoes?.where];
      if (
        simular &&
        filtros.some((filtro) => filtro?.chatId === chat && !filtro?.lidaEm)
      ) {
        simular = false;
        c.recibos[0].lidaEm = leituraConfirmada;
        c.recibos[0].entregueEm = leituraConfirmada;
      }
      return copia;
    });
    const lista = await c.servicoChat.listar(email(c, 100));
    expect(c.recibos[0].lidaEm).toEqual(leituraConfirmada);
    expect(lista.find((c) => c.id === chat)?.naoLidas).toBe(0);
  });
  it('cria privado e coletivo na mesma transação, sem duplicar ao entrar outro aluno', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    await c.operacoes.vincular(101, 1, autor);
    await c.operacoes.vincular(100, 1, autor);
    expect(c.conversas.filter((c) => c.tipo === 'privado')).toHaveLength(2);
    expect(c.conversas.filter((c) => c.tipo === 'coletivo')).toHaveLength(1);
    expect(
      c.periodos.filter(
        (p) => p.chatId === grupo(c).id && p.ateMensagemId == null,
      ),
    ).toHaveLength(3);
    expect(
      (await c.servicoChat.listar(email(c, 100), '2026/2'))
        .map((c) => c.tipo)
        .sort(),
    ).toEqual(['coletivo', 'privado']);
  });
  it('grava evento na outbox para revisões de vínculo', async () => {
    const c = cenario();

    await c.operacoes.vincular(100, 1, autor);

    expect(c.outboxChat.length).toBeGreaterThan(0);
    expect(c.outboxChat).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          chatId: expect.any(Number),
          revisao: expect.any(Number),
          publicadoEm: null,
        }),
      ]),
    );
  });
  it('não cria conversa para vínculo inexistente, inativo ou participantes inelegíveis', async () => {
    const c = cenario();
    await expect(
      c.servicoChat.criarParaVinculo(c.dados.manager, 999),
    ).rejects.toThrow(/não encontrado/);
    await c.operacoes.vincular(100, 1, autor);
    c.vinculos[0].ativo = false;
    await expect(
      c.servicoChat.criarParaVinculo(c.dados.manager, c.vinculos[0].id),
    ).rejects.toThrow(/não encontrado/);
    c.vinculos[0].ativo = true;
    c.participantes[0].status = 'nao_aprovado';
    await expect(
      c.servicoChat.criarParaVinculo(c.dados.manager, c.vinculos[0].id),
    ).rejects.toThrow(/ativos/);
  });
  it('falha ao criar o coletivo desfaz privado, vínculo e períodos de acesso', async () => {
    const c = cenario();
    const repo = c.repos.ChatEntity,
      save = repo.save.bind(repo);
    vi.spyOn(repo, 'save').mockImplementation((async (v: any) => {
      if (v.tipo === 'coletivo') throw new Error('Falha coletivo');
      return save(v);
    }) as any);
    await expect(c.operacoes.vincular(100, 1, autor)).rejects.toThrow(
      /coletivo/,
    );
    expect(c.vinculos).toHaveLength(0);
    expect(c.conversas).toHaveLength(0);
    expect(c.periodos).toHaveLength(0);
  });
  it('pessoa que entra não recebe o histórico anterior do coletivo', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    await enviar(c, chat, 1, 'Antes da entrada');
    await c.operacoes.vincular(101, 1, autor);
    expect(
      (await c.servicoChat.listarMensagens(chat, email(c, 101))).mensagens,
    ).toEqual([]);
    await enviar(c, chat, 100, 'Depois da entrada');
    expect(
      (await c.servicoChat.listarMensagens(chat, email(c, 101))).mensagens.map(
        (m) => m.texto,
      ),
    ).toEqual(['Depois da entrada']);
  });
  it('transferência corta mensagens novas e preserva apenas o histórico permitido', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    await c.operacoes.vincular(101, 1, autor);
    const origem = grupo(c).id,
      privadoOrigem = privado(c).id;
    await enviar(c, origem, 1, 'Antes da saída');
    await enviar(c, privadoOrigem, 100, 'Privado anterior');
    await c.operacoes.transferir(
      c.vinculos.find((v) => v.apadrinhadoParticipacaoId === 100)!.id,
      {
        padrinhoDestinoId: 2,
        motivo: 'Acompanhamento',
        operacaoId: randomUUID(),
      },
      autor,
    );
    await enviar(c, origem, 101, 'Mensagem futura do grupo anterior');
    expect(
      (
        await c.servicoChat.listarMensagens(origem, email(c, 100))
      ).mensagens.map((m) => m.texto),
    ).toEqual(['Antes da saída']);
    expect(
      (await c.servicoChat.listarMensagens(privadoOrigem, email(c, 100)))
        .podeEnviar,
    ).toBe(false);
    await expect(
      enviar(c, privadoOrigem, 100, 'Não permitido'),
    ).rejects.toThrow(/encerrada/);
    expect(
      (await c.servicoChat.listar(email(c, 100))).filter((c) => c.podeEnviar),
    ).toHaveLength(2);
    expect(
      await c.servicoChat.buscarParticipantes(origem, email(c, 100)),
    ).toEqual([]);
  });
  it('voltar ao grupo preserva os períodos anteriores e não abre o intervalo ausente', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    await c.operacoes.vincular(101, 1, autor);
    const chat = grupo(c).id;
    await enviar(c, chat, 1, 'Primeiro período');
    const mov = await c.operacoes.transferir(
      c.vinculos[0].id,
      { padrinhoDestinoId: 2, motivo: 'Mudança', operacaoId: randomUUID() },
      autor,
    );
    await enviar(c, chat, 101, 'Intervalo ausente');
    await c.operacoes.transferir(
      mov.destino.id,
      { padrinhoDestinoId: 1, motivo: 'Retorno', operacaoId: randomUUID() },
      autor,
    );
    await enviar(c, chat, 1, 'Segundo período');
    expect(
      (await c.servicoChat.listarMensagens(chat, email(c, 100))).mensagens.map(
        (m) => m.texto,
      ),
    ).toEqual(['Primeiro período', 'Segundo período']);
    expect(
      c.periodos.filter((p) => p.chatId === chat && p.participacaoId === 100),
    ).toHaveLength(2);
  });
  it('revogação de status tira o acesso mesmo com JWT e cadastro de membro antigos', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    c.participantes.find((p) => p.id === 100)!.status = 'nao_aprovado';
    await expect(
      c.servicoChat.listarMensagens(grupo(c).id, email(c, 100)),
    ).rejects.toThrow(/não encontrada/);
    await expect(enviar(c, privado(c).id, 100, 'Negado')).rejects.toThrow(
      /não encontrada/,
    );
    expect(await c.servicoChat.listar(email(c, 100))).toEqual([]);
  });
  it('ciclo encerrado mantém consulta e impede novos envios', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    await enviar(c, grupo(c).id, 1, 'Registro do ciclo');
    c.programas[0].etapaAtual = 'encerramento';
    const resposta = await c.servicoChat.listarMensagens(
      grupo(c).id,
      email(c, 100),
    );
    expect(resposta.mensagens).toHaveLength(1);
    expect(resposta.podeEnviar).toBe(false);
    c.participantes.forEach((p) => {
      if (p.papel === 'padrinho' || p.papel === 'apadrinhado')
        p.status = 'concluido';
    });
    expect(
      (await c.servicoChat.listarMensagens(grupo(c).id, email(c, 100)))
        .mensagens,
    ).toHaveLength(1);
    await expect(enviar(c, grupo(c).id, 100, 'Negado')).rejects.toThrow(
      /ciclo foi encerrado/,
    );
  });
  it('ler no coletivo só confirma o recibo de quem leu', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    await c.operacoes.vincular(101, 1, autor);
    const chat = grupo(c).id;
    await enviar(c, chat, 1, 'Mensagem para duas pessoas');
    await c.servicoChat.listarMensagens(chat, email(c, 100));
    const m = (await c.servicoChat.listarMensagens(chat, email(c, 1)))
      .mensagens[0];
    expect(m.estado).not.toBe('lida');
    expect(m.recibos).toMatchObject({ total: 2, lidas: 1 });
    expect(
      (await c.servicoChat.listar(email(c, 101))).find((c) => c.id === chat)
        ?.naoLidas,
    ).toBe(1);
    await c.servicoChat.listarMensagens(chat, email(c, 101));
    expect(
      (await c.servicoChat.listarMensagens(chat, email(c, 1))).mensagens[0],
    ).toMatchObject({ estado: 'lida', recibos: { lidas: 2 } });
    const revisao = grupo(c).revisao;
    await c.servicoChat.listarMensagens(chat, email(c, 101));
    expect(grupo(c).revisao).toBe(revisao);
  });
  it('paginação não marca como lidas mensagens que não foram buscadas', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    for (let i = 0; i < 55; i++) await enviar(c, chat, 1, `Mensagem ${i}`);
    const primeira = await c.servicoChat.listarMensagens(chat, email(c, 100));
    expect(primeira.mensagens).toHaveLength(50);
    expect(primeira.temMais).toBe(true);
    expect(
      c.recibos.filter((r) => r.chatId === chat && r.lidaEm == null),
    ).toHaveLength(5);
    const antiga = await c.servicoChat.listarMensagens(
      chat,
      email(c, 100),
      primeira.mensagens[0].id,
    );
    expect(antiga.mensagens).toHaveLength(5);
    expect(antiga.temMais).toBe(false);
  });
  it('recupera mensagens após cursor em páginas sem duplicação', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    const marco = await enviar(c, chat, 1, 'Marco');
    for (let i = 0; i < 55; i++) await enviar(c, chat, 1, `Nova ${i}`);
    const a = await c.servicoChat.listarMensagens(
      chat,
      email(c, 100),
      undefined,
      marco.id,
    );
    const b = await c.servicoChat.listarMensagens(
      chat,
      email(c, 100),
      undefined,
      a.mensagens.at(-1)!.id,
    );
    expect(a.temMais).toBe(true);
    expect(b.temMais).toBe(false);
    expect(
      new Set([...a.mensagens, ...b.mensagens].map((m) => m.id)).size,
    ).toBe(55);
  });
  it('repetir o envio após timeout não duplica mensagem ou destinatários', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = privado(c).id,
      id = randomUUID();
    const a = await c.servicoChat.enviarMensagem(
      chat,
      email(c, 100),
      'Mensagem',
      id,
    );
    const b = await c.servicoChat.enviarMensagem(
      chat,
      email(c, 100),
      'Mensagem',
      id,
    );
    expect(b.id).toBe(a.id);
    expect(c.mensagens).toHaveLength(1);
    expect(c.recibos).toHaveLength(1);
    await expect(
      c.servicoChat.enviarMensagem(chat, email(c, 100), 'Outra intenção', id),
    ).rejects.toThrow(/identificador/);
  });
  it('mensagens de outro grupo não aparecem por nome igual ou por ID conhecido', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    await c.operacoes.vincular(101, 2, autor);
    c.grupos[1].nome = c.grupos[0].nome;
    await enviar(c, grupo(c, 2).id, 2, 'Reservado');
    await expect(
      c.servicoChat.listarMensagens(grupo(c, 2).id, email(c, 100)),
    ).rejects.toThrow(/não encontrada/);
    expect(await c.servicoChat.listar(email(c, 100), '2027/1')).toEqual([]);
  });
  it('cadastro de participante sem período de acesso não autoriza conversa', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    c.membros.push({
      id: 999,
      chatId: grupo(c).id,
      participacaoId: 101,
    } as any);
    await expect(
      c.servicoChat.listarMensagens(grupo(c).id, email(c, 101)),
    ).rejects.toThrow(/não encontrada/);
  });
  it('intervalo aberto divergente não autoriza mensagens após encerramento externo do vínculo', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    c.vinculos[0].ativo = false;
    c.mensagens.push({
      id: 1,
      chatId: grupo(c).id,
      remetenteParticipacaoId: 1,
      texto: 'Registro fora da participação',
    } as any);
    expect(
      (await c.servicoChat.listarMensagens(grupo(c).id, email(c, 100)))
        .mensagens,
    ).toEqual([]);
    expect(
      (await c.servicoChat.listarMensagens(grupo(c).id, email(c, 100)))
        .podeEnviar,
    ).toBe(false);
    c.programas[0].etapaAtual = 'encerramento';
    expect(
      (await c.servicoChat.listarMensagens(grupo(c).id, email(c, 100)))
        .mensagens,
    ).toEqual([]);
  });
  it('heartbeat revalida saída e encerra conexão já aberta sem enviar mensagens futuras', async () => {
    vi.useFakeTimers();
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    await c.operacoes.vincular(101, 1, autor);
    const chat = grupo(c).id,
      eventos: any[] = [];
    let encerrou = false;
    const stream = await c.servicoChat.observarMensagens(
      chat,
      email(c, 100),
      Date.now() + 60000,
    );
    const sub = stream.subscribe({
      next: (e) => eventos.push(e),
      complete: () => {
        encerrou = true;
      },
    });
    await vi.advanceTimersByTimeAsync(10);
    await c.operacoes.transferir(
      c.vinculos[0].id,
      { padrinhoDestinoId: 2, motivo: 'Mudança', operacaoId: randomUUID() },
      autor,
    );
    await enviar(c, chat, 101, 'Segredo posterior à saída');
    await vi.advanceTimersByTimeAsync(2100);
    expect(encerrou).toBe(true);
    expect(eventos.at(-1)).toMatchObject({
      type: 'chat.access',
      data: { chatId: chat, podeEnviar: false },
    });
    expect(eventos.at(-1).data).not.toHaveProperty('revogado');
    expect(JSON.stringify(eventos)).not.toContain('Segredo');
    sub.unsubscribe();
  });
  it('distingue encerramento do ciclo e revogação da consulta ao histórico', async () => {
    vi.useFakeTimers();
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    await c.operacoes.vincular(101, 1, autor);
    const chat = grupo(c).id;
    const mensagem = await enviar(c, chat, 1, 'Histórico do ciclo');
    const abrir = async (id: number) => {
      const eventos: Array<{ type?: string; data?: unknown }> = [];
      const stream = await c.servicoChat.observarMensagens(
        chat,
        email(c, id),
        Date.now() + 60_000,
      );
      const assinatura = stream.subscribe((evento) => eventos.push(evento));
      return { eventos, assinatura };
    };
    const padrinho = await abrir(1);
    const aluno = await abrir(100);
    try {
      await vi.advanceTimersByTimeAsync(10);
      expect(padrinho.eventos.at(-1)?.type).toBe('chat.ready');
      expect(aluno.eventos.at(-1)?.type).toBe('chat.ready');
      c.programas[0].etapaAtual = 'encerramento';
      c.participantes.find((p) => p.id === 100)!.status = 'nao_aprovado';
      await vi.advanceTimersByTimeAsync(2100);

      expect(padrinho.eventos.at(-1)).toEqual({
        type: 'chat.access',
        data: {
          chatId: chat,
          podeEnviar: false,
          motivoBloqueio: expect.stringContaining('ciclo foi encerrado'),
        },
      });
      expect(padrinho.assinatura.closed).toBe(true);
      expect(aluno.eventos.at(-1)).toEqual({
        type: 'chat.access',
        data: { chatId: chat, revogado: true },
      });
      expect(aluno.assinatura.closed).toBe(true);
      const historico = await c.servicoChat.listarMensagens(chat, email(c, 1));
      expect(historico.podeEnviar).toBe(false);
      expect(historico.mensagens.map((m) => m.id)).toEqual([mensagem.id]);
    } finally {
      aluno.assinatura.unsubscribe();
      padrinho.assinatura.unsubscribe();
    }
  });
  it('consulta o estado a cada 15 segundos quando o RabbitMQ está conectado', async () => {
    vi.useFakeTimers();
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const eventos = {
      observar: () => new Subject(),
      conectado: vi.fn(() => true),
    };
    (c.servicoChat as any).eventos = eventos;
    const consultar = vi.spyOn(
      c.servicoChat as any,
      'verificarAcessoEventos',
    );
    const stream = await c.servicoChat.observarMensagens(
      grupo(c).id,
      email(c, 100),
      Date.now() + 60000,
    );
    const assinatura = stream.subscribe();

    await vi.advanceTimersByTimeAsync(1);
    expect(consultar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(14998);
    expect(consultar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(consultar).toHaveBeenCalledTimes(2);

    assinatura.unsubscribe();
  });
  it('a conexão encerra quando o token expira e libera os timers', async () => {
    vi.useFakeTimers();
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    let encerrou = false;
    const stream = await c.servicoChat.observarMensagens(
      grupo(c).id,
      email(c, 100),
      Date.now() + 100,
    );
    stream.subscribe({
      complete: () => {
        encerrou = true;
      },
    });
    await vi.advanceTimersByTimeAsync(150);
    expect(encerrou).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('logout encerra o SSE do chat mesmo com RabbitMQ conectado, sem emitir nova revisão', async () => {
    vi.useFakeTimers();
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const eventos = new Subject<void>();
    (c.servicoChat as any).eventos = {
      observar: () => eventos,
      conectado: () => true,
    };
    let revogada = false;
    const verificar = vi.fn(async () => {
      if (revogada) throw new UnauthorizedException('Sessão encerrada');
    });
    const stream = await c.servicoChat.observarMensagens(
      grupo(c).id,
      email(c, 100),
      Date.now() + 60000,
      verificar,
    );
    const recebidos: any[] = [];
    const assinatura = stream.subscribe((evento) => recebidos.push(evento));
    await vi.advanceTimersByTimeAsync(1);
    expect(recebidos.map((e) => e.type)).toEqual(['chat.ready']);
    revogada = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(assinatura.closed).toBe(true);
    expect(recebidos.map((e) => e.type)).toEqual(['chat.ready', 'chat.access']);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('locks da conversa começam pelo programa, na mesma ordem do matching', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    c.locks.length = 0;
    await enviar(c, grupo(c).id, 100, 'Ordem');
    expect(c.locks[1]).toBe('ProgramaEntity:pessimistic_write');
  });
  it('recusa texto vazio, excesso e cursores conflitantes', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    await expect(enviar(c, chat, 1, '   ')).rejects.toThrow(/4000/);
    await expect(enviar(c, chat, 1, 'a'.repeat(4001))).rejects.toThrow(/4000/);
    await expect(
      c.servicoChat.listarMensagens(chat, email(c, 100), 1, 2),
    ).rejects.toThrow(/Cursor/);
  });
  it('envia imagens verificadas ao armazenamento privado e cria recibos', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    const imagem = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const clientId = randomUUID();
    const enviarBlob = vi.spyOn(c.armazenamento, 'enviar');

    const enviada = await c.servicoChat.enviarImagem(
      chat,
      email(c, 100),
      imagem,
      clientId,
    );
    const repetida = await c.servicoChat.enviarImagem(
      chat,
      email(c, 100),
      imagem,
      clientId,
    );

    expect(repetida.id).toBe(enviada.id);
    expect(enviarBlob).toHaveBeenCalledTimes(1);
    expect(enviarBlob).toHaveBeenCalledWith(
      'chat',
      expect.stringMatching(
        new RegExp(`^chats/${chat}/${clientId}-[0-9a-f]{64}\\.png$`),
      ),
      imagem,
      'image/png',
      { cacheControl: 'private, no-store' },
    );
    expect(c.mensagens[0].imagemChave).toMatch(
      new RegExp(`^chat/chats/${chat}/.+\\.png$`),
    );
    expect(enviada.imagemUrl).toContain(
      `https://storage.test/chat/chats/${chat}/`,
    );
    expect(enviada).not.toHaveProperty('imagemChave');
    expect(c.recibos).toHaveLength(1);
    await expect(c.repos.ChatImagemUploadEntity.find()).resolves.toHaveLength(0);
  });

  it.each(['persistência da mensagem', 'resposta do upload'])(
    'reconcilia o blob existente ao repetir após falha na %s',
    async (falha) => {
      const c = cenario();
      await c.operacoes.vincular(100, 1, autor);
      const chat = grupo(c).id;
      const imagem = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
      const clientId = randomUUID();
      const blobs = new Set<string>();
      const enviar = c.armazenamento.enviar.bind(c.armazenamento);
      const enviarBlob = vi
        .spyOn(c.armazenamento, 'enviar')
        .mockImplementation(async (...args) => {
          const chave = `${args[0]}/${args[1]}`;
          if (blobs.has(chave)) throw new ConflictException('Blob existente');
          blobs.add(chave);
          if (falha === 'resposta do upload') throw new Error('Resposta perdida');
          return enviar(...args);
        });
      const existe = vi
        .spyOn(c.armazenamento, 'existe')
        .mockImplementation(async (container, nome) =>
          blobs.has(`${container}/${nome}`),
        );
      if (falha === 'persistência da mensagem')
        vi.spyOn(c.repos.MensagemChatEntity, 'save').mockRejectedValueOnce(
          new Error('Falha ao persistir'),
        );

      await expect(
        c.servicoChat.enviarImagem(chat, email(c, 100), imagem, clientId),
      ).rejects.toThrow();
      expect(blobs.size).toBe(1);
      expect(c.mensagens).toHaveLength(0);
      await expect(c.repos.ChatImagemUploadEntity.find()).resolves.toHaveLength(
        1,
      );

      const enviada = await c.servicoChat.enviarImagem(
        chat,
        email(c, 100),
        imagem,
        clientId,
      );
      const repetida = await c.servicoChat.enviarImagem(
        chat,
        email(c, 100),
        imagem,
        clientId,
      );

      expect(repetida.id).toBe(enviada.id);
      expect(c.mensagens).toHaveLength(1);
      expect(c.recibos).toHaveLength(1);
      expect(blobs.size).toBe(1);
      expect(enviarBlob).toHaveBeenCalledTimes(2);
      expect(existe).toHaveBeenCalledWith('chat', enviarBlob.mock.calls[0]![1]);
      await expect(c.repos.ChatImagemUploadEntity.find()).resolves.toHaveLength(
        0,
      );
    },
  );

  it('não confirma a mensagem quando o upload conflita mas o blob não existe', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    vi.spyOn(c.armazenamento, 'enviar').mockRejectedValue(
      new ConflictException('Blob existente'),
    );
    const existe = vi.spyOn(c.armazenamento, 'existe').mockResolvedValue(false);

    await expect(
      c.servicoChat.enviarImagem(
        grupo(c).id,
        email(c, 100),
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(existe).toHaveBeenCalledTimes(1);
    expect(c.mensagens).toHaveLength(0);
    await expect(c.repos.ChatImagemUploadEntity.find()).resolves.toHaveLength(1);
  });

  it('renova o link de uma imagem e respeita a autorização', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    const enviada = await c.servicoChat.enviarImagem(
      chat,
      email(c, 100),
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      randomUUID(),
    );
    const existe = vi.spyOn(c.armazenamento, 'existe').mockResolvedValue(true);
    const url = await c.servicoChat.renovarImagem(
      chat,
      enviada.id,
      email(c, 100),
    );
    expect(url.imagemUrl).toBe(enviada.imagemUrl);
    expect(url.expiraEm).toBeInstanceOf(Date);
    expect(existe).toHaveBeenCalledWith(
      'chat',
      c.mensagens[0].imagemChave!.slice('chat/'.length),
    );
    await expect(
      c.servicoChat.renovarImagem(chat, enviada.id, 'fora@teste.local'),
    ).rejects.toThrow(/encontrada/);
    expect(existe).toHaveBeenCalledTimes(1);
  });

  it('mantém a conversa disponível quando a SAS de uma imagem falha', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    await c.servicoChat.enviarImagem(
      chat,
      email(c, 100),
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      randomUUID(),
    );
    vi.spyOn(c.armazenamento, 'sasLeitura').mockImplementation(() => {
      throw new Error('Storage indisponível');
    });

    const pagina = await c.servicoChat.listarMensagens(chat, email(c, 100));

    expect(pagina.mensagens).toHaveLength(1);
    expect(pagina.mensagens[0].imagemUrl).toBeNull();
    expect(pagina.mensagens[0].temImagem).toBe(true);
    expect(pagina.podeEnviar).toBe(true);
  });

  it('responde 410 quando a mensagem existe mas sua imagem foi removida', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    const enviada = await c.servicoChat.enviarImagem(
      chat,
      email(c, 100),
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      randomUUID(),
    );
    c.mensagens.find((mensagem) => mensagem.id === enviada.id)!.imagemChave =
      null;

    await expect(
      c.servicoChat.renovarImagem(chat, enviada.id, email(c, 100)),
    ).rejects.toMatchObject({ status: 410 });
    await expect(
      c.servicoChat.renovarImagem(chat, enviada.id + 1000, email(c, 100)),
    ).rejects.toMatchObject({ status: 410 });
    await expect(
      c.servicoChat.renovarImagem(chat, enviada.id, 'fora@teste.local'),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('distingue um blob ausente de uma indisponibilidade do Azure ao renovar a imagem', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    const aluno = email(c, 100);
    const enviada = await c.servicoChat.enviarImagem(
      chat,
      aluno,
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    );
    const existe = vi.spyOn(c.armazenamento, 'existe').mockResolvedValue(false);

    await expect(
      c.servicoChat.renovarImagem(chat, enviada.id, aluno),
    ).rejects.toMatchObject({ status: 410 });
    existe.mockRejectedValue(new ServiceUnavailableException());
    await expect(
      c.servicoChat.renovarImagem(chat, enviada.id, aluno),
    ).rejects.toMatchObject({ status: 503 });
  });

  it('recupera a mensagem concorrente após colisão da chave idempotente', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    const clientId = randomUUID();
    const repo = c.repos.MensagemChatEntity;
    let concorrente: any;
    const transacao = c.dados.transaction.bind(c.dados);
    vi.spyOn(c.dados, 'transaction').mockImplementation(async (acao: any) => {
      try {
        return await transacao(acao);
      } catch (erro) {
        if (concorrente && !c.mensagens.some((m) => m.id === 987))
          c.mensagens.push(concorrente);
        throw erro;
      }
    });

    vi.spyOn(repo, 'save').mockImplementation(async (registro: any) => {
      concorrente = {
        ...registro,
        id: 987,
        imagemChave:
          `chat/chats/${chat}/${clientId}-` +
          '4c4b6a3be1314ab86138bef4314dde022e600960d8689a2c8f8631802d20dab6.png',
      };
      throw {
        driverError: {
          code: '23505',
          constraint: 'uq_chat_mensagem_cliente',
        },
      };
    });

    const resposta = await c.servicoChat.enviarImagem(
      chat,
      email(c, 100),
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      clientId,
    );

    expect(resposta.id).toBe(987);
    expect(resposta.clientId).toBe(clientId);
    expect(c.mensagens).toHaveLength(1);
  });

  it('preserva o blob quando uma gravação concorrente ainda pode confirmá-lo', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    const excluir = vi.spyOn(c.armazenamento, 'excluir');
    vi.spyOn(c.repos.MensagemChatEntity, 'save').mockRejectedValue(
      new Error('Falha temporária ao persistir a mensagem'),
    );

    await expect(
      c.servicoChat.enviarImagem(
        chat,
        email(c, 100),
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        randomUUID(),
      ),
    ).rejects.toThrow(/persistir/);
    expect(excluir).not.toHaveBeenCalled();
    await expect(c.repos.ChatImagemUploadEntity.find()).resolves.toHaveLength(
      1,
    );
  });

  it('mantém a reserva após falha do storage para a limpeza reconciliar', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    vi.spyOn(c.armazenamento, 'enviar').mockRejectedValue(
      new Error('Storage indisponível'),
    );

    await expect(
      c.servicoChat.enviarImagem(
        chat,
        email(c, 100),
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        randomUUID(),
      ),
    ).rejects.toThrow('Storage indisponível');
    await expect(c.repos.ChatImagemUploadEntity.find()).resolves.toHaveLength(
      1,
    );
  });

  it('recusa reutilizar o UUID de imagem para bytes diferentes', async () => {
    const c = cenario();
    await c.operacoes.vincular(100, 1, autor);
    const chat = grupo(c).id;
    const clientId = randomUUID();
    const imagem = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    await c.servicoChat.enviarImagem(chat, email(c, 100), imagem, clientId);

    await expect(
      c.servicoChat.enviarImagem(
        chat,
        email(c, 100),
        Buffer.concat([imagem, Buffer.from([1])]),
        clientId,
      ),
    ).rejects.toThrow(/outra imagem/);
    expect(c.mensagens).toHaveLength(1);
  });

  it('recusa conteúdo que não seja PNG, JPEG ou WebP antes do upload', async () => {
    const c = cenario();
    const enviarBlob = vi.spyOn(c.armazenamento, 'enviar');

    await expect(
      c.servicoChat.enviarImagem(1, email(c, 100), Buffer.from('not an image')),
    ).rejects.toThrow(/PNG, JPEG ou WebP/);
    expect(enviarBlob).not.toHaveBeenCalled();
  });
});
