import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { IsNull } from 'typeorm';
import {
  ChatEntity,
  ChatEventOutboxEntity,
} from '../src/chat/entities/chat.entity.js';
import { ChatEventsService } from '../src/chat/chat-events.service.js';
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
