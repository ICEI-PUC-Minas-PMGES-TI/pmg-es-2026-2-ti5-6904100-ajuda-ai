import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { IsNull } from 'typeorm';
import {
  ChatEntity,
  ChatEventOutboxEntity,
  ChatImagemUploadEntity,
  MensagemChatEntity,
} from '../src/chat/entities/chat.entity.js';
import { ChatEventsService } from '../src/chat/chat-events.service.js';
import { ChatService } from '../src/chat/chat.service.js';
import {
  bancoMatchingIsolado,
  semearCenarioMatching,
} from './helpers/matching-postgres.js';
import { apiMatchingIsolada } from './helpers/matching-http.js';

const brokerUrl = process.env.CHAT_TEST_RABBITMQ_URL;

describe.skipIf(
  !process.env.MATCHING_TEST_DB_URL ||
    process.env.MATCHING_TEST_DB_ISOLATED !== 'true',
)('Chat com PostgreSQL e RabbitMQ reais', () => {
  let banco: Awaited<ReturnType<typeof bancoMatchingIsolado>>;
  const apis: Awaited<ReturnType<typeof apiMatchingIsolada>>[] = [];
  const eventos: ChatEventsService[] = [];
  let cancelarEvento = () => {};

  afterEach(async () => {
    cancelarEvento();
    cancelarEvento = () => {};
    await Promise.all(
      eventos.splice(0).map((evento) => evento.onModuleDestroy()),
    );
    await Promise.all(apis.splice(0).map((api) => api.app.close()));
    await banco?.limpar();
  }, 30_000);

  it('remove mais de dois lotes de eventos antigos sem apagar eventos recentes', async () => {
    banco = await bancoMatchingIsolado();
    const c = await semearCenarioMatching(banco.dados);
    const vinculo = (
      await c.operacoes.vincular(c.a[0].id, c.p[0].id, 'coord@teste.local')
    ).vinculo;
    const chat = await banco.dados
      .getRepository(ChatEntity)
      .findOneByOrFail({ matchingVinculoId: vinculo.id });
    const outbox = banco.dados.getRepository(ChatEventOutboxEntity);
    const recentes = await outbox.count();
    const antigo = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await outbox.insert(
      Array.from({ length: 2123 }, (_, i) => ({
        id: randomUUID(),
        chatId: chat.id,
        revisao: 1,
        criadoEm: antigo,
        publicadoEm: i % 2 === 0 ? antigo : null,
      })),
    );
    const limpeza = new ChatEventsService(
      new ConfigService({ RABBITMQ_URL: '' }),
      banco.dados,
    );
    eventos.push(limpeza);

    await limpeza.limparExpirados();

    expect(await outbox.count()).toBe(recentes);
    expect(
      (await outbox.find()).every((evento) => evento.criadoEm > antigo),
    ).toBe(true);
  }, 30_000);

  it('permite que outra instância publique enquanto o primeiro evento aguarda confirmação', async () => {
    banco = await bancoMatchingIsolado();
    const c = await semearCenarioMatching(banco.dados);
    await c.operacoes.vincular(c.a[0].id, c.p[0].id, 'coord@teste.local');
    await banco.outra.initialize();
    const outbox = banco.dados.getRepository(ChatEventOutboxEntity);
    const pendentes = () => outbox.count({ where: { publicadoEm: IsNull() } });
    const antes = await pendentes();
    expect(antes).toBeGreaterThan(1);

    let publicar!: () => void;
    let confirmar!: () => void;
    const aguardandoConfirmacao = new Promise<void>((resolve) => {
      publicar = resolve;
    });
    const confirmado = new Promise<void>((resolve) => {
      confirmar = resolve;
    });
    const publicador = (
      dados: typeof banco.dados,
      publish: () => Promise<void>,
    ) => {
      const service = new ChatEventsService(new ConfigService({}), dados);
      // Mantém a confirmação sob controle do teste, usando locks reais do PostgreSQL.
      Object.assign(service, {
        pronto: true,
        conexao: { isConnected: () => true, close: async () => {} },
        canal: { publish },
      });
      eventos.push(service);
      return service;
    };
    const primeiro = publicador(banco.dados, async () => {
      publicar();
      await confirmado;
    });
    const segundo = publicador(banco.outra, async () => {});
    const primeiraEntrega = primeiro.despachar();
    try {
      await Promise.race([
        aguardandoConfirmacao,
        primeiraEntrega.then(() => {
          throw new Error('O primeiro publicador não iniciou a entrega.');
        }),
      ]);
      await segundo.despachar();
      expect(await pendentes()).toBe(1);
    } finally {
      confirmar();
      await primeiraEntrega;
    }
    expect(await pendentes()).toBe(0);
  }, 30_000);

  it('duas reservas de upload simultâneas confirmam a mesma mensagem', async () => {
    banco = await bancoMatchingIsolado();
    const c = await semearCenarioMatching(banco.dados);
    const vinculo = (
      await c.operacoes.vincular(c.a[0].id, c.p[0].id, 'coord@teste.local')
    ).vinculo;
    const chat = await banco.dados
      .getRepository(ChatEntity)
      .findOneByOrFail({ matchingVinculoId: vinculo.id });
    const blobs = new Set<string>();
    const service = new ChatService(banco.dados, {
      enviar: async (container, blobName) => {
        if (blobs.has(blobName)) throw new ConflictException('Blob existente');
        blobs.add(blobName);
        return {
          container,
          blobName,
          chave: `${container}/${blobName}`,
          url: null,
        };
      },
      existe: async (_container, blobName) => blobs.has(blobName),
      sasLeitura: (container, blobName) => ({
        container,
        blobName,
        chave: `${container}/${blobName}`,
        url: `https://storage.test/${container}/${blobName}`,
        expiraEm: new Date(),
      }),
    });
    const imagem = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const clientId = randomUUID();
    const tabela = `"${banco.schema}"."chat_imagens_uploads"`;
    const trava = banco.dados.createQueryRunner();
    await trava.startTransaction();
    // Permite SELECT e segura as duas escritas até ambas chegarem à tabela.
    await trava.query(`LOCK TABLE ${tabela} IN SHARE MODE`);
    const enviarImagem = () =>
      service.enviarImagem(chat.id, c.a[0].usuarioId, imagem, clientId);
    const tentativas = Promise.allSettled([enviarImagem(), enviarImagem()]);
    let esperando = 0;
    try {
      for (let i = 0; i < 200 && esperando !== 2; i++) {
        const [{ total }] = (await banco.dados.query(
          `SELECT count(*)::int AS total FROM pg_locks
           WHERE relation = $1::regclass AND mode = 'RowExclusiveLock' AND NOT granted`,
          [tabela],
        )) as Array<{ total: number }>;
        esperando = total;
        if (esperando !== 2)
          await new Promise((resolve) => setTimeout(resolve, 10));
      }
    } finally {
      await trava.rollbackTransaction();
      await trava.release();
    }
    const resultados = await tentativas;
    expect(esperando).toBe(2);
    const mensagens = await banco.dados
      .getRepository(MensagemChatEntity)
      .findBy({ chatId: chat.id, clientId });
    expect(mensagens).toHaveLength(1);
    expect(resultados).toEqual(
      Array.from({ length: 2 }, () => ({
        status: 'fulfilled',
        value: expect.objectContaining({ id: mensagens[0].id, clientId }),
      })),
    );
    expect(blobs.size).toBe(1);
    expect(await banco.dados.getRepository(ChatImagemUploadEntity).count()).toBe(
      0,
    );
  }, 30_000);

  it.skipIf(!brokerUrl)(
    'mantém outbox sem publicador e distribui o evento após recuperar o broker',
    async () => {
      banco = await bancoMatchingIsolado();
      const c = await semearCenarioMatching(banco.dados);
      const vinculo = (
        await c.operacoes.vincular(c.a[0].id, c.p[0].id, 'coord@teste.local')
      ).vinculo;
      const chat = await banco.dados
        .getRepository(ChatEntity)
        .findOneByOrFail({ matchingVinculoId: vinculo.id });
      await banco.outra.initialize();
      const outbox = banco.dados.getRepository(ChatEventOutboxEntity);
      const pendentesAntes = await outbox.count({
        where: { publicadoEm: IsNull() },
      });
      const configBroker = new ConfigService({
        RABBITMQ_URL: brokerUrl,
        RABBITMQ_CHAT_EXCHANGE: `ajuda-ai.chat.test.${randomUUID()}`,
      });

      const semBroker = new ChatEventsService(
        new ConfigService({ RABBITMQ_URL: '' }),
        banco.dados,
      );
      const consumidor = new ChatEventsService(
        configBroker,
        banco.outra,
      );
      eventos.push(semBroker, consumidor);
      semBroker.onModuleInit();
      consumidor.onModuleInit();
      const api1 = await apiMatchingIsolada(banco.dados, semBroker);
      const api2 = await apiMatchingIsolada(banco.outra, consumidor);
      apis.push(api1, api2);

      let conectado = false;
      for (let i = 0; i < 100 && !conectado; i++) {
        conectado = consumidor.conectado();
        if (!conectado) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(conectado).toBe(true);

      const eventoRecebido = new Promise<{ chatId: number; revisao: number }>(
        (resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error('Evento de chat não chegou à segunda instância.')),
            10_000,
          );
          const assinatura = consumidor.observar(chat.id).subscribe((evento) => {
            // Eventos da criação do vínculo também ficam pendentes na outbox.
            if (evento.revisao <= chat.revisao) return;
            clearTimeout(timer);
            assinatura.unsubscribe();
            resolve(evento);
          });
          cancelarEvento = () => {
            clearTimeout(timer);
            assinatura.unsubscribe();
          };
        },
      );

      const token = api1.token(c.p[0].usuarioId);
      await request(api1.app.getHttpServer())
        .post(`/chats/${chat.id}/mensagens`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          texto: 'Evento após recuperar broker',
          clientId: randomUUID(),
        })
        .expect(201);
      expect(
        await banco.dados.getRepository(ChatEventOutboxEntity).count({
          where: { publicadoEm: IsNull() },
        }),
      ).toBe(pendentesAntes + 1);

      const publicador = new ChatEventsService(
        configBroker,
        banco.dados,
      );
      eventos.push(publicador);
      publicador.onModuleInit();
      for (let i = 0; i < 100 && !publicador.conectado(); i++)
        await new Promise((resolve) => setTimeout(resolve, 100));
      expect(publicador.conectado()).toBe(true);
      await publicador.despachar();

      const recebido = await eventoRecebido;
      expect(recebido.chatId).toBe(chat.id);
      expect(recebido.revisao).toBe(chat.revisao + 1);
      let pendentes = 1;
      for (let i = 0; i < 100 && pendentes; i++) {
        pendentes = await banco.dados.getRepository(ChatEventOutboxEntity).count({
          where: { publicadoEm: IsNull() },
        });
        if (pendentes) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(pendentes).toBe(0);
      cancelarEvento();
    },
    30_000,
  );
});
