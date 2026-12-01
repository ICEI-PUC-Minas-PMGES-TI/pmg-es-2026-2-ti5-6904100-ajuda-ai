import 'package:flutter/material.dart';

import '../models/notificacao.dart';
import '../models/situacao_participacao.dart';
import '../services/lojinha_api.dart';
import '../services/encontros_api.dart';
import '../services/notificacoes_api.dart';
import '../sessao_usuario.dart';
import '../status_participacao.dart';
import '../tela_conquistas.dart';
import '../tela_encontro_detalhe.dart';
import '../tela_padrinho_definido.dart';
import '../tela_resgates.dart';
import '../tela_historico.dart';
import '../tela_missoes.dart';
import '../tela_status_candidatura.dart';
import '../theme/colors.dart';
import 'app_bottom_navigation.dart';
import 'navegacao_app.dart';

/// Notificações usadas quando a API de avisos não responde.
const avisosOffline = [
  Aviso(
    titulo: 'Cadastro recebido',
    descricao:
        'Seu cadastro foi registrado. Avisaremos por aqui quando o seu '
        'padrinho for definido.',
  ),
  Aviso(
    titulo: 'Materiais de apoio',
    descricao: 'Consulte o guia do calouro no feed do campus.',
  ),
];

String? caminhoDaNotificacao(String? link) {
  if (link == null ||
      !link.startsWith('/') ||
      link.startsWith('//') ||
      RegExp(r'[\\\s]').hasMatch(link)) {
    return null;
  }
  try {
    final uri = Uri.tryParse(link);
    if (uri == null || uri.hasScheme || uri.hasAuthority || uri.hasFragment) {
      return null;
    }
    final ciclos = uri.queryParametersAll['ciclo'];
    if (ciclos != null &&
        (ciclos.length != 1 ||
            !RegExp(r'^\d{4}/[12]$').hasMatch(ciclos.single))) {
      return null;
    }
    return uri.path;
  } on FormatException {
    return null;
  }
}

String? encontroDaNotificacao(String? link) {
  final caminho = caminhoDaNotificacao(link);
  return caminho == null
      ? null
      : RegExp(r'^/encontros/([0-9a-f-]{36})$').firstMatch(caminho)?.group(1);
}

String? cicloDaNotificacao(String? link) => caminhoDaNotificacao(link) == null
    ? null
    : Uri.tryParse(link!)?.queryParameters['ciclo'];

const _statusDeApadrinhado = {
  StatusParticipacao.apadrinhadoPendente,
  StatusParticipacao.apadrinhadoRejeitado,
  StatusParticipacao.apadrinhadoAguardandoMatch,
  StatusParticipacao.apadrinhadoAtivo,
};

/// Aba do app para o link da notificação. `/dupla` cai no Início, onde o
/// padrinho vê os apadrinhados; o apadrinhado abre a tela do padrinho.
AppDestination? abaDaNotificacao(String? link) =>
    switch (caminhoDaNotificacao(link)) {
      '/missoes' => AppDestination.missoes,
      '/perfil' => AppDestination.perfil,
      '/dupla' => AppDestination.inicio,
      _ => null,
    };

class _Notificacao {
  const _Notificacao({
    required this.aviso,
    this.icone = Icons.campaign_outlined,
    this.destaque = false,
    this.vinculo = false,
    this.onTap,
  });

  final Aviso aviso;
  final IconData icone;
  final bool destaque;

  /// Cartão local do padrinho definido; some quando o aviso da API chega.
  final bool vinculo;
  final VoidCallback? onTap;
}

/// Abre o painel de notificações (bottom sheet) para o [publico]
/// (`apadrinhados` ou `padrinhos`) usando `GET /avisos`.
Future<void> mostrarNotificacoes(
  BuildContext context, {
  String publico = 'apadrinhados',
}) {
  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    backgroundColor: Colors.white,
    builder: (_) => _PainelNotificacoes(publico: publico, contextoPai: context),
  );
}

class _PainelNotificacoes extends StatefulWidget {
  const _PainelNotificacoes({required this.publico, required this.contextoPai});

