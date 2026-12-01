import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { SessoesService } from './sessoes.service.js';
import type {
  AccessTokenPayload,
  AuthenticatedRequest,
} from './authenticated-request.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly sessoes: SessoesService,
  ) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const requisicao = contexto
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    const [tipo, token] = requisicao.headers.authorization?.split(' ') ?? [];

    if (tipo !== 'Bearer' || !token) {
      throw new UnauthorizedException('Token de acesso não informado.');
    }

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<AccessTokenPayload>(token);
      if (payload.escopo === 'onboarding') {
        throw new UnauthorizedException(
          'Token de onboarding não autoriza o acesso ao sistema.',
        );
      }
      if (payload.escopo !== 'acesso' || !Number.isFinite(payload.exp)) {
        throw new UnauthorizedException('Token de acesso inválido ou expirado.');
      }
    } catch (erro) {
      if (erro instanceof UnauthorizedException) throw erro;
      throw new UnauthorizedException('Token de acesso inválido ou expirado.');
    }
    // Falha de banco não é tratada como sessão válida nem como logout bem-sucedido.
    await this.sessoes.validar(payload);
    requisicao.user = payload;
    requisicao.revalidarSessao = () => this.sessoes.validar(payload);
    return true;
  }
}
