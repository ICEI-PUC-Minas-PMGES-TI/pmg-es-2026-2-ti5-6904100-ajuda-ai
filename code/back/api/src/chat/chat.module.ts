import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { MatchingVinculoEntity } from '../matching/entities/matching.entity.js';
import { MatchingGrupoEntity } from '../matching/entities/grupo.entity.js';
import { ParticipacaoEntity } from '../participacoes/entities/participacao.entity.js';
import { ProgramaEntity } from '../programas/entities/programa.entity.js';
import { StorageModule } from '../storage/storage.module.js';
import {
  ChatEntity,
  ChatParticipanteEntity,
  MensagemChatEntity,
  ChatPeriodoEntity,
  ChatDestinatarioEntity,
  ChatImagemUploadEntity,
} from './entities/chat.entity.js';
import { ChatController } from './chat.controller.js';
import { ChatService } from './chat.service.js';
import { ChatImagemLimpezaService } from './chat-imagem-limpeza.service.js';

export const ENTIDADES_CHAT = [
  ChatEntity,
  ChatParticipanteEntity,
  MensagemChatEntity,
  ChatPeriodoEntity,
  ChatDestinatarioEntity,
  ChatImagemUploadEntity,
] as const;

@Module({
  imports: [
    AuthModule,
    StorageModule,
    TypeOrmModule.forFeature([
      ...ENTIDADES_CHAT,
      MatchingVinculoEntity,
      MatchingGrupoEntity,
      ParticipacaoEntity,
      ProgramaEntity,
    ]),
  ],
  controllers: [ChatController],
  providers: [ChatService, ChatImagemLimpezaService],
  exports: [ChatService, TypeOrmModule],
})
export class ChatModule {}
