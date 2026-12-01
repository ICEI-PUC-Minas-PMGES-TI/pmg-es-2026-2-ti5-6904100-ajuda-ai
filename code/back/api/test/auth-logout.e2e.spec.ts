import request from 'supertest';
import { UnauthorizedException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { SessaoEntity } from '../src/auth/entities/sessao.entity.js';
import { FeedStreamService } from '../src/publicacoes/feed-stream.service.js';
import { novoEventoFeed } from '../src/publicacoes/feed-evento.js';
import type { UsuarioEntity } from '../src/usuarios/entities/usuario.entity.js';
import { apiSessoes } from './helpers/api-sessoes.js';
import { repositorioEmMemoria } from './helpers/repositorio-memoria.js';

describe('F01: logout, tokens derivados e SSE', () => {
  let api: Awaited<ReturnType<typeof apiSessoes>>;
  beforeEach(async () => {
    vi.stubEnv('AUTH_DEMO_ENABLED', 'true');
    vi.stubEnv('APP_ENV', 'desenvolvimento');
    vi.stubEnv('DB_HOST', 'localhost');
    vi.stubEnv('HOST', '127.0.0.1');
    api = await apiSessoes(repositorioEmMemoria<SessaoEntity>([]));
  });
  afterEach(async () => {
    await api?.app.close();
    vi.unstubAllEnvs();
  });
  const http = () => request(api.app.getHttpServer());
  const entrar = async () =>
    (
      await http()
        .post('/auth/login-demo')
        .send({ email: 'camila@pucminas.edu.br' })
        .expect(201)
    ).body.accessToken as string;

  it('token copiado é recusado depois do logout; repetir logout é seguro', async () => {
    const token = await entrar();
    await http()
      .get('/sessao-teste')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await http()
      .post('/auth/logout')
      .set('Authorization', `Bearer ${token}`)
      .expect(200, { encerrada: true });
    await http()
      .get('/sessao-teste')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    await expect(
      api.auth.identidadeDoCadastro(`Bearer ${token}`),
    ).rejects.toThrow(UnauthorizedException);
    await http()
      .post('/auth/logout')
      .set('Authorization', `Bearer ${token}`)
      .expect(200, { encerrada: true });
    await http()
      .get('/publicacoes/events')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
  });

  it('não encerra outra sessão da mesma conta; novo demo continua funcionando', async () => {
    const a = await entrar(),
      b = await entrar();
    expect(a).not.toBe(b);
    await http()
      .post('/auth/logout')
      .set('Authorization', `Bearer ${a}`)
      .send({ sid: api.jwt.verify(b).sid })
      .expect(200);
    await http()
      .get('/sessao-teste')
      .set('Authorization', `Bearer ${b}`)
      .expect(200);
    const c = await entrar();
    await http()
      .get('/sessao-teste')
      .set('Authorization', `Bearer ${c}`)
      .expect(200);
  });

  it('operador com sessão revogada não usa o login demo como caminho alternativo', async () => {
    const token = await entrar();
    vi.stubEnv('APP_ENV', 'homologacao');
    vi.stubEnv('DEMO_OPERADORES', 'camila@pucminas.edu.br');
    await http()
      .post('/auth/login-demo')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'renata@pucminas.edu.br' })
      .expect(201);
    await http()
      .post('/auth/logout')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await http()
      .post('/auth/login-demo')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'renata@pucminas.edu.br' })
      .expect(401);
  });

  it('token devolvido pelo cadastro mantém a família e não sobrevive ao logout', async () => {
    const token = await entrar();
    const identidade = await api.auth.identidadeDoCadastro(`Bearer ${token}`);
    const usuario = await api.usuarios.buscarPorEmail(identidade.email);
    const derivado = await api.auth.emitirSessao(
      usuario!,
      identidade.expiraEm,
      identidade.sessaoId,
    );
    expect(api.jwt.verify(derivado.accessToken).sid).toBe(
      api.jwt.verify(token).sid,
    );
    await http()
      .post('/auth/logout')
      .set('Authorization', `Bearer ${derivado.accessToken}`)
      .expect(200);
    await http()
      .get('/sessao-teste')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    await http()
      .get('/sessao-teste')
      .set('Authorization', `Bearer ${derivado.accessToken}`)
      .expect(401);
    await expect(
      api.auth.emitirSessao(usuario!, identidade.expiraEm, identidade.sessaoId),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('onboarding e acesso compartilham revogação e não reabrem sessão pelo cadastro', async () => {
    api.verificar.mockResolvedValueOnce({
      subject: 'novo-ms',
      email: 'novo@pucminas.edu.br',
    });
    const login = await api.auth.autenticarComMicrosoft('id-token');
    if (login.situacao !== 'onboarding') throw new Error('Esperado onboarding');
    const identidade = await api.auth.identidadeDoCadastro(
      `Bearer ${login.onboardingToken}`,
    );
    const usuario = {
      id: 999,
      email: identidade.email,
      nome: 'Novo',
      tipoParticipacao: 'nenhuma',
    } as UsuarioEntity;
    const acesso = await api.auth.emitirSessao(
      usuario,
      identidade.expiraEm,
      identidade.sessaoId,
    );
    await http()
      .post('/auth/logout')
      .set('Authorization', `Bearer ${acesso.accessToken}`)
      .expect(200);
    await expect(
      api.auth.identidadeDoCadastro(`Bearer ${login.onboardingToken}`),
    ).rejects.toThrow(UnauthorizedException);
    await expect(
      api.auth.emitirSessao(usuario, undefined, identidade.sessaoId),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('JWT sem sessão, sessão desconhecida e assinatura forjada não dão acesso', async () => {
    for (const sid of [undefined, randomUUID()]) {
      const token = api.jwt.sign(
        { sub: '1', email: 'camila@pucminas.edu.br', escopo: 'acesso', sid },
        { expiresIn: '1h' },
      );
      await http()
        .get('/sessao-teste')
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
    }
    const token = await entrar();
    await http()
      .post('/auth/logout')
      .set('Authorization', `Bearer x${token}`)
      .expect(401);
    await http()
      .get('/sessao-teste')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  });

  it('falha de banco não autoriza acesso nem confirma logout', async () => {
    const token = await entrar();
    const consultar = vi
      .spyOn(api.repo, 'findOne')
      .mockRejectedValue(new Error('banco indisponível'));
    await http()
      .get('/sessao-teste')
      .set('Authorization', `Bearer ${token}`)
      .expect(503);
    await http()
      .post('/auth/logout')
      .set('Authorization', `Bearer ${token}`)
      .expect(503);
    consultar.mockRestore();
    const atualizar = vi
      .spyOn(api.repo, 'update')
      .mockRejectedValue(new Error('banco indisponível'));
    await http()
      .post('/auth/logout')
      .set('Authorization', `Bearer ${token}`)
      .expect(503);
    atualizar.mockRestore();
    await http()
      .get('/sessao-teste')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  });

  it('SSE do feed já aberto encerra sem entregar eventos após logout', async () => {
    const token = await entrar();
    await api.app.listen(0, '127.0.0.1');
    const controller = new AbortController();
    const limite = setTimeout(() => controller.abort(), 4000);
    try {
      const resposta = await fetch(
        `${await api.app.getUrl()}/publicacoes/events`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        },
      );
      const reader = resposta.body!.getReader();
      const decoder = new TextDecoder();
      let texto = '';
      while (!texto.includes('feed.ready')) {
        const parte = await reader.read();
        if (parte.done) throw new Error('Stream encerrou antes de ready');
        texto += decoder.decode(parte.value);
      }
      await http()
        .post('/auth/logout')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      api.app
        .get(FeedStreamService)
        .receber(novoEventoFeed('feed.post.updated', 999));
      let posterior = '';
      for (;;) {
        const parte = await reader.read();
        if (parte.done) break;
        posterior += decoder.decode(parte.value);
      }
      expect(posterior).toContain('feed.access');
      expect(posterior).not.toContain('feed.post.updated');
    } finally {
      clearTimeout(limite);
      controller.abort();
    }
  });
});
