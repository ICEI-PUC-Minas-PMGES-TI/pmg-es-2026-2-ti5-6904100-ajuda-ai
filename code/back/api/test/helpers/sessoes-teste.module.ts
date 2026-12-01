import { Module } from '@nestjs/common';
import { SessoesService } from '../../src/auth/sessoes.service.js';

/**
 * Isola persistência de sessão nos testes dos demais domínios que já assinam
 * seus próprios JWTs. Assinatura, escopo, papel e vínculo continuam reais.
 * Logout e revogação são testados com SessoesService real e com PostgreSQL.
 */
@Module({
  providers: [
    { provide: SessoesService, useValue: { validar: async () => undefined } },
  ],
  exports: [SessoesService],
})
export class SessoesTesteModule {}
