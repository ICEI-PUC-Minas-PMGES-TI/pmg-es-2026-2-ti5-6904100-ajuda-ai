import {
  Body,
  BadRequestException,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { ProgramasService } from '../programas/programas.service.js';
import {
  montarEtapas,
  matchingLiberado,
  ROTULOS_STATUS_PROGRAMA,
} from '../programas/etapas.js';
import { UsuariosService } from '../usuarios/usuarios.service.js';
import { AzureBlobStorageService } from '../storage/azure-blob-storage.service.js';
import { fotoPerfilOpcional } from '../storage/foto-perfil-opcional.js';
import { ParticipacoesService } from './participacoes.service.js';
import { perfilDoRegistro, serializarParticipacao } from './perfil.js';

/** Consultas do próprio aluno exigem JWT. Decisões são restritas à coordenação. */
@Controller('participacoes')
@UseGuards(JwtAuthGuard)
export class ParticipacoesController {
  constructor(
    private readonly participacoesService: ParticipacoesService,
    private readonly programasService: ProgramasService,
    private readonly usuariosService: UsuariosService,
    private readonly storage: AzureBlobStorageService,
  ) {}

  private async mapaIdsFotos(emails: string[]): Promise<Map<string, number>> {
    if (!emails.length) return new Map();
    const usuarios = await this.usuariosService.buscarAutoresPorEmails([
      ...new Set(emails.map(UsuariosService.normalizarEmail)),
    ]);
    return new Map(
      usuarios.map((usuario) => [
        UsuariosService.normalizarEmail(usuario.email),
        usuario.id,
      ]),
    );
  }

  private async incluirFoto<
    T extends { email?: string; fotoUrl?: string | null },
  >(pessoa: T, usuarioId: number | null): Promise<T> {
    if (!pessoa.email || !usuarioId) return pessoa;
    return {
      ...pessoa,
      fotoUrl: await fotoPerfilOpcional(
        this.storage,
        usuarioId,
        pessoa.fotoUrl,
      ),
    };
  }

  @Get()
  async listar(
    @Req() requisicao: AuthenticatedRequest,
    @Headers('x-user-id') headerUsuarioId?: string,
    @Query('usuarioId') queryUsuarioId?: string,
  ) {
    const registros = await this.participacoesService.listarPorUsuario(
      this.usuarioId(headerUsuarioId, queryUsuarioId, requisicao),
    );
    const ciclos = new Map((await this.programasService.listar()).map((p) => [p.codigo, p]));
    return registros.map((registro) => serializarParticipacao(registro, ciclos.get(registro.programa)));
  }

  /**
   * Situação do aluno no ciclo: candidatura, vínculo com padrinho/grupo e
   * etapas do programa. Alimenta Perfil, Status da candidatura e
   * "Seu padrinho foi definido".
   */
  @Get('programas')
  async programas() {
    return (await this.programasService.listar()).map((programa) => {
      let inscricoesDisponiveis = false;
      try {
        this.programasService.validarInscricoes(programa);
        inscricoesDisponiveis = true;
      } catch {
        /* Calendário fechado: consulta continua disponível. */
      }
      return {
        codigo: programa.codigo,
        titulo: programa.titulo,
        etapaAtual: programa.etapaAtual,
        inscricoesDisponiveis,
        atual: programa.codigo === ParticipacoesService.programaAtual(),
      };
    });
  }

  @Get('situacao')
  async situacao(
    @Req() requisicao: AuthenticatedRequest,
    @Headers('x-user-id') headerUsuarioId?: string,
    @Query('usuarioId') queryUsuarioId?: string,
    @Query('programa') programaQuery?: string,
  ) {
    const usuarioId = this.usuarioId(
      headerUsuarioId,
      queryUsuarioId,
      requisicao,
    );
    const usuario = await this.usuariosService.buscarPorEmail(usuarioId);
    const programa =
      await this.programasService.resolverConsulta(programaQuery);
    if (!programa)
      return {
        usuarioId,
        programa: null,
        situacao: 'nenhuma',
        registro: null,
        perfil: usuario
          ? {
              nome: usuario.nome,
              email: usuario.email,
              curso: usuario.curso,
              periodo: usuario.periodo,
              turno: usuario.turno,
              interesses: usuario.interesses ?? [],
            }
          : null,
        cadastro: null,
        grupo: null,
        padrinho: null,
        padrinhos: [],
        podeConversar: false,
        apadrinhados: [],
      };
    const registro = await this.participacoesService.registroPrincipal(
      usuarioId,
      programa.codigo,
    );

    let padrinho: Record<string, unknown> | null = null;
    let apadrinhados: Array<Record<string, unknown>> = [];
    const grupo = registro?.grupo?.trim() || null;
    const relacionados =
      registro && programa.etapaAtual !== 'encerramento'
        ? await this.participacoesService.listarVinculados(registro)
        : [];
    const idsFotos = await this.mapaIdsFotos(
      relacionados.map(({ participacao }) => participacao.usuarioId),
    );
    const aprovado = relacionados.length > 0;
    const padrinhos = await Promise.all(
      registro?.papel === 'apadrinhado'
        ? relacionados.map(
            async ({ participacao, vinculoId, grupoId, grupo }) =>
              this.incluirFoto(
                {
                  ...perfilDoRegistro(participacao),
                  vinculoId,
                  grupoId,
                  grupo,
                },
                idsFotos.get(
                  UsuariosService.normalizarEmail(participacao.usuarioId),
                ) ?? null,
              ),
          )
        : [],
    );
    if (padrinhos.length) padrinho = padrinhos[0];
    if (registro?.papel === 'padrinho') {
      apadrinhados = await Promise.all(
        relacionados.map(async ({ participacao, vinculoId, grupoId, grupo }) =>
          this.incluirFoto(
            {
              ...perfilDoRegistro(participacao),
              vinculoId,
              grupoId,
              grupo,
            },
            idsFotos.get(
              UsuariosService.normalizarEmail(participacao.usuarioId),
            ) ?? null,
          ),
        ),
      );
    }

    return {
      usuarioId,
      programa: {
        codigo: programa.codigo,
        titulo: programa.titulo,
        etapaAtual: programa.etapaAtual,
        statusRotulo: ROTULOS_STATUS_PROGRAMA[programa.etapaAtual],
        inscricoesAbertas: programa.inscricoesAbertas,
        etapas: montarEtapas(programa),
      },
      situacao:
        programa.etapaAtual === 'encerramento' &&
        registro &&
        ['aprovado', 'em_andamento', 'concluido'].includes(registro.status)
          ? 'concluido'
          : ParticipacoesService.situacaoDe(registro, aprovado),
      podeConversar:
        aprovado && matchingLiberado(programa) && !programa.inscricoesAbertas,
      cadastro: usuario
        ? {
            status:
              registro?.status === 'nao_aprovado'
                ? 'rejeitado'
                : registro &&
                    ['pendente', 'em_analise'].includes(registro.status)
                  ? 'pendente'
                  : 'aprovado',
            tipoParticipacao:
              registro?.papel === 'candidato'
                ? 'padrinho'
                : (registro?.papel ?? 'nenhuma'),
            motivoRejeicao:
              registro?.status === 'nao_aprovado'
                ? (registro.respostas?._servidor?.decisao?.justificativa ??
                  null)
                : null,
            analisadoEm: registro?.respostas?._servidor?.decisao?.em ?? null,
            criadoEm: usuario.criadoEm,
          }
        : null,
      perfil: usuario
        ? {
            nome: usuario.nome,
            email: usuario.email,
            curso: usuario.curso,
            periodo: usuario.periodo,
            turno: usuario.turno,
            interesses: usuario.interesses ?? [],
          }
        : null,
      registro: registro ? serializarParticipacao(registro) : null,
      grupo,
      padrinho,
      padrinhos,
      apadrinhados,
    };
  }

  /** Aprovação/match manual — restrito à coordenação. */
  @Post('confirmar')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('coordenador')
  async confirmar(
    @Body()
    corpo: {
      usuarioId?: string;
      papel?: 'padrinho' | 'apadrinhado';
      programa?: string;
      grupo?: string;
      apadrinhados?: number;
      inicioEm?: string;
    },
  ) {
    const registro = await this.participacoesService.confirmarIngresso({
      usuarioId: this.usuarioId(undefined, corpo.usuarioId),
      papel: corpo.papel ?? 'padrinho',
      programa: corpo.programa,
      grupo: corpo.grupo,
      apadrinhados: corpo.apadrinhados,
      inicioEm: corpo.inicioEm,
    });
    return serializarParticipacao(registro);
  }

  /** Rejeição manual — restrito à coordenação. */
  @Post('rejeitar-candidatura')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('coordenador')
  async rejeitar(
    @Body()
    corpo: {
      usuarioId?: string;
      programa?: string;
      justificativa?: string;
    },
  ) {
    const registro = await this.participacoesService.rejeitarCandidatura({
      usuarioId: this.usuarioId(undefined, corpo.usuarioId),
      programa: corpo.programa,
      justificativa: corpo.justificativa,
    });
    return registro ? serializarParticipacao(registro) : null;
  }

  private usuarioId(
    header?: string,
    fallback?: string,
    requisicao?: AuthenticatedRequest,
  ): string {
    if (!requisicao) return (fallback ?? '').trim().toLowerCase();
    const email = requisicao.user.email;
    if ([header, fallback].some((v) => v && v.trim().toLowerCase() !== email)) {
      throw new BadRequestException('Consulte apenas a própria participação.');
    }
    return email;
  }
}
