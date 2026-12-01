import type { Request } from 'express';
import type { Perfil } from '../dados/dados.js';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  perfil?: Perfil;
  /** `acesso` entra no sistema. `onboarding` só conclui o primeiro cadastro. */
  escopo?: 'acesso' | 'onboarding';
  nome?: string;
  /** Família de tokens desta sessão, inclusive os derivados do cadastro. */
  sid?: string;
  exp?: number;
}

export interface AuthenticatedRequest extends Request {
  user: AccessTokenPayload;
  /** Instalado pelo guard, usado também durante conexões SSE já abertas. */
  revalidarSessao: () => Promise<unknown>;
}