  final String publico;
  final BuildContext contextoPai;

  @override
  State<_PainelNotificacoes> createState() => _PainelNotificacoesState();
}

class _PainelNotificacoesState extends State<_PainelNotificacoes> {
  late final Future<List<_Notificacao>> _carregamento = Future(_carregar);
  bool _offline = false;
  String? _erroDestino;

  @override
  void initState() {
    super.initState();
    Future.microtask(CentralNotificacoes.atual.atualizar);
  }

  Future<List<_Notificacao>> _carregar() async {
    final sessao = SessaoUsuario.atual;
    await sessao.sincronizarSituacao();
    List<Aviso> avisos;
    try {
      avisos = await sessao.participacoesApi.avisos(widget.publico);
    } catch (_) {
      _offline = true;
      avisos = avisosOffline;
    }

    final padrinho = sessao.padrinho;
    return [
      if (sessao.status == StatusParticipacao.apadrinhadoAtivo)
        _Notificacao(
          aviso: Aviso(
            titulo: 'Seu padrinho foi definido!',
            descricao: padrinho == null
                ? 'Toque para conhecer seu padrinho.'
                : '${padrinho.nome} é o seu padrinho'
                      '${sessao.grupo == null ? '' : ' no ${sessao.grupo}'}. '
                      'Toque para conhecer.',
          ),
          icone: Icons.handshake_outlined,
          destaque: true,
          vinculo: true,
          onTap: _abrirPadrinho,
        ),
      for (final aviso in avisos) _Notificacao(aviso: aviso),
    ];
  }

