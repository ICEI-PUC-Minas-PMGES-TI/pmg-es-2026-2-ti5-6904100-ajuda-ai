import { vi } from 'vitest';
import {
  CHAT_IMAGEM_RETENCAO_MS,
  ChatImagemLimpezaService,
} from './chat-imagem-limpeza.service.js';
import {
  ChatImagemUploadEntity,
  MensagemChatEntity,
} from './entities/chat.entity.js';
import { cenarioMatching } from '../../test/helpers/matching-cenario.js';
import type { AzureBlobStorageService } from '../storage/azure-blob-storage.service.js';

function criarLimpeza(blobs: string[] = []) {
  const c = cenarioMatching();
  const storage = {
    disponivel: () => true,
    listarImagensChatAnteriores: async function* () {
      yield* blobs;
    },
    excluir: vi.fn().mockResolvedValue(undefined),
    existe: vi.fn().mockResolvedValue(false),
  } as unknown as AzureBlobStorageService;
  return {
    c,
    storage,
    limpeza: new ChatImagemLimpezaService(c.dados, storage),
  };
}

describe('limpeza de imagens órfãs do chat', () => {
  it('preserva imagens que ainda estão referenciadas por mensagens', async () => {
    const nome = 'chats/7/referenciada.webp';
    const { c, storage, limpeza } = criarLimpeza([nome]);
    c.mensagens.push({
      id: 1,
      chatId: 7,
      imagemChave: `chat/${nome}`,
    } as MensagemChatEntity);

    await limpeza.limparOrfas();

    expect(storage.excluir).not.toHaveBeenCalled();
  });

  it('preserva reservas recentes enquanto o envio da imagem está ativo', async () => {
    const nome = 'chats/7/em-envio.webp';
    const { c, storage, limpeza } = criarLimpeza([nome]);
    await c.repos.ChatImagemUploadEntity.save({
      imagemChave: `chat/${nome}`,
    } as ChatImagemUploadEntity);

    await limpeza.limparOrfas();

    expect(storage.excluir).not.toHaveBeenCalled();
    await expect(
      c.repos.ChatImagemUploadEntity.find({
        where: { imagemChave: `chat/${nome}` },
      }),
    ).resolves.toHaveLength(1);
  });

  it('ocupa a chave durante a remoção quando não há reserva e não deixa sobras', async () => {
    const nome = 'chats/7/sem-reserva.webp';
    const { c, storage, limpeza } = criarLimpeza([nome]);
    const ocupadas: number[] = [];
    vi.mocked(storage.excluir).mockImplementation(async () => {
      ocupadas.push(
        (
          await c.repos.ChatImagemUploadEntity.find({
            where: { imagemChave: `chat/${nome}` },
          })
        ).length,
      );
    });

    await limpeza.limparOrfas();

    expect(storage.excluir).toHaveBeenCalledWith('chat', nome);
    expect(ocupadas).toEqual([1]);
    await expect(
      c.repos.ChatImagemUploadEntity.find({
        where: { imagemChave: `chat/${nome}` },
      }),
    ).resolves.toHaveLength(0);
  });

  it('remove blobs antigos sem mensagem nem reserva ativa', async () => {
    const nome = 'chats/7/orfa.webp';
    const { c, storage, limpeza } = criarLimpeza([nome]);
    const reserva = await c.repos.ChatImagemUploadEntity.save({
      imagemChave: `chat/${nome}`,
    } as ChatImagemUploadEntity);
    reserva.atualizadoEm = new Date(Date.now() - CHAT_IMAGEM_RETENCAO_MS - 1);

    await limpeza.limparOrfas();

    expect(storage.excluir).toHaveBeenCalledWith('chat', nome);
    await expect(
      c.repos.ChatImagemUploadEntity.find({
        where: { imagemChave: `chat/${nome}` },
      }),
    ).resolves.toHaveLength(0);
  });
});
