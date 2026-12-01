import { BlobSASPermissions, BlobServiceClient } from '@azure/storage-blob';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { credencialCompartilhada } from './azure-storage.config.js';
import { AzureBlobStorageService } from './azure-blob-storage.service.js';
import { dividirChave, montarNomeBlob } from './blob-chave.js';
import { CONTAINERS } from './containers.js';

const CHAVE_FALSA = Buffer.from(
  'chave-falsa-somente-para-teste-unitario',
).toString('base64');
const CONNECTION_FAKE = `DefaultEndpointsProtocol=https;AccountName=contateste;AccountKey=${CHAVE_FALSA};EndpointSuffix=core.windows.net`;

function criarServico(): AzureBlobStorageService {
  return new AzureBlobStorageService(
    BlobServiceClient.fromConnectionString(CONNECTION_FAKE),
    credencialCompartilhada(CONNECTION_FAKE),
    { leituraMinutos: 15, uploadMinutos: 10 },
  );
}

function permissoesDaUrl(url: string): BlobSASPermissions {
  return BlobSASPermissions.parse(new URL(url).searchParams.get('sp') ?? '');
}

describe('nomes de blob', () => {
  it('gera uuid e ignora qualquer nome original', () => {
    const nome = montarNomeBlob(['usuario-id'], 'WEBP');
    expect(nome).toMatch(/^usuario-id\/[0-9a-f-]{36}\.webp$/);
  });

  it('rejeita path traversal e container fora da lista', () => {
    expect(() => montarNomeBlob(['../etc'], 'webp')).toThrow(
      BadRequestException,
    );
    expect(() => montarNomeBlob(['a/b'], 'webp')).toThrow(BadRequestException);
    expect(() => dividirChave('outro-container/arquivo.webp')).toThrow(
      BadRequestException,
    );
    expect(dividirChave('profiles/usuario-id/arquivo.webp')).toEqual({
      container: CONTAINERS.profiles,
      blobName: 'usuario-id/arquivo.webp',
    });
  });
});

