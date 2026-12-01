import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { AuthenticatedRequest } from './authenticated-request.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

/**
 * Compatibilidade das rotas antigas: Authorization presente passa pela mesma
 * validação de assinatura e sessão do JwtAuthGuard. Ausência de header não
 * estabelece identidade: o cadastro ainda exige identidadeDoCadastro no serviço.
 * `x-user-id` não autentica uma conta nem substitui uma sessão revogada.
 */
@Injectable()
export class JwtOpcionalGuard implements CanActivate {
  constructor(private readonly jwtAuthGuard: JwtAuthGuard) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const requisicao = contexto
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    if (!requisicao.headers.authorization) return true;
    return this.jwtAuthGuard.canActivate(contexto);
  }
}
