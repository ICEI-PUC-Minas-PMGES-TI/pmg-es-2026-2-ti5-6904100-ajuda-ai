import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { CONVIDADOS_MAX, DESCRICAO_ENCONTRO_MAX } from './encontros.js';

/**
 * Data e hora de calendário com fuso explícito (Z ou ±hh:mm). O IsISO8601
 * também aceita semana (2026-W49-4) e dia ordinal (2026-337), que o Date do
 * JavaScript não interpreta; e sem fuso o horário dependeria do servidor.
 */
const DATA_HORA_COM_FUSO =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;
const DATA_HORA_INVALIDA = {
  message: '$property deve ser data e hora com fuso, como 2026-12-03T18:00:00Z',
};

export class CriarEncontroDto {
  @IsUUID('4')
  pucstopId!: string;

  @IsISO8601({ strict: true })
  @Matches(DATA_HORA_COM_FUSO, DATA_HORA_INVALIDA)
  inicio!: string;

  @IsISO8601({ strict: true })
  @Matches(DATA_HORA_COM_FUSO, DATA_HORA_INVALIDA)
  fim!: string;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRICAO_ENCONTRO_MAX)
  descricao?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CONVIDADOS_MAX)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Type(() => Number)
  apadrinhadoIds!: number[];
}

export class EditarEncontroDto {
  @IsOptional()
  @IsUUID('4')
  pucstopId?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(DATA_HORA_COM_FUSO, DATA_HORA_INVALIDA)
  inicio?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(DATA_HORA_COM_FUSO, DATA_HORA_INVALIDA)
  fim?: string;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRICAO_ENCONTRO_MAX)
  descricao?: string | null;
}

export class ResponderConviteDto {
  @IsIn(['aceito', 'recusado'])
  resposta!: 'aceito' | 'recusado';

  /** Versão da agenda (data, horário e local) que o convidado viu. */
  @IsString()
  @Length(1, 64)
  agenda!: string;
}

export class ListarEncontrosQuery {
  @IsOptional()
  @IsIn(['futuros', 'anteriores'])
  quando?: 'futuros' | 'anteriores';
}

export class LocalizacaoEncontroDto {
  /** Versão exibida no app. O reenvio de uma presença gravada pode omiti-la. */
  @ValidateIf((_, valor) => valor !== undefined)
  @IsString()
  @Length(1, 64)
  agenda?: string;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude?: number;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude?: number;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(10_000)
  accuracy?: number;
}

export class ConfirmarPresencaDto extends LocalizacaoEncontroDto {
  /**
   * Código que o app do padrinho mostra. Exigido do apadrinhado (o serviço
   * responde `codigo-obrigatorio` sem ele); aceita "123456" ou "123 456".
   */
  @IsOptional()
  @IsString()
  @Matches(/^\s*\d{3}\s?\d{3}\s*$/, {
    message: 'codigo deve ter 6 dígitos',
  })
  codigo?: string;
}