describe('AzureBlobStorageService', () => {
  const service = criarServico();

  it('rejeita container que não está na lista', () => {
    expect(() =>
      service.urlPublica(
        'segredos' as typeof CONTAINERS.mapAssets,
        'arquivo.glb',
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      service.sasLeitura(
        'segredos' as typeof CONTAINERS.profiles,
        'arquivo.webp',
      ),
    ).toThrow(/não permitido/);
  });

  it('monta URL pública só para container público, sem SAS', () => {
    expect(service.urlPublica(CONTAINERS.mapAssets, 'campus/mapa.glb')).toBe(
      'https://contateste.blob.core.windows.net/map-assets/campus/mapa.glb',
    );
    expect(
      service.urlPublica(CONTAINERS.restaurantMenus, 'cardapio/foto.webp'),
    ).toBe(
      'https://contateste.blob.core.windows.net/restaurant-menus/cardapio/foto.webp',
    );
    expect(() =>
      service.urlPublica(CONTAINERS.profiles, 'usuario/foto.webp'),
    ).toThrow(/privado/);
    expect(() => service.urlPublica(CONTAINERS.feed, 'post/foto.webp')).toThrow(
      /privado/,
    );
    expect(() =>
      service.urlPublica(CONTAINERS.chat, 'conversa/foto.webp'),
    ).toThrow(/privado/);
  });

  it('SAS de leitura é só leitura, só privada e não leva a account key', () => {
    const sas = service.sasLeitura(
      CONTAINERS.profiles,
      'usuario-id/arquivo.webp',
    );
    const permissoes = permissoesDaUrl(sas.url);
    const params = new URL(sas.url).searchParams;

    expect(params.get('sp')).toBe('r');
    expect(permissoes.read).toBe(true);
    expect(permissoes.create).toBe(false);
    expect(permissoes.write).toBe(false);
    expect(permissoes.add).toBe(false);
    expect(permissoes.delete).toBe(false);
    expect(permissoes.permanentDelete).toBe(false);
    expect(params.get('sr')).toBe('b');
    expect(params.get('spr')).toBe('https');
    expect(sas.url).not.toContain(CHAVE_FALSA);
    expect(sas.url).not.toContain('AccountKey');
    expect(sas.chave).toBe('profiles/usuario-id/arquivo.webp');
    expect(sas.expiraEm.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(sas.expiraEm.getTime()).toBeLessThan(Date.now() + 16 * 60_000);

    expect(() =>
      service.sasLeitura(CONTAINERS.mapAssets, 'campus/mapa.glb'),
    ).toThrow(/público/);
    expect(() =>
      service.sasLeitura(CONTAINERS.profiles, '../outro.webp'),
    ).toThrow(BadRequestException);
    expect(() =>
      service.sasLeitura(CONTAINERS.feed, 'post/a.webp', 61),
    ).toThrow(/1 e 60/);
  });

  it('SAS de upload concede só escrita no blob nomeado', () => {
    const sas = service.sasUpload(CONTAINERS.chat, 'conversa/arquivo.webp', {
      contentType: 'image/webp',
      minutos: 5,
    });
    const permissoes = permissoesDaUrl(sas.url);
    const params = new URL(sas.url).searchParams;

    expect(params.get('sp')).toBe('w');
    expect(permissoes.create).toBe(false);
    expect(permissoes.write).toBe(true);
    expect(permissoes.read).toBe(false);
    expect(permissoes.add).toBe(false);
    expect(permissoes.delete).toBe(false);
    expect(permissoes.permanentDelete).toBe(false);
    expect(params.get('sr')).toBe('b');
    expect(params.get('rsct')).toBe('image/webp');
    expect(sas.url).toContain(
      'https://contateste.blob.core.windows.net/chat/conversa/arquivo.webp?',
    );
    expect(sas.url).not.toContain(CHAVE_FALSA);
    expect(sas.expiraEm.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
    expect(sas.expiraEm.getTime()).toBeLessThan(Date.now() + 6 * 60_000);
    expect(() =>
      service.sasUpload(CONTAINERS.feed, 'post/a.webp', { minutos: 16 }),
    ).toThrow(/1 e 15/);
  });
});

describe('Azure Blob Storage sem connection string', () => {
  const service = new AzureBlobStorageService(null, null, {
    leituraMinutos: 15,
    uploadMinutos: 10,
  });

  it('recusa URL e SAS sem consultar o Azure', () => {
    expect(() =>
      service.urlPublica(CONTAINERS.mapAssets, 'campus/mapa.glb'),
    ).toThrow(ServiceUnavailableException);
    expect(() =>
      service.sasLeitura(CONTAINERS.profiles, 'usuario/foto.webp'),
    ).toThrow(/não está configurado/);
  });
});

describe('operações no container', () => {
  function servicoMockado(containerExiste = true) {
    const base = BlobServiceClient.fromConnectionString(CONNECTION_FAKE);
    const uploadData = vi.fn().mockResolvedValue({});
    const deleteIfExists = vi.fn().mockResolvedValue({ succeeded: true });
    const exists = vi.fn().mockResolvedValue(true);
    const containerExists = vi.fn().mockResolvedValue(containerExiste);
    const listBlobsFlat = vi.fn().mockReturnValue([]);
    vi.spyOn(base, 'getContainerClient').mockImplementation((nome: string) => {
      const real =
        BlobServiceClient.fromConnectionString(
          CONNECTION_FAKE,
        ).getContainerClient(nome);
      return {
        exists: containerExists,
        listBlobsFlat,
        getBlockBlobClient: (blobName: string) => {
          const blob = real.getBlockBlobClient(blobName);
          return { url: blob.url, uploadData, deleteIfExists, exists };
        },
      } as never;
    });
    return {
      service: new AzureBlobStorageService(
        base,
        credencialCompartilhada(CONNECTION_FAKE),
        { leituraMinutos: 15, uploadMinutos: 10 },
      ),
      uploadData,
      deleteIfExists,
      exists,
      containerExists,
      listBlobsFlat,
    };
  }

  it('substitui foto privada sem excluir previamente e sem condição de criação exclusiva', async () => {
    const { service, uploadData, deleteIfExists } = servicoMockado();
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
    await service.substituirFotoPerfil('usuarios/42/avatar.img', png);
    await service.substituirFotoPerfil('usuarios/42/avatar.img', png);
    expect(uploadData).toHaveBeenCalledTimes(2);
    expect(uploadData).toHaveBeenCalledWith(png, {
      blobHTTPHeaders: {
        blobContentType: 'image/png',
        blobCacheControl: 'private, no-cache',
      },
    });
    expect(deleteIfExists).not.toHaveBeenCalled();
    uploadData.mockRejectedValueOnce(new Error('Indisponível'));
    await expect(
      service.substituirFotoPerfil('usuarios/42/avatar.img', png),
    ).rejects.toThrow();
    expect(deleteIfExists).not.toHaveBeenCalled();
    const sas = service.sasLeitura('profiles', 'usuarios/42/avatar.img');
    expect(permissoesDaUrl(sas.url).toString()).toBe('r');
    expect(sas.expiraEm.getTime()).toBeGreaterThan(Date.now());
  });

  it('remove foto de perfil sem falhar quando ela já não existe', async () => {
    const { service, deleteIfExists } = servicoMockado();
    deleteIfExists.mockResolvedValue({ succeeded: false });
    await expect(
      service.removerFotoPerfil('usuarios/42/avatar.img'),
    ).resolves.toBeUndefined();
    expect(deleteIfExists).toHaveBeenCalledTimes(1);
    await expect(
      service.removerFotoPerfil('outro/avatar.img'),
    ).rejects.toThrow(/Chave/);
  });

  it('recusa foto sem assinatura de imagem, chave arbitrária e tamanho excessivo', async () => {
    const { service, uploadData } = servicoMockado();
    await expect(
      service.substituirFotoPerfil(
        'usuarios/1/avatar.img',
        Buffer.from('<svg/>'),
      ),
    ).rejects.toThrow(/Formato/);
    await expect(
      service.substituirFotoPerfil('outra/chave.png', Buffer.from('x')),
    ).rejects.toThrow(/Chave/);
    await expect(
      service.substituirFotoPerfil(
        'usuarios/1/avatar.img',
        Buffer.alloc(5 * 1024 * 1024 + 1),
      ),
    ).rejects.toThrow(/5 MB/);
    expect(uploadData).not.toHaveBeenCalled();
  });

  it('emite URL de leitura apenas para foto de perfil existente', async () => {
    const { service, exists } = servicoMockado();
    await expect(service.urlFotoPerfil(42)).resolves.toContain(
      '/usuarios/42/avatar.img?',
    );
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
    await service.substituirFotoPerfil('usuarios/42/avatar.img', png);
    await service.urlFotoPerfil(42);
    expect(exists).toHaveBeenCalledTimes(2);
    await service.removerFotoPerfil('usuarios/42/avatar.img');
    exists.mockResolvedValueOnce(false);
    await expect(service.urlFotoPerfil(42)).resolves.toBeNull();
    await expect(service.urlFotoPerfil(0)).rejects.toThrow(/Identificador/);
  });

  function existsQueSoTerminaAoAbortar(
    exists: ReturnType<typeof vi.fn>,
  ): void {
    exists.mockImplementation(
      ({ abortSignal }: { abortSignal: AbortSignal }) =>
        new Promise((_, rejeitar) =>
          abortSignal.addEventListener('abort', () =>
            rejeitar(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          ),
        ),
    );
  }

  it('abandona a consulta da foto que passa do prazo e libera a vaga', async () => {
    const { service, exists } = servicoMockado();
    existsQueSoTerminaAoAbortar(exists);
    vi.useFakeTimers();
    try {
      const consulta = service.urlFotoPerfil(42);
      const verificacao = expect(consulta).rejects.toThrow(/tempo limite/);
      await vi.advanceTimersByTimeAsync(3_000);
      await verificacao;
      expect(exists).toHaveBeenCalledWith(
        expect.objectContaining({ abortSignal: expect.anything() }),
      );
      expect(Reflect.get(service, 'consultasFotoAtivas')).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('recusa novas consultas de foto quando a fila está cheia', async () => {
    const { service, exists } = servicoMockado();
    existsQueSoTerminaAoAbortar(exists);
    vi.useFakeTimers();
    try {
      const consultas = Array.from({ length: 8 + 200 }, (_, i) =>
        service.urlFotoPerfil(i + 1).catch(() => null),
      );
      await vi.advanceTimersByTimeAsync(0);
      await expect(service.urlFotoPerfil(9_999)).rejects.toThrow(
        /Muitas consultas/,
      );
      await vi.advanceTimersByTimeAsync(3_000 * 30);
      await Promise.all(consultas);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reutiliza URLs por pouco tempo e renova após a expiração do cache', async () => {
    const { service, exists } = servicoMockado();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-27T12:00:00Z'));
    try {
      const primeira = await service.urlFotoPerfil(42);
      await expect(service.urlFotoPerfil(42)).resolves.toBe(primeira);
      expect(exists).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(61_000);
      await service.urlFotoPerfil(42);
      expect(exists).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('limpa entradas expiradas de outros usuários e mantém as ainda válidas', async () => {
    const { service, exists } = servicoMockado();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-27T12:00:00Z'));
    try {
      await service.urlFotoPerfil(42);
      vi.advanceTimersByTime(30_000);
      await service.urlFotoPerfil(43);
      vi.advanceTimersByTime(30_000);
      await service.urlFotoPerfil(44);

      const cache = Reflect.get(service, 'cacheFotosPerfil') as Map<
        number,
        { url: string | null; expiraEm: number }
      >;
      expect([...cache.keys()]).toEqual([43, 44]);
      await service.urlFotoPerfil(43);
      expect(exists).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('mantém o cache limitado e só retém tokens enquanto há consultas pendentes', async () => {
    const { service } = servicoMockado();

    for (let usuarioId = 1; usuarioId <= 501; usuarioId++) {
      await service.urlFotoPerfil(usuarioId);
    }

    const cache = Reflect.get(service, 'cacheFotosPerfil') as Map<
      number,
      { url: string | null; expiraEm: number }
    >;
    const pendentes = Reflect.get(service, 'fotosPerfilPendentes') as Map<
      number,
      unknown
    >;
    expect(cache.size).toBeLessThanOrEqual(500);
    expect(cache.has(1)).toBe(false);
    expect(pendentes.size).toBe(0);
    expect(Reflect.get(service, 'revisoesFotoPerfil')).toBeUndefined();
  });

  it('deduplica consultas simultâneas e não recacheia resposta invalidada por upload', async () => {
    const { service, exists } = servicoMockado();
    let resolverExistencia!: (existe: boolean) => void;
    exists.mockReturnValueOnce(
      new Promise<boolean>((resolver) => {
        resolverExistencia = resolver;
      }),
    );

    const primeira = service.urlFotoPerfil(42);
    const simultanea = service.urlFotoPerfil(42);
    await vi.waitFor(() => expect(exists).toHaveBeenCalledTimes(1));
    resolverExistencia(true);
    await expect(Promise.all([primeira, simultanea])).resolves.toEqual([
      expect.stringContaining('/usuarios/42/avatar.img?'),
      expect.stringContaining('/usuarios/42/avatar.img?'),
    ]);

    const outroServico = servicoMockado();
    let liberarConsulta!: (existe: boolean) => void;
    outroServico.exists.mockReturnValueOnce(
      new Promise<boolean>((resolver) => {
        liberarConsulta = resolver;
      }),
    );
    const consultaAntiga = outroServico.service.urlFotoPerfil(42);
    await vi.waitFor(() =>
      expect(outroServico.exists).toHaveBeenCalledTimes(1),
    );
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
    await outroServico.service.substituirFotoPerfil(
      'usuarios/42/avatar.img',
      png,
    );
    liberarConsulta(true);
    await consultaAntiga;
    await outroServico.service.urlFotoPerfil(42);
    expect(outroServico.exists).toHaveBeenCalledTimes(2);
  });

  it('limita a oito consultas simultâneas de fotos distintas', async () => {
    const { service, exists } = servicoMockado();
    let ativas = 0;
    let maximas = 0;
    exists.mockImplementation(async () => {
      ativas++;
      maximas = Math.max(maximas, ativas);
      await new Promise((resolver) => setTimeout(resolver, 5));
      ativas--;
      return true;
    });

    await Promise.all(
      Array.from({ length: 16 }, (_, indice) =>
        service.urlFotoPerfil(indice + 1),
      ),
    );

    expect(maximas).toBe(8);
  });

  it('não cria container ausente e não envia o blob', async () => {
    const { service, uploadData } = servicoMockado(false);
    await expect(
      service.enviar(
        CONTAINERS.feed,
        'post/foto.webp',
        Buffer.from('img'),
        'image/webp',
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(uploadData).not.toHaveBeenCalled();
  });

  it('lista apenas imagens antigas no prefixo do chat', async () => {
    const { service, listBlobsFlat } = servicoMockado();
    const limite = new Date('2026-01-02T00:00:00.000Z');
    listBlobsFlat.mockReturnValue([
      {
        name: 'chats/antiga.webp',
        properties: { lastModified: new Date('2026-01-01T00:00:00.000Z') },
      },
      {
        name: 'chats/recente.webp',
        properties: { lastModified: new Date('2026-01-03T00:00:00.000Z') },
      },
      {
        name: 'outra/antiga.webp',
        properties: { lastModified: new Date('2026-01-01T00:00:00.000Z') },
      },
    ]);

    const nomes: string[] = [];
    for await (const nome of service.listarImagensChatAnteriores(limite))
      nomes.push(nome);

    expect(listBlobsFlat).toHaveBeenCalledWith({ prefix: 'chats/' });
    expect(nomes).toEqual(['chats/antiga.webp']);
  });

  it('envia sem sobrescrever e só devolve URL permanente se o container for público', async () => {
    const { service, uploadData } = servicoMockado();
    const publico = await service.enviar(
      CONTAINERS.mapAssets,
      'campus/mapa.glb',
      Buffer.from('glb'),
      'model/gltf-binary',
    );
    expect(publico.url).toBe(
      'https://contateste.blob.core.windows.net/map-assets/campus/mapa.glb',
    );
    expect(uploadData).toHaveBeenCalledWith(
      expect.any(Buffer),
      expect.objectContaining({
        conditions: { ifNoneMatch: '*' },
        blobHTTPHeaders: { blobContentType: 'model/gltf-binary' },
      }),
    );

    const privado = await service.enviar(
      CONTAINERS.profiles,
      'usuario/foto.webp',
      Buffer.from('img'),
      'image/webp',
    );
    expect(privado.url).toBeNull();
    expect(privado.chave).toBe('profiles/usuario/foto.webp');
  });

  it('trata conflito, ausência e existência sem chamar o Azure de verdade', async () => {
    const { service, uploadData, deleteIfExists, exists } = servicoMockado();
    uploadData.mockRejectedValueOnce({ statusCode: 412 });
    await expect(
      service.enviar(
        CONTAINERS.chat,
        'conversa/arquivo.webp',
        Buffer.from('x'),
        'image/webp',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    deleteIfExists.mockResolvedValueOnce({ succeeded: false });
    await expect(
      service.excluir(CONTAINERS.chat, 'conversa/arquivo.webp'),
    ).rejects.toBeInstanceOf(NotFoundException);

    exists.mockResolvedValueOnce(false);
    await expect(
      service.existe(CONTAINERS.feed, 'post/foto.webp'),
    ).resolves.toBe(false);
  });
});
