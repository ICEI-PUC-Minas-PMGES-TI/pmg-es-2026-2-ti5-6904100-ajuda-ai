import { validarPreferenciaGenero } from '../participacoes/preferencia-genero.js';
import { isDeepStrictEqual } from 'node:util';
import { MatchingVinculoEntity } from '../matching/entities/matching.entity.js';
import { FormulariosService } from '../formularios/formularios.service.js';
import { FormularioEntity } from '../formularios/entities/formulario.entity.js';
import { ProgramaEntity } from '../programas/entities/programa.entity.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { buscarCoordenadorPorEmail } from '../dados/dados.js';
import {
  ParticipacaoEntity,
  RequisitoRespondido,
  RespostasCadastro,
} from '../participacoes/entities/participacao.entity.js';
import { ProgramasService } from '../programas/programas.service.js';
import { ParticipacoesService } from '../participacoes/participacoes.service.js';
import {
  iniciaisDe,
  nomeDoEmail,
  perfilDoRegistro,
  serializarParticipacao,
} from '../participacoes/perfil.js';
import {
  StatusCadastro,
  TIPOS_PARTICIPACAO,
  TipoParticipacao,
  UsuarioEntity,
} from '../usuarios/entities/usuario.entity.js';
import {
  serializarUsuario,
  UsuariosService,
} from '../usuarios/usuarios.service.js';
import { AzureBlobStorageService } from '../storage/azure-blob-storage.service.js';
import { fotoPerfilOpcional } from '../storage/foto-perfil-opcional.js';

export interface DadosCadastro {
  email: string;
  nome: string;
  curso: string;
  periodo: number;
  turno?: string | null;
  interesses?: string[] | null;
  tipoParticipacao: TipoParticipacao;
  /** Respostas do formulário da modalidade (motivação, áreas…). */
  respostas?: RespostasCadastro;
  programa?: string;
}

type DadosValidados = Required<
  Pick<
    DadosCadastro,
    'email' | 'nome' | 'curso' | 'periodo' | 'tipoParticipacao'
  >
> & {
  turno: string | null;
  interesses: string[];
  respostas: RespostasCadastro;
  programa?: string;
};

export const PERIODO_MAXIMO = 12;

/** Perfil pertence à conta; inscrições, respostas e decisões pertencem ao ciclo. */
@Injectable()
export class CadastroService {
  constructor(
    private readonly usuariosService: UsuariosService,
    private readonly participacoesService: ParticipacoesService,
    private readonly authService: AuthService,
    private readonly programasService: ProgramasService,
    @Optional() private readonly storage?: AzureBlobStorageService,
  ) {}

  /**
   * Elegibilidade do candidato a padrinho no ciclo (o período ≥ 2 já foi
   * validado em `validar`). Monta a foto dos requisitos do ciclo com a
   * declaração do aluno para cada um e RECUSA (400) se algum requisito
   * obrigatório não foi declarado como cumprido. Cumprir os requisitos não
   * aprova ninguém: a candidatura continua PENDENTE para a coordenação.
   *
   * A resposta do aluno vem em `respostas.requisitos` como
   * `[{ id, cumpre }]`; a descrição/obrigatoriedade vêm sempre do ciclo.
   */
  async avaliarRequisitosPadrinho(
    programa: string | undefined,
    respostas: RespostasCadastro,
  ): Promise<RequisitoRespondido[]> {
    const codigo = programa?.trim() || ParticipacoesService.programaAtual();
    const ciclo = await this.programasService.buscarPorCodigo(codigo);
    if (!ciclo) {
      throw new BadRequestException(
        `Ciclo ${codigo} não cadastrado. A coordenação precisa abrir o ciclo em Programas.`,
      );
    }
    const declarados = new Map<string, boolean>();
    for (const item of Array.isArray(respostas.requisitos)
      ? respostas.requisitos
      : []) {
      if (item && typeof item.id === 'string') {
        declarados.set(item.id, item.cumpre === true);
      }
    }
    const foto = (ciclo.requisitosPadrinho ?? []).map((r) => ({
      id: r.id,
      descricao: r.descricao,
      obrigatorio: r.obrigatorio,
      cumpre: declarados.get(r.id) === true,
    }));
    const faltando = foto.filter((r) => r.obrigatorio && !r.cumpre);
    if (faltando.length) {
      throw new BadRequestException(
        `Para se candidatar a padrinho no ciclo ${codigo} é preciso cumprir: ${faltando
          .map((r) => r.descricao)
          .join('; ')}.`,
      );
    }
    return foto;
  }

