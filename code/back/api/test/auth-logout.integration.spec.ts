import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { SessaoEntity } from '../src/auth/entities/sessao.entity.js';
import { SessoesRevogaveis1797900000000 } from '../src/migrations/1797900000000-SessoesRevogaveis.js';
import { apiSessoes } from './helpers/api-sessoes.js';

const url = process.env.AUTH_TEST_DB_URL;
describe.skipIf(!url)(
  'F01: sessões revogáveis em PostgreSQL real e duas APIs',
  () => {
    const schema = `auth_logout_${randomUUID().replaceAll('-', '')}`;
    let db: DataSource, outra: DataSource;
    let a: Awaited<ReturnType<typeof apiSessoes>>,
      b: Awaited<ReturnType<typeof apiSessoes>>;
    const fonte = () =>
      new DataSource({
        type: 'postgres',
        url,
        schema,
        entities: [SessaoEntity],
        migrations: [SessoesRevogaveis1797900000000],
        synchronize: false,
        installExtensions: false,
      });
    beforeAll(async () => {
      if (
        !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url!).hostname) &&
        process.env.AUTH_TEST_DB_ISOLATED !== 'true'
      )
        throw new Error(
          'Use banco local ou confirme AUTH_TEST_DB_ISOLATED=true.',
        );
      vi.stubEnv('AUTH_DEMO_ENABLED', 'true');
      vi.stubEnv('APP_ENV', 'desenvolvimento');
      vi.stubEnv('DB_HOST', 'localhost');
      vi.stubEnv('HOST', '127.0.0.1');
      db = fonte();
      await db.initialize();
      await db.query(`CREATE SCHEMA "${schema}"`);
      await db.runMigrations({ transaction: 'all' });
      outra = fonte();
      await outra.initialize();
      a = await apiSessoes(db.getRepository(SessaoEntity));
      b = await apiSessoes(outra.getRepository(SessaoEntity));
    }, 30000);
    afterAll(async () => {
      await a?.app.close();
      await b?.app.close();
      if (outra?.isInitialized) await outra.destroy();
      if (db?.isInitialized) {
        if (!/^auth_logout_[a-f0-9]{32}$/.test(schema))
          throw new Error('Schema inválido');
        await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await db.destroy();
      }
      vi.unstubAllEnvs();
    });
    const entrar = async () =>
      (
        await request(a.app.getHttpServer())
          .post('/auth/login-demo')
          .send({ email: 'camila@pucminas.edu.br' })
          .expect(201)
      ).body.accessToken as string;

    it('logout numa instância bloqueia a cópia na outra e persiste após reiniciar a API', async () => {
      const token = await entrar();
      await request(b.app.getHttpServer())
        .get('/sessao-teste')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await a.app.close();
      a = await apiSessoes(db.getRepository(SessaoEntity));
      await request(a.app.getHttpServer())
        .get('/sessao-teste')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await request(a.app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await request(b.app.getHttpServer())
        .get('/sessao-teste')
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      const sid = a.jwt.verify(token).sid;
      const primeira = (
        await db.getRepository(SessaoEntity).findOneByOrFail({ id: sid })
      ).revogadoEm;
      await request(b.app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(
        (await db.getRepository(SessaoEntity).findOneByOrFail({ id: sid }))
          .revogadoEm,
      ).toEqual(primeira);
      await a.app.close();
      a = await apiSessoes(db.getRepository(SessaoEntity));
      await request(a.app.getHttpServer())
        .get('/sessao-teste')
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
    });

    it('revogação não afeta outro login e não é esquecida por outra conexão', async () => {
      const token = await entrar(),
        outro = await entrar();
      await request(a.app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await request(b.app.getHttpServer())
        .get('/sessao-teste')
        .set('Authorization', `Bearer ${outro}`)
        .expect(200);
      const registro = await outra
        .getRepository(SessaoEntity)
        .findOneByOrFail({ id: a.jwt.verify(token).sid });
      expect(registro.revogadoEm).toBeInstanceOf(Date);
      expect(Object.keys(registro).sort()).toEqual(
        ['criadoEm', 'email', 'expiraEm', 'id', 'revogadoEm'].sort(),
      );
    });

    it('SSE aberto em outra instância encerra em até dois segundos, mesmo sem eventos', async () => {
      const token = await entrar();
      await b.app.listen(0, '127.0.0.1');
      const controle = new AbortController();
      const prazo = setTimeout(() => controle.abort(), 5000);
      try {
        const resposta = await fetch(
          `${await b.app.getUrl()}/publicacoes/events`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: controle.signal,
          },
        );
        const reader = resposta.body!.getReader(),
          decoder = new TextDecoder();
        let texto = '';
        while (!texto.includes('feed.ready')) {
          const parte = await reader.read();
          if (parte.done) throw new Error('Sem ready');
          texto += decoder.decode(parte.value);
        }
        await request(a.app.getHttpServer())
          .post('/auth/logout')
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        let encerramento = '';
        for (;;) {
          const parte = await reader.read();
          if (parte.done) break;
          encerramento += decoder.decode(parte.value);
        }
        expect(encerramento).toContain('feed.access');
      } finally {
        clearTimeout(prazo);
        controle.abort();
      }
    }, 10000);

    it('prazo do banco impede uso mesmo com JWT ainda não expirado', async () => {
      const token = await entrar();
      await db.getRepository(SessaoEntity).update(
        { id: a.jwt.verify(token).sid },
        {
          criadoEm: new Date(Date.now() - 7200_000),
          expiraEm: new Date(Date.now() - 3600_000),
        },
      );
      await request(b.app.getHttpServer())
        .get('/sessao-teste')
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
    });

    it('migration sobe, desce e sobe em schema isolado sem guardar JWTs', async () => {
      await db.undoLastMigration({ transaction: 'all' });
      expect(
        (
          await db.query('SELECT to_regclass($1) as tabela', [
            `${schema}.auth_sessoes`,
          ])
        )[0].tabela,
      ).toBeNull();
      await db.runMigrations({ transaction: 'all' });
      const token = await entrar();
      await request(a.app.getHttpServer())
        .get('/sessao-teste')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    });
  },
);