  Future<void> _abrir(Notificacao notificacao) async {
    CentralNotificacoes.atual.marcarLida(notificacao.id);
    final pai = widget.contextoPai;
    final sessao = SessaoUsuario.atual;
    final token = sessao.accessToken;
    if (token == null) return;
    final caminho = caminhoDaNotificacao(notificacao.link);
    setState(() => _erroDestino = null);
    void indisponivel(String texto) {
      if (mounted) setState(() => _erroDestino = texto);
    }

    if (caminho == null) {
      indisponivel(
        'Este aviso não tem um destino disponível. Consulte a coordenação.',
      );
      return;
    }
    final encontroId = encontroDaNotificacao(notificacao.link);
    var ciclo = cicloDaNotificacao(notificacao.link);
    if (encontroId != null) {
      try {
        final encontro = await EncontrosApi().detalhe(token, encontroId);
        if (!mounted || token != sessao.accessToken) return;
        if (ciclo != null && ciclo != encontro.programa) {
          indisponivel('O encontro não pertence ao programa deste aviso.');
          return;
        }
        ciclo = encontro.programa;
      } catch (_) {
        indisponivel('Encontro indisponível para sua conta.');
        return;
      }
    }
    if (ciclo != null &&
        ciclo != sessao.programaAtual &&
        !sessao.programas.any((p) => p['codigo'] == ciclo)) {
      indisponivel(
        'O programa deste aviso não está disponível para sua conta. Consulte o histórico.',
      );
      return;
    }
    if (ciclo != null &&
        ciclo != sessao.programaAtual &&
        sessao.programas.any((p) => p['codigo'] == ciclo)) {
      try {
        await sessao.selecionarPrograma(ciclo);
      } on Exception {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                'Não foi possível abrir o ciclo $ciclo. Tente de novo.',
              ),
            ),
          );
        }
        return;
      }
      if (!mounted || sessao.accessToken != token) return;
    }
    if (!mounted || sessao.accessToken != token) return;
    if (encontroId != null) {
      Navigator.of(context).pop();
      if (pai.mounted) {
        Navigator.of(pai).push(
          MaterialPageRoute<void>(
            builder: (_) => TelaEncontroDetalhe(id: encontroId),
          ),
        );
      }
      return;
    }
    if (ciclo == null && (caminho == '/candidatura' || caminho == '/dupla')) {
      Navigator.of(context).pop();
      if (pai.mounted) {
        Navigator.of(pai).push(
          MaterialPageRoute<void>(
            builder: (_) => const HistoricoParticipacaoPage(),
          ),
        );
      }
      return;
    }
    final missaoId = RegExp(r'^/missoes/([0-9a-fA-F-]{36})$')
        .firstMatch(caminho)
        ?.group(1);
    if (missaoId != null) {
      Navigator.of(context).pop();
      if (pai.mounted) {
        Navigator.of(pai).push(
          MaterialPageRoute<void>(
            builder: (_) => MissoesPage(
              missaoInicialId: missaoId,
              cicloNotificacao: ciclo ?? sessao.programaAtual,
            ),
          ),
        );
      }
      return;
    }
    if (caminho == '/dupla' &&
        sessao.status == StatusParticipacao.apadrinhadoAtivo) {
      _abrirPadrinho();
      return;
    }
    final papel = sessao.registro?['papel'];
    final apadrinhado = papel == null
        ? _statusDeApadrinhado.contains(sessao.status)
        : papel == 'apadrinhado';
    if (caminho == '/candidatura' && !apadrinhado) {
      Navigator.of(context).pop();
      if (pai.mounted) {
        Navigator.of(pai).push(
          MaterialPageRoute(builder: (_) => const StatusCandidaturaPage()),
        );
      }
      return;
    }
    final aba = caminho == '/candidatura'
        ? AppDestination.perfil
        : abaDaNotificacao(notificacao.link);
    if (aba != null && sessao.destinos.contains(aba)) {
      Navigator.of(context).pop();
      if (pai.mounted) {
        navegarDestino(
          pai,
          aba,
          atual: AppShell.of(pai)?.atual ?? AppDestination.inicio,
        );
      }
      return;
    }
    if (caminho == '/conquistas') {
      Navigator.of(context).pop();
      if (pai.mounted) {
        Navigator.of(pai)
            .push(MaterialPageRoute(builder: (_) => const TelaConquistas()));
      }
      return;
    }
    final resgateId = RegExp(r'^/lojinha/resgates/([0-9a-fA-F-]{36})$')
        .firstMatch(caminho)
        ?.group(1);
    if (resgateId != null) {
      Map<String, dynamic> resgate;
      try {
        resgate = await LojinhaApi().comprovante(token, resgateId);
      } catch (_) {
        indisponivel('Resgate indisponível para sua conta.');
        return;
      }
      if (!mounted || sessao.accessToken != token) return;
      final programaDoResgate = resgate['programa'] as String?;
      if (ciclo != null &&
          programaDoResgate != null &&
          ciclo != programaDoResgate) {
        indisponivel('O resgate não pertence ao programa deste aviso.');
        return;
      }
      if (programaDoResgate != null &&
          programaDoResgate != sessao.programaAtual) {
        if (!sessao.programas.any((p) => p['codigo'] == programaDoResgate)) {
          indisponivel(
            'O programa do resgate não está disponível. Consulte seu histórico.',
          );
          return;
        }
        try {
          await sessao.selecionarPrograma(programaDoResgate);
        } catch (_) {
          indisponivel('Não foi possível abrir o programa do resgate.');
          return;
        }
        if (!mounted || sessao.accessToken != token) return;
      }
      Navigator.of(context).pop();
      if (pai.mounted) {
        Navigator.of(pai).push(
          MaterialPageRoute(builder: (_) => TelaComprovante(resgate: resgate)),
        );
      }
      return;
    }
    indisponivel(
      'Este registro está indisponível para sua participação. Consulte o histórico ou a coordenação.',
    );
  }

  void _abrirPadrinho() {
    Navigator.of(context).pop();
    Navigator.of(widget.contextoPai)
        .push(MaterialPageRoute(builder: (_) => const PadrinhoDefinidoPage()));
  }

  String _data(DateTime data) =>
      '${data.day.toString().padLeft(2, '0')}/'
      '${data.month.toString().padLeft(2, '0')}/${data.year}';

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.75,
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (_erroDestino != null)
                Semantics(
                  liveRegion: true,
                  child: Text(
                    _erroDestino!,
                    style: const TextStyle(color: Colors.red),
                  ),
                ),
              ValueListenableBuilder<Notificacoes>(
                valueListenable: CentralNotificacoes.atual.estado,
                builder: (context, dados, _) => Row(
                  children: [
                    const Expanded(
                      child: Text(
                        'Notificações',
                        style: TextStyle(
                          color: AppColors.ink,
                          fontSize: 20,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                    if (dados.naoLidas > 0)
                      TextButton(
                        key: const Key('notificacoes-marcar-todas'),
                        onPressed: CentralNotificacoes.atual.marcarTodas,
                        child: const Text(
                          'Marcar todas como lidas',
                          style: TextStyle(
                            fontFamily: 'Inter',
                            color: AppColors.primary,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 10),
              Flexible(
                child: FutureBuilder<List<_Notificacao>>(
                  future: _carregamento,
                  builder: (context, snapshot) {
                    if (!snapshot.hasData) {
                      return const Padding(
                        padding: EdgeInsets.all(32),
                        child: Center(
                          child: CircularProgressIndicator(
                            color: AppColors.primary,
                          ),
                        ),
                      );
                    }
                    final itens = snapshot.data!;
                    return ListView(
                      shrinkWrap: true,
                      children: [
                        ValueListenableBuilder<Notificacoes>(
                          valueListenable: CentralNotificacoes.atual.estado,
                          builder: (context, dados, _) => Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              for (final n in dados.itens)
                                _ItemNotificacao(
                                  notificacao: n,
                                  onTap: () => _abrir(n),
                                ),
                              if (dados.temMais)
                                TextButton(
                                  key: const Key('notificacoes-carregar-mais'),
                                  onPressed:
                                      CentralNotificacoes.atual.carregarMais,
                                  child: const Text(
                                    'Ver notificações anteriores',
                                    style: TextStyle(
                                      fontFamily: 'Inter',
                                      color: AppColors.primary,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ),
                              if (dados.itens.isEmpty && itens.isEmpty)
                                const Padding(
                                  key: Key('notificacoes-vazio'),
                                  padding: EdgeInsets.symmetric(vertical: 24),
                                  child: Text(
                                    'Nenhuma notificação por enquanto.',
                                    style: TextStyle(color: AppColors.muted),
                                  ),
                                ),
                            ],
                          ),
                        ),
                        if (_offline)
                          const Padding(
                            padding: EdgeInsets.only(bottom: 8),
                            child: Text(
                              'Sem conexão: mostrando avisos salvos.',
                              style: TextStyle(
                                fontFamily: 'Inter',
                                color: AppColors.muted,
                                fontSize: 12,
                              ),
                            ),
                          ),
                        ValueListenableBuilder<Notificacoes>(
                          valueListenable: CentralNotificacoes.atual.estado,
                          builder: (context, dados, _) {
                            // O aviso do vínculo já veio da API: não repete o cartão local.
                            final temVinculo = dados.itens.any(
                              (n) => n.tipo == 'VINCULO_CONFIRMADO',
                            );
                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                for (final item in itens)
                                  if (!(item.vinculo && temVinculo))
                                    Padding(
                                      padding: const EdgeInsets.only(bottom: 8),
                                      child: Material(
                                        color: item.destaque
                                            ? AppAccents.successBg
                                            : AppAccents.cardBg,
                                        clipBehavior: Clip.antiAlias,
                                        shape: RoundedRectangleBorder(
                                          borderRadius: BorderRadius.circular(
                                            12,
                                          ),
                                          side: BorderSide(
                                            color: item.destaque
                                                ? AppAccents.success.withValues(
                                                    alpha: 0.3,
                                                  )
                                                : AppAccents.cardBorder,
                                          ),
                                        ),
                                        child: ListTile(
                                          onTap: item.onTap,
                                          leading: Icon(
                                            item.icone,
                                            color: item.destaque
                                                ? AppAccents.success
                                                : AppColors.primary,
                                          ),
                                          title: Text(
                                            item.aviso.titulo,
                                            style: const TextStyle(
                                              fontFamily: 'Inter',
                                              color: AppColors.ink,
                                              fontSize: 14,
                                              fontWeight: FontWeight.w700,
                                            ),
                                          ),
                                          subtitle: Text(
                                            [
                                              item.aviso.descricao,
                                              if (item.aviso.data != null)
                                                _data(item.aviso.data!),
                                            ].join('\n'),
                                            style: const TextStyle(
                                              fontFamily: 'Inter',
                                              color: AppColors.muted,
                                              fontSize: 12,
                                              height: 1.35,
                                            ),
                                          ),
                                          trailing: item.onTap == null
                                              ? null
                                              : const Icon(
                                                  Icons.chevron_right,
                                                  color: AppColors.muted,
                                                ),
                                        ),
                                      ),
                                    ),
                              ],
                            );
                          },
                        ),
                      ],
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ItemNotificacao extends StatelessWidget {
  const _ItemNotificacao({required this.notificacao, required this.onTap});

  final Notificacao notificacao;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final (icone, fundo, cor) = switch (notificacao.tipo) {
      'MISSAO_NOVA' => (
        Icons.hexagon_outlined,
        AppAccents.tileLilas,
        AppColors.primary,
      ),
      'NIVEL_SUBIU' => (
        Icons.emoji_events_outlined,
        AppAccents.tileVerde,
        AppAccents.iconeVerde,
      ),
      'CONQUISTA_DESBLOQUEADA' => (
        Icons.military_tech_outlined,
        AppAccents.tileLilas,
        AppColors.primary,
      ),
      'RESGATE_ENTREGUE' => (
        Icons.card_giftcard_rounded,
        AppAccents.tileLaranja,
        AppAccents.iconeLaranja,
      ),
      'RESGATE_CANCELADO' => (
        Icons.undo_rounded,
        AppAccents.tileLaranja,
        AppAccents.iconeLaranja,
      ),
      'CANDIDATURA_APROVADA' => (
        Icons.verified_outlined,
        AppAccents.tileVerde,
        AppAccents.iconeVerde,
      ),
      'CANDIDATURA_NAO_APROVADA' => (
        Icons.info_outline_rounded,
        AppAccents.tileAzul,
        AppAccents.iconeAzul,
      ),
      'VINCULO_CONFIRMADO' => (
        Icons.handshake_outlined,
        AppAccents.tileVerde,
        AppAccents.iconeVerde,
      ),
      'CONVITE_ENCONTRO' || 'ENCONTRO_ALTERADO' || 'ENCONTRO_CANCELADO' => (
        Icons.event_outlined,
        AppAccents.tileAzul,
        AppAccents.iconeAzul,
      ),
      _ => (
        Icons.notifications_none_rounded,
        AppAccents.tileAzul,
        AppAccents.iconeAzul,
      ),
    };
    final naoLida = !notificacao.lida;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: naoLida ? AppColors.lavender : Colors.white,
        borderRadius: BorderRadius.circular(16),
        child: InkWell(
          key: Key('notificacao-${notificacao.id}'),
          onTap: onTap,
          borderRadius: BorderRadius.circular(16),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    color: fundo,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Icon(icone, color: cor),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        notificacao.titulo,
                        style: const TextStyle(
                          fontFamily: 'Inter',
                          color: AppColors.ink,
                          fontSize: 14.5,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        notificacao.mensagem,
                        style: const TextStyle(
                          fontFamily: 'Inter',
                          color: AppColors.muted,
                          fontSize: 13,
                          height: 1.35,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        tempoRelativo(notificacao.criadoEm),
                        style: const TextStyle(
                          fontFamily: 'Inter',
                          color: AppColors.muted,
                          fontSize: 12,
                        ),
                      ),
                    ],
                  ),
                ),
                if (naoLida)
                  Semantics(
                    label: 'Não lida',
                    child: Container(
                      key: Key('notificacao-nao-lida-${notificacao.id}'),
                      width: 8,
                      height: 8,
                      margin: const EdgeInsets.only(top: 6, left: 8),
                      decoration: const BoxDecoration(
                        color: AppColors.primary,
                        shape: BoxShape.circle,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