  /**
   * Regras de negócio do cadastro. Valem para qualquer rota de entrada
   * (POST /cadastro e as rotas antigas de /participacoes usadas pelo app).
   */
  static validar(dados: DadosCadastro): DadosValidados {
    const email = UsuariosService.normalizarEmail(dados.email);
    const dominio = (
      process.env.AUTH_ALLOWED_DOMAIN ?? 'pucminas.edu.br'
    ).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('Informe um e-mail válido.');
    }
    if (!email.endsWith(`@${dominio}`)) {
      throw new BadRequestException(
        `Use seu e-mail institucional @${dominio}.`,
      );
    }

    if (buscarCoordenadorPorEmail(email)) {
      throw new BadRequestException(
        'A coordenação não se cadastra como padrinho ou apadrinhado.',
      );
    }

    const nome = String(dados.nome ?? '')
      .trim()
      .slice(0, 120);
    if (!nome) throw new BadRequestException('Informe seu nome completo.');

    const curso = String(dados.curso ?? '')
      .trim()
      .slice(0, 120);
    if (!curso) throw new BadRequestException('Informe seu curso.');

    const periodo = Number(dados.periodo);
    if (!Number.isInteger(periodo) || periodo < 1 || periodo > PERIODO_MAXIMO) {
      throw new BadRequestException(
        `Informe um período entre 1 e ${PERIODO_MAXIMO}.`,
      );
    }

    const tipo = dados.tipoParticipacao;
    if (!TIPOS_PARTICIPACAO.includes(tipo)) {
      throw new BadRequestException(
        'Escolha participar como padrinho ou apadrinhado.',
      );
    }

    // Regra do programa: 1º período → só apadrinhado; 2º em diante → só padrinho.
    if (periodo === 1 && tipo === 'padrinho') {
      throw new BadRequestException(
        'Alunos do 1º período não podem se cadastrar como padrinho. Escolha participar como apadrinhado.',
      );
    }
    if (periodo > 1 && tipo === 'apadrinhado') {
      throw new BadRequestException(
        'A partir do 2º período não é possível se cadastrar como apadrinhado. Alunos do 2º período em diante participam como padrinho.',
      );
    }

