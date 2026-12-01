import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { IsNull, Repository } from 'typeorm';
import type { AccessTokenPayload } from './authenticated-request.js';
import { SessaoEntity } from './entities/sessao.entity.js';

@Injectable()
export class SessoesService {
  constructor(
    @InjectRepository(SessaoEntity)
    private readonly sessoes: Repository<SessaoEntity>,
  ) {}

  async criar(email: string): Promise<SessaoEntity> {
    return this.persistir(() =>
      this.sessoes.save(
        this.sessoes.create({
          id: randomUUID(),
          email: email.trim().toLowerCase(),
          criadoEm: new Date(),
          expiraEm: new Date((Math.floor(Date.now() / 1000) + 3600) * 1000),
          revogadoEm: null,
        }),
      ),
    );
  }

  /** Sem cache: revogação confirmada no banco vale para todas as réplicas. */
  async validar(payload: Pick<AccessTokenPayload, 'sid' | 'email' | 'exp'>) {
    const sessao = await this.buscar(payload);
    if (
      sessao.revogadoEm ||
      sessao.expiraEm.getTime() <= Date.now() ||
      (payload.exp !== undefined &&
        payload.exp * 1000 > sessao.expiraEm.getTime())
    )
      throw new UnauthorizedException(
        'Sessão encerrada ou expirada. Entre novamente.',
      );
    return sessao;
  }

  async encerrar(payload: AccessTokenPayload) {
    const sessao = await this.buscar(payload);
    // Idempotente e sem save da linha lida: uma requisição concorrente não
    // pode apagar uma revogação já persistida nem alterar seu instante.
    await this.persistir(() =>
      this.sessoes.update(
        { id: sessao.id, email: sessao.email, revogadoEm: IsNull() },
        { revogadoEm: new Date() },
      ),
    );
    return { encerrada: true };
  }

  private async buscar(payload: Pick<AccessTokenPayload, 'sid' | 'email'>) {
    if (
      !payload.sid ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        payload.sid,
      ) ||
      typeof payload.email !== 'string' ||
      !payload.email.trim()
    )
      throw new UnauthorizedException('Sessão inválida. Entre novamente.');
    const sessao = await this.persistir(() =>
      this.sessoes.findOne({
        where: { id: payload.sid, email: payload.email.trim().toLowerCase() },
      }),
    );
    if (!sessao)
      throw new UnauthorizedException('Sessão inválida. Entre novamente.');
    return sessao;
  }

  private async persistir<T>(acao: () => Promise<T>): Promise<T> {
    try {
      return await acao();
    } catch {
      throw new ServiceUnavailableException(
        'Não foi possível verificar ou encerrar a sessão. Tente novamente.',
      );
    }
  }
}
