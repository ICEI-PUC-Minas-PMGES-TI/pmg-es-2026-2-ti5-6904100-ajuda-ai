import { IsOptional, IsUUID } from 'class-validator';

export class EnviarImagemDto {
  @IsOptional()
  @IsUUID()
  clientId?: string;
}