    const turno =
      typeof dados.turno === 'string' && dados.turno.trim()
        ? dados.turno.trim().slice(0, 40)
        : null;
    const interesses = Array.isArray(dados.interesses)
      ? dados.interesses
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 20)
      : [];

    return {
      email,
      nome,
      curso,
      periodo,
      tipoParticipacao: tipo,
      turno,
      interesses,
      respostas: dados.respostas ?? {},
      programa: dados.programa?.trim() || undefined,
    };
  }

  /** Monta os dados do cadastro a partir das rotas antigas (só `respostas`). */
  static dadosDasRespostas(
    email: string,
    tipoParticipacao: TipoParticipacao,
    respostas: RespostasCadastro = {},
    programa?: string,
  ): DadosCadastro {
    return {
      email,
      nome: respostas.nome || nomeDoEmail(email),
      curso: respostas.curso ?? '',
      periodo: Number(respostas.periodo),
      turno: respostas.turno ?? null,
      interesses: respostas.interesses ?? null,
      tipoParticipacao,
      respostas,
      programa,
    };
  }

  /**
   * Campos obrigatórios de cada modalidade, comuns ao envio e à edição.
   */
  private validarConteudo(d: DadosValidados): void {
    if (d.tipoParticipacao === 'padrinho') {
      const respostas = d.respostas;
      if (
        typeof respostas.motivacao !== 'string' ||
        !respostas.motivacao.trim() ||
        respostas.motivacao.length > 500 ||
        !Array.isArray(respostas.areas) ||
        !respostas.areas.length ||
        respostas.areas.some((v) => typeof v !== 'string' || !v.trim()) ||
        !Array.isArray(respostas.disponibilidade) ||
        !respostas.disponibilidade.length ||
        respostas.disponibilidade.some(
          (v) => typeof v !== 'string' || !v.trim(),
        ) ||
        typeof respostas.genero !== 'string' ||
        !respostas.genero.trim() ||
        typeof respostas.bolsistaProuni !== 'boolean' ||
        typeof respostas.deOutraCidade !== 'boolean'
      ) {
        throw new BadRequestException(
          'Preencha motivação, áreas de apoio, disponibilidade, gênero, ProUni e cidade.',
        );
      }
    } else {
      const respostas = d.respostas;
      if (respostas.declaraPrimeiroPeriodo !== true) {
        throw new BadRequestException(
          'Declare que você está no 1º período para se candidatar como apadrinhado.',
        );
      }
      if (
        typeof respostas.expectativa !== 'string' ||
        !respostas.expectativa.trim() ||
        respostas.expectativa.length > 500 ||
        !Array.isArray(respostas.areas) ||
        !respostas.areas.length ||
        respostas.areas.some((v) => typeof v !== 'string' || !v.trim()) ||
        !Array.isArray(respostas.disponibilidade) ||
        !respostas.disponibilidade.length ||
        respostas.disponibilidade.some(
          (v) => typeof v !== 'string' || !v.trim(),
        ) ||
        typeof respostas.genero !== 'string' ||
        !respostas.genero.trim() ||
        typeof respostas.bolsistaProuni !== 'boolean' ||
        typeof respostas.deOutraCidade !== 'boolean'
      ) {
        throw new BadRequestException(
          'Preencha expectativa, áreas de apoio, disponibilidade, gênero, ProUni e cidade.',
        );
      }
    }
  }

  async registrar(
    dados: DadosCadastro,
  ): Promise<{ usuario: UsuarioEntity; participacao: ParticipacaoEntity }> {
    const d = CadastroService.validar(dados);
    validarPreferenciaGenero(d.respostas.preferenciaGenero);
    const ciclo = await this.programasService.resolverInscricao(d.programa);
    return this.usuariosService.transacao(async (manager) => {
      const programas = manager.getRepository(ProgramaEntity);
      const bloqueado = await programas.findOne({
        where: { codigo: ciclo.codigo },
        lock: { mode: 'pessimistic_write' },
      });
      if (!bloqueado) throw new BadRequestException('Ciclo não cadastrado.');
      const programasService = new ProgramasService(programas);
      programasService.validarInscricoes(bloqueado);
      const participacoes = new ParticipacoesService(
        manager.getRepository(ParticipacaoEntity),
        programas,
      );
      if (await participacoes.registroPrincipal(d.email, ciclo.codigo)) {
        throw new ConflictException(
          'Já existe inscrição neste ciclo. Consulte a candidatura para alterar as respostas enquanto permitido.',
        );
      }
      const formularios = new FormulariosService(
        manager.getRepository(FormularioEntity),
        programasService,
      );
      const formulario = await formularios.validarRespostas(
        d.tipoParticipacao,
        ciclo.codigo,
        d.respostas.extras,
      );
      const requisitos =
        d.tipoParticipacao === 'padrinho'
          ? await this.avaliarRequisitosPadrinho(ciclo.codigo, d.respostas)
          : undefined;
      this.validarConteudo(d);
      const usuarios = manager.getRepository(UsuarioEntity);
      let usuario = await usuarios.findOne({ where: { email: d.email } });
      // A candidatura é uma fotografia; não atualiza um perfil já persistido.
      usuario ??= await usuarios.save(
        usuarios.create({
          email: d.email,
          nome: d.nome,
          curso: d.curso,
          periodo: d.periodo,
          turno: d.turno,
          interesses: d.interesses,
          tipoParticipacao: 'nenhuma',
          statusCadastro: 'aprovado',
          motivoRejeicao: null,
          analisadoEm: null,
          analisadoPor: null,
        }),
      );
      const respostas: RespostasCadastro = {
        ...d.respostas,
        nome: d.nome,
        curso: d.curso,
        periodo: d.periodo,
        turno: d.turno ?? undefined,
        interesses: d.interesses,
        requisitos,
      };
      delete respostas._servidor;
      const participacao =
        d.tipoParticipacao === 'padrinho'
          ? await participacoes.registrarCandidaturaPadrinho({
              usuarioId: d.email,
              programa: ciclo.codigo,
              respostas,
              metadados: formulario ? { formulario } : undefined,
            })
          : await participacoes.cadastrarApadrinhado({
              usuarioId: d.email,
              programa: ciclo.codigo,
              respostas,
              metadados: formulario ? { formulario } : undefined,
            });
      return { usuario, participacao };
    });
  }

  /** POST /cadastro: registra e já devolve a sessão do aluno. */
  async cadastrar(dados: DadosCadastro, expiraAte?: number, sessaoId?: string) {
    const { usuario, participacao } = await this.registrar(dados);
    const sessao = await this.authService.emitirSessao(
      usuario,
      expiraAte,
      sessaoId,
    );
    return { ...sessao, participacao: serializarParticipacao(participacao) };
  }

  private motivoBloqueioEdicao(
    item: ParticipacaoEntity,
    ciclo: ProgramaEntity,
  ): string | null {
    if (
      item.terminoEm ||
      ciclo.etapaAtual === 'encerramento' ||
      ciclo.codigo < ParticipacoesService.programaAtual()
    )
      return 'Candidatura histórica: disponível somente para consulta.';
    if (!['pendente', 'em_analise'].includes(item.status))
      return 'Somente candidaturas pendentes ou em análise podem ser editadas.';
    try {
      this.programasService.validarInscricoes(ciclo);
    } catch {
      return 'As inscrições deste programa estão fechadas para alterações.';
    }
    return null;
  }

  async consultarEdicao(email: string, programa: string) {
    if (!/^\d{4}\/[12]$/.test(programa ?? ''))
      throw new BadRequestException('Selecione o programa da candidatura.');
    const ciclo = await this.programasService.buscarPorCodigo(programa);
    const item = await this.participacoesService.registroPrincipal(
      email,
      programa,
    );
    if (!ciclo || !item)
      throw new NotFoundException('Candidatura não encontrada neste programa.');
    let motivo = this.motivoBloqueioEdicao(item, ciclo);
    const foto = item.respostas?._servidor?.formulario;
    if (foto?.id) {
      const formulario = await this.usuariosService.transacao(
        async (manager) =>
          await manager
            .getRepository(FormularioEntity)
            .findOne({ where: { id: foto.id! } }),
      );
      if (!formulario || formulario.encerradoEm)
        motivo =
          'O formulário foi encerrado ou está indisponível para alterações.';
    }
    return {
      registro: serializarParticipacao(item, ciclo),
      tipo: item.papel === 'apadrinhado' ? 'apadrinhado' : 'padrinho',
      versao: item.respostas?._servidor?.versaoRespostas ?? 1,
      podeEditar: !motivo,
      motivoBloqueio: motivo,
      perguntas: foto?.perguntas ?? [],
      requisitos:
        item.papel === 'apadrinhado' ? [] : (ciclo.requisitosPadrinho ?? []),
    };
  }

  async editarCandidatura(
    email: string,
    programa: string,
    versaoBase: number,
    respostas: RespostasCadastro,
  ) {
    if (
      !/^\d{4}\/[12]$/.test(programa ?? '') ||
      !Number.isSafeInteger(versaoBase) ||
      versaoBase < 1 ||
      !respostas ||
      typeof respostas !== 'object' ||
      Array.isArray(respostas)
    )
      throw new BadRequestException(
        'Programa, versão e respostas são obrigatórios.',
      );
    await this.usuariosService.transacao(async (manager) => {
      const programas = manager.getRepository(ProgramaEntity);
      const ciclo = await programas.findOne({
        where: { codigo: programa },
        lock: { mode: 'pessimistic_write' },
      });
      if (!ciclo) throw new NotFoundException('Programa não encontrado.');
      const participacoes = new ParticipacoesService(
        manager.getRepository(ParticipacaoEntity),
        programas,
      );
      const principal = await participacoes.registroPrincipal(email, programa);
      if (!principal)
        throw new NotFoundException(
          'Candidatura não encontrada neste programa.',
        );
      const repo = manager.getRepository(ParticipacaoEntity);
      const item = await repo.findOne({
        where: { id: principal.id, usuarioId: email, programa },
        lock: { mode: 'pessimistic_write' },
      });
      if (!item) throw new NotFoundException('Candidatura não encontrada.');
      const motivo = this.motivoBloqueioEdicao(item, ciclo);
      if (motivo) throw new ConflictException(motivo);
      const vinculos = await manager
        .getRepository(MatchingVinculoEntity)
        .count({
          where: [
            { padrinhoParticipacaoId: item.id, ativo: true },
            { apadrinhadoParticipacaoId: item.id, ativo: true },
          ],
        });
      if (vinculos)
        throw new ConflictException(
          'Candidatura com vínculo ativo não pode ser editada.',
        );
      const antes = item.respostas ?? {};
      const meta = antes._servidor ?? {};
      const foto = meta.formulario;
      if (foto?.id) {
        const formulario = await manager
          .getRepository(FormularioEntity)
          .findOne({ where: { id: foto.id } });
        if (!formulario || formulario.encerradoEm)
          throw new ConflictException(
            'Formulário indisponível para alterações.',
          );
      }
      const tipo = item.papel === 'apadrinhado' ? 'apadrinhado' : 'padrinho';
      const d = CadastroService.validar({
        email,
        programa,
        tipoParticipacao: tipo,
        nome: String(respostas.nome ?? antes.nome ?? ''),
        curso: String(respostas.curso ?? antes.curso ?? ''),
        periodo: Number(respostas.periodo ?? antes.periodo),
        turno: respostas.turno ?? antes.turno,
        interesses: respostas.interesses ?? antes.interesses,
        respostas,
      });
      validarPreferenciaGenero(d.respostas.preferenciaGenero);
      this.validarConteudo(d);
      const formularios = new FormulariosService(
        manager.getRepository(FormularioEntity),
        new ProgramasService(programas),
      );
      formularios.validarRespostasDaVersao(
        foto?.perguntas ?? [],
        d.respostas.extras,
      );
      const requisitos =
        tipo === 'padrinho'
          ? await this.avaliarRequisitosPadrinho(programa, d.respostas)
          : undefined;
      const novas = participacoes.limparRespostas({
        ...d.respostas,
        nome: d.nome,
        curso: d.curso,
        periodo: d.periodo,
        turno: d.turno ?? undefined,
        interesses: d.interesses,
        requisitos,
      });
      delete novas._servidor;
      const originais = structuredClone(antes);
      delete originais._servidor;
      // JSON é a representação persistida; undefined não gera uma revisão falsa.
      if (
        isDeepStrictEqual(
          JSON.parse(JSON.stringify(novas)),
          JSON.parse(JSON.stringify(originais)),
        )
      )
        return;
      const versao = meta.versaoRespostas ?? 1;
      if (versaoBase !== versao)
        throw new ConflictException(
          'A candidatura mudou. Recarregue antes de salvar suas alterações.',
        );
      const em = new Date().toISOString();
      item.respostas = {
        ...novas,
        _servidor: {
          ...meta,
          versaoRespostas: versao + 1,
          edicoes: [
            ...(meta.edicoes ?? []),
            {
              versao,
              em,
              por: email,
              respostas: structuredClone(originais),
              formulario: foto,
            },
          ],
        },
      };
      if (item.verificacao)
        item.verificacao = {
          atual: null,
          invalidadaEm: em,
          anteriores: [
            ...(item.verificacao.atual ? [item.verificacao.atual] : []),
            ...(item.verificacao.anteriores ?? []),
          ],
        };
      item.status = 'pendente';
      await repo.save(item);
    });
    return this.consultarEdicao(email, programa);
  }

  /** Estado do cadastro do próprio aluno (GET /cadastro/me). */
  async situacaoDoCadastro(email: string) {
    const usuario = await this.usuariosService.buscarPorEmail(email);
    if (!usuario) return { cadastrado: false, usuario: null };
    return { cadastrado: true, usuario: serializarUsuario(usuario) };
  }

  /** Vínculos reais do aluno aprovado no ciclo atual (padrinho ↔ grupo). */
  async vinculosDe(email: string, programa?: string) {
    if (!programa) throw new BadRequestException('Informe o programa.');
    const registro = await this.participacoesService.registroPrincipal(
      email,
      programa,
    );
    if (registro) {
      const canonicos =
        await this.participacoesService.listarVinculados(registro);
      if (canonicos.length) {
        const idsUsuarios = await this.mapaIdsUsuarios(
          canonicos.map(({ participacao }) => participacao.usuarioId),
        );
        return Promise.all(
          canonicos.map(async ({ participacao, vinculoId }) => ({
            ...(await this.perfilComFoto(
              perfilDoRegistro(participacao),
              idsUsuarios.get(
                UsuariosService.normalizarEmail(participacao.usuarioId),
              ) ?? null,
            )),
            grupo: null,
            vinculoId,
          })),
        );
      }
    }
    const grupo = registro?.grupo?.trim();
    if (
      !registro ||
      !grupo ||
      !(await this.participacoesService.temVinculoValido(registro))
    )
      return [];
    if (registro.papel === 'apadrinhado') {
      const padrinho = await this.participacoesService.buscarPadrinhoDoGrupo(
        programa,
        grupo,
      );
      return padrinho
        ? [{ ...(await this.perfilComFoto(perfilDoRegistro(padrinho))), grupo }]
        : [];
    }
    if (registro.papel === 'padrinho') {
      const lista = await this.participacoesService.listarApadrinhadosDoGrupo(
        programa,
        grupo,
      );
      const idsUsuarios = await this.mapaIdsUsuarios(
        lista.map((item) => item.usuarioId),
      );
      return Promise.all(
        lista.map(async (item) => {
          const id = idsUsuarios.get(
            UsuariosService.normalizarEmail(item.usuarioId),
          );
          return {
            ...(await this.perfilComFoto(perfilDoRegistro(item), id ?? null)),
            grupo,
          };
        }),
      );
    }
    return [];
  }

  private async mapaIdsUsuarios(
    emails: string[],
  ): Promise<Map<string, number>> {
    if (!this.storage || !emails.length) return new Map();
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

  private async perfilComFoto<
    T extends { email: string; fotoUrl?: string | null },
  >(perfil: T, usuarioId?: number | null): Promise<T> {
    if (!this.storage) return perfil;
    const id =
      usuarioId === undefined
        ? (await this.usuariosService.buscarPorEmail(perfil.email))?.id
        : usuarioId;
    if (!id) return perfil;
    return {
      ...perfil,
      fotoUrl: await fotoPerfilOpcional(this.storage, id, perfil.fotoUrl),
    };
  }

  /* ===================== Coordenação ===================== */

  /**
   * Status de cadastro de uma participação no ciclo. Público: o painel da
   * coordenação (F10) conta "Apadrinhados aprovados" com esta mesma regra.
   */
  static statusDoCiclo(participacao: ParticipacaoEntity): StatusCadastro {
    return participacao.status === 'nao_aprovado'
      ? 'rejeitado'
      : ['pendente', 'em_analise'].includes(participacao.status)
        ? 'pendente'
        : 'aprovado';
  }

  async listar(status?: string, programa?: string) {
    const filtro = this.validarFiltroStatus(status);
    const ciclo = await this.programasService.resolverConsulta(programa);
    if (!ciclo) return [];
    const usuarios = await this.usuariosService.listar();
    const participacoes = await this.participacoesService.listarPorPrograma({
      programa: ciclo.codigo,
    });
    return participacoes
      .filter((p) => !filtro || CadastroService.statusDoCiclo(p) === filtro)
      .map((participacao) => {
        const usuario = usuarios.find(
          (u) => u.email === participacao.usuarioId,
        );
        return {
          ...(usuario
            ? serializarUsuario(usuario)
            : { email: participacao.usuarioId }),
          statusCadastro: CadastroService.statusDoCiclo(participacao),
          tipoParticipacao:
            participacao.papel === 'candidato'
              ? 'padrinho'
              : participacao.papel,
          iniciais: iniciaisDe(
            usuario?.nome ?? participacao.respostas?.nome ?? '',
          ),
          participacao: serializarParticipacao(participacao),
        };
      });
  }

  async detalhar(id: number, programa?: string) {
    const usuario = await this.usuariosService.buscarPorId(id);
    const participacoes = await this.participacoesService.listarPorUsuario(
      usuario.email,
    );
    const participacao = this.participacaoDoCadastro(
      usuario,
      participacoes,
      programa,
    );
    const ciclo = participacao
      ? await this.programasService.buscarPorCodigo(participacao.programa)
      : null;
    return {
      somenteLeitura: ciclo?.etapaAtual === 'encerramento',
      ...serializarUsuario(usuario),
      iniciais: iniciaisDe(usuario.nome),
      statusCadastro: participacao
        ? CadastroService.statusDoCiclo(participacao)
        : 'aprovado',
      tipoParticipacao:
        participacao?.papel === 'candidato'
          ? 'padrinho'
          : (participacao?.papel ?? 'nenhuma'),
      motivoRejeicao:
        participacao?.status === 'nao_aprovado'
          ? (participacao.respostas?._servidor?.decisao?.justificativa ?? null)
          : null,
      analisadoPor: participacao?.respostas?._servidor?.decisao?.por ?? null,
      analisadoEm: participacao?.respostas?._servidor?.decisao?.em ?? null,
      formularioRespondido:
        participacao?.respostas?._servidor?.formulario ?? null,
      participacao: participacao ? serializarParticipacao(participacao) : null,
      respostas: participacao?.respostas ?? {},
      historico: participacoes
        .filter((p) => p.id !== participacao?.id)
        .map((p) => ({
          id: p.id,
          programa: p.programa,
          papel: p.papel,
          status: p.status,
        })),
    };
  }

  /** Compatibilidade da coordenação: decide a inscrição do ciclo, sem alterar a conta. */
  async aprovar(id: number, coordenador: string, programa?: string) {
    const usuario = await this.usuariosService.buscarPorId(id);
    const participacao = this.participacaoDoCadastro(
      usuario,
      await this.participacoesService.listarPorUsuario(usuario.email),
      programa,
    );
    if (!participacao)
      throw new BadRequestException(
        'Conta sem candidatura. Selecione uma participação.',
      );
    const periodo = Number(participacao.respostas?.periodo);
    if (participacao.papel === 'candidato') {
      if (Number.isInteger(periodo) && periodo < 2) {
        throw new BadRequestException(
          'Não é possível aprovar: padrinhos precisam estar a partir do 2º período.',
        );
      }
      await this.avaliarRequisitosPadrinho(
        participacao.programa,
        participacao.respostas ?? {},
      );
    } else if (participacao.papel === 'apadrinhado') {
      if (Number.isInteger(periodo) && periodo !== 1) {
        throw new BadRequestException(
          'Não é possível aprovar: apadrinhados precisam estar no 1º período.',
        );
      }
      if (
        participacao.respostas?.declaraPrimeiroPeriodo !== true &&
        periodo !== 1
      ) {
        throw new BadRequestException(
          'Não é possível aprovar sem declaração de 1º período.',
        );
      }
    }
    await this.participacoesService.aprovarCandidatura(
      participacao.id,
      coordenador,
    );
    return this.detalhar(id, participacao.programa);
  }

  async rejeitar(
    id: number,
    motivo: string | undefined,
    coordenador: string,
    programa?: string,
  ) {
    const justificativa = typeof motivo === 'string' ? motivo.trim() : '';
    if (!justificativa) {
      throw new BadRequestException(
        'Justificativa de rejeição obrigatória (até 1000 caracteres).',
      );
    }
    const usuario = await this.usuariosService.buscarPorId(id);
    const participacao = this.participacaoDoCadastro(
      usuario,
      await this.participacoesService.listarPorUsuario(usuario.email),
      programa,
    );
    if (!participacao)
      throw new BadRequestException(
        'Conta sem candidatura. Selecione uma participação.',
      );
    await this.participacoesService.rejeitarCandidaturaPorId(
      participacao.id,
      justificativa,
      coordenador,
    );
    return this.detalhar(id, participacao.programa);
  }

  /** Compatibilidade: decisões de ciclo nunca alteram a conta global. */
  async refletirDecisaoDaCandidatura(
    _participacao: ParticipacaoEntity,
    _decisao: 'aprovado' | 'rejeitado',
    _coordenador?: string,
  ) {}

  private participacaoDoCadastro(
    usuario: UsuarioEntity,
    participacoes: ParticipacaoEntity[],
    programa?: string,
  ): ParticipacaoEntity | null {
    const registros = participacoes.filter(
      (p) =>
        p.usuarioId === usuario.email && (!programa || p.programa === programa),
    );
    if (registros.length > 1)
      throw new BadRequestException(
        'Mais de uma participação: informe o programa ou decida pelo ID da participação.',
      );
    return registros[0] ?? null;
  }

  private validarFiltroStatus(status?: string): StatusCadastro | undefined {
    const valor = status?.trim();
    if (!valor) return undefined;
    if (valor === 'pendente' || valor === 'aprovado' || valor === 'rejeitado') {
      return valor;
    }
    throw new BadRequestException(
      'Status inválido: use pendente, aprovado ou rejeitado.',
    );
  }
}
