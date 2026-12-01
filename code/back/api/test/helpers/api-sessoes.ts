import {
  Controller,
  Get,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { Repository } from 'typeorm';
import { AuthController } from '../../src/auth/auth.controller.js';
import { AuthService } from '../../src/auth/auth.service.js';
import type { AuthenticatedRequest } from '../../src/auth/authenticated-request.js';
import { JwtAuthGuard } from '../../src/auth/jwt-auth.guard.js';
import { SessoesService } from '../../src/auth/sessoes.service.js';
import type { MicrosoftTokenVerifier } from '../../src/auth/microsoft-token.verifier.js';
import type { SessaoEntity } from '../../src/auth/entities/sessao.entity.js';
import { UsuariosService } from '../../src/usuarios/usuarios.service.js';
import { UsuarioEntity } from '../../src/usuarios/entities/usuario.entity.js';
import { PublicacoesController } from '../../src/publicacoes/publicacoes.controller.js';
import { PublicacoesService } from '../../src/publicacoes/publicacoes.service.js';
import {
  FeedPolicy,
  FeedLeituraGuard,
  FeedPublishGuard,
  FeedAdminGuard,
} from '../../src/publicacoes/feed-policy.js';
import { FeedMidiasService } from '../../src/publicacoes/feed-midias.service.js';
import { FeedStreamService } from '../../src/publicacoes/feed-stream.service.js';
import { criarFeedTeste } from './feed.js';
import { repositorioEmMemoria } from './repositorio-memoria.js';

const secret = 'segredo-exclusivo-teste-sessoes-revogaveis';

@Controller('sessao-teste')
@UseGuards(JwtAuthGuard)
class IdentidadeController {
  @Get() perfil(@Req() req: AuthenticatedRequest) {
    return { email: req.user.email };
  }
}

/** AuthService, guard, logout e SSE reais; sem depender de Microsoft ou Azure. */
export async function apiSessoes(repo: Repository<SessaoEntity>) {
  const jwt = new JwtService({ secret });
  const sessoes = new SessoesService(repo);
  const usuarios = new UsuariosService(repositorioEmMemoria<UsuarioEntity>());
  await usuarios.semearAlunosDemo();
  const verificar = vi.fn(async () => ({
    subject: 'ms',
    email: 'camila@pucminas.edu.br',
  }));
  const auth = new AuthService(
    jwt,
    { verificar } as unknown as MicrosoftTokenVerifier,
    usuarios,
    sessoes,
  );
  const feed = criarFeedTeste();
  const modulo = await Test.createTestingModule({
    imports: [JwtModule.register({ secret })],
    controllers: [AuthController, IdentidadeController, PublicacoesController],
    providers: [
      { provide: SessoesService, useValue: sessoes },
      { provide: AuthService, useValue: auth },
      { provide: PublicacoesService, useValue: feed.service },
      { provide: FeedPolicy, useValue: feed.policy },
      { provide: FeedMidiasService, useValue: feed.midias },
      FeedStreamService,
      FeedLeituraGuard,
      FeedPublishGuard,
      FeedAdminGuard,
    ],
  }).compile();
  const app = modulo.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }),
  );
  await app.init();
  return { app, auth, jwt, sessoes, repo, usuarios, verificar, feed };
}
