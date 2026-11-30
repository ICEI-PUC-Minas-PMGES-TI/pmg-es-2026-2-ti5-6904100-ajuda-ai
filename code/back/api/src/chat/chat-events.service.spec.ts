import { ConfigService } from '@nestjs/config';
import type { ConsumeMessage, ConfirmChannel } from 'amqplib';
import type { DataSource, EntityManager } from 'typeorm';
import { ChatEventOutboxEntity } from './entities/chat.entity.js';
import { ChatEventsService } from './chat-events.service.js';

const evento = {
  id: '7e6bf627-54ca-487e-8f02-dbcfbdc79c17',
  chatId: 7,
  revisao: 12,
};

function mensagem(valor: unknown): ConsumeMessage {
  return {
    content: Buffer.from(JSON.stringify(valor)),
  } as ConsumeMessage;
}

describe('ChatEventsService', () => {
  it('remove em lotes eventos pendentes ou publicados há mais de 24 horas', async () => {
    const antigos = Array.from({ length: 1000 }, (_, i) => ({ id: `${i}` }));
    const query = vi
      .fn(
        async (
          _sql: string,
          _parametros: [Date, number],
        ): Promise<[Array<{ id: string }>, number]> => [[], 0],
      )
      .mockResolvedValueOnce([antigos, 1000])
      .mockResolvedValueOnce([antigos, 1000])
      .mockResolvedValueOnce([antigos.slice(0, 123), 123]);
    const service = new ChatEventsService(new ConfigService({}), {
      options: { schema: 'feed"chat' },
      query,
    } as unknown as DataSource);

    await service.limparExpirados();

    expect(query).toHaveBeenCalledTimes(3);
    const [sql, [corte, lote]] = query.mock.calls[0]!;
    expect(sql).toContain('"feed""chat"."chat_event_outbox"');
    expect(sql).toContain('"criado_em" < $1');
    expect(sql).not.toContain('"publicado_em" < $1');
    expect(sql).toContain('LIMIT $2');
    expect(corte.getTime()).toBeLessThanOrEqual(
      Date.now() - 24 * 60 * 60 * 1000,
    );
    expect(lote).toBe(1000);
  });

  it('grava um evento estável na outbox pelo manager da transação do chat', async () => {
    const salvo: unknown[] = [];
    const repositorio = {
      create: vi.fn((valor) => valor),
      save: vi.fn(async (valor) => {
        salvo.push(valor);
        return valor;
      }),
    };
    const manager = {
      getRepository: vi.fn((entidade: unknown) => {
        expect(entidade).toBe(ChatEventOutboxEntity);
        return repositorio;
      }),
    } as unknown as EntityManager;
    const service = new ChatEventsService(
      new ConfigService({}),
      {} as DataSource,
    );

    await service.registrar(manager, evento.chatId, evento.revisao);

    expect(salvo).toEqual([
      expect.objectContaining({
        chatId: evento.chatId,
        revisao: evento.revisao,
        publicadoEm: null,
        id: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        ),
      }),
    ]);
  });

  it('deduplica eventos repetidos sem perder ACKs do broker', async () => {
    const service = new ChatEventsService(
      new ConfigService({}),
      {} as DataSource,
    );
    const recebidos: unknown[] = [];
    service.observar(evento.chatId).subscribe((valor) => recebidos.push(valor));
    const canal = {
      ack: vi.fn(),
      nack: vi.fn(),
    } as unknown as Pick<ConfirmChannel, 'ack' | 'nack'>;

    service.consumir(canal, mensagem(evento));
    service.consumir(canal, mensagem(evento));

    expect(recebidos).toEqual([evento]);
    expect(canal.ack).toHaveBeenCalledTimes(2);
    expect(canal.nack).not.toHaveBeenCalled();
    await service.onModuleDestroy();
  });

  it('descarta mensagens malformadas sem reencaminhá-las', async () => {
    const service = new ChatEventsService(
      new ConfigService({}),
      {} as DataSource,
    );
    const canal = {
      ack: vi.fn(),
      nack: vi.fn(),
    } as unknown as Pick<ConfirmChannel, 'ack' | 'nack'>;

    service.consumir(canal, mensagem({ ...evento, revisao: -1 }));

    expect(canal.ack).not.toHaveBeenCalled();
    expect(canal.nack).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.any(Buffer) }),
      false,
      false,
    );
    await service.onModuleDestroy();
  });
});
