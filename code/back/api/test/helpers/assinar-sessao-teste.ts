import type { INestApplication } from '@nestjs/common';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import { getRepositoryToken } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { SessaoEntity } from '../../src/auth/entities/sessao.entity.js';

/** Fixture síncrona dos e2e com AuthModule e repositório em memória. */
export function assinarSessaoTeste(
  app: INestApplication,
  payload: Record<string, unknown>,
  options?: JwtSignOptions,
) {
  const sid = randomUUID();
  const agora = Math.floor(Date.now() / 1000);
  const repo = app.get<{ _registros: SessaoEntity[] }>(
    getRepositoryToken(SessaoEntity),
  );
  repo._registros.push({
    id: sid,
    email: String(payload.email).trim().toLowerCase(),
    criadoEm: new Date(),
    expiraEm: new Date((agora + 3600) * 1000),
    revogadoEm: null,
  });
  return app
    .get(JwtService)
    .sign({ iat: agora, ...payload, sid }, { expiresIn: '1h', ...options });
}
