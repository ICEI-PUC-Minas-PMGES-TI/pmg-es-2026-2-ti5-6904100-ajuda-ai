import { IsInt, IsObject, IsString, MaxLength, Min } from 'class-validator';
import type { RespostasCadastro } from '../../participacoes/entities/participacao.entity.js';

export class EditarCandidaturaDto {
  @IsString() @MaxLength(20) programa!: string;
  @IsInt() @Min(1) versaoBase!: number;
  @IsObject() respostas!: RespostasCadastro;
}
