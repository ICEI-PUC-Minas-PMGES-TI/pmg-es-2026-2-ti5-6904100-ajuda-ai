import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  ACOES_XP,
  ELEGIBILIDADES_XP,
  type ElegibilidadeXp,
} from './regras-xp.entity.js';

const ACAO_INVALIDA = `acao deve ser uma destas: ${ACOES_XP.join(', ')}`;

export class AtualizarRegraXpDto {
  /** Só ENCONTRO_REALIZADO usa (CAMPOS_DA_ACAO); o service recusa nas outras. */
  @IsOptional()
  @IsInt()
  @Min(1)
  valorXp?: number | null;

  @IsOptional()
  @IsIn(ELEGIBILIDADES_XP)
  elegibilidade?: ElegibilidadeXp;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  limiteRepeticoes?: number | null;

  @ValidateIf((_, valor) => valor !== undefined)
  @IsArray()
  @IsIn(ACOES_XP, {
    each: true,
    message: `cada item de combinavelCom deve ser uma destas: ${ACOES_XP.join(', ')}`,
  })
  combinavelCom?: string[];
}

export class CriarRegraXpDto extends AtualizarRegraXpDto {
  @IsIn(ACOES_XP, { message: ACAO_INVALIDA })
  acao!: string;

  @ValidateIf((_, valor) => valor !== undefined && valor !== null)
  @Matches(/^\d{4}\/[12]$/, {
    message: 'programa deve estar no formato AAAA/1 ou AAAA/2',
  })
  programa?: string | null;
}

export class StatusRegraXpDto {
  @IsBoolean()
  ativo!: boolean;
}
