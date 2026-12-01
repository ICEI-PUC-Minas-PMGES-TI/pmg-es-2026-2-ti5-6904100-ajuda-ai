import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import 'services/chat_api.dart';
import 'services/galeria.dart';
import 'services/api_config.dart';
import 'tela_info_conversa.dart';
import 'theme/colors.dart';
import 'widgets/avatar_usuario.dart';
import 'widgets/chat_visual.dart';
import 'widgets/visualizador_imagens_chat.dart';

class TelaConversas extends StatefulWidget {
  const TelaConversas({
    super.key,
    required this.api,
    required this.programa,
    this.focoEmail,
    this.focoVinculo,
    this.focoGrupo,
    this.mudancasSessao,
    this.escopoValido,
  });
  final ChatApi api;
  final String programa;
  final String? focoEmail;
  final int? focoVinculo, focoGrupo;
  final Listenable? mudancasSessao;
  final bool Function()? escopoValido;
  @override
  State<TelaConversas> createState() => _TelaConversasState();
}

class _TelaConversasState extends State<TelaConversas>
    with WidgetsBindingObserver {
  List<Map<String, dynamic>> _conversas = [];
  String? _erro;
  bool _carregando = true,
      _resumed = true,
      _bloqueada = false,
      _abriuFoco = false;
  int _pedido = 0;
  Timer? _timer;
  bool get _valida => !_bloqueada && (widget.escopoValido?.call() ?? true);
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    widget.mudancasSessao?.addListener(_sessao);
    _carregar();
    _timer = Timer.periodic(const Duration(seconds: 10), (_) {
      if (_resumed && (ModalRoute.of(context)?.isCurrent ?? true)) _carregar();
    });
  }

  @override
  void didUpdateWidget(covariant TelaConversas oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.mudancasSessao != widget.mudancasSessao) {
      oldWidget.mudancasSessao?.removeListener(_sessao);
      widget.mudancasSessao?.addListener(_sessao);
    }
    if (oldWidget.programa != widget.programa || oldWidget.api != widget.api) {
      _pedido++;
      _conversas = [];
      _abriuFoco = false;
      _bloqueada = false;
      _carregar();
    }
  }

  void _sessao() {
    if (!_valida && mounted) {
      _bloqueada = true;
      _pedido++;
      setState(() {
        _conversas = [];
        _carregando = false;
        _erro = 'A conta ou o ciclo mudou. Abra as conversas novamente.';
      });
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _resumed = state == AppLifecycleState.resumed;
    if (_resumed && (ModalRoute.of(context)?.isCurrent ?? true)) _carregar();
  }

  @override
  void dispose() {
    _timer?.cancel();
    _pedido++;
    widget.mudancasSessao?.removeListener(_sessao);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  Future<void> _carregar() async {
    if (!_valida) {
      _sessao();
      return;
    }
    final pedido = ++_pedido;
    try {
      final lista = await widget.api.listar(widget.programa);
      if (!mounted || pedido != _pedido || !_valida) return;
      setState(() {
        _conversas = lista;
        _erro = null;
        _carregando = false;
      });
      if (!_abriuFoco &&
          (widget.focoEmail != null ||
              widget.focoVinculo != null ||
              widget.focoGrupo != null)) {
        _abriuFoco = true;
        final alvos = lista.where(
          (c) => widget.focoGrupo != null
              ? c['tipo'] == 'coletivo' && c['grupoId'] == widget.focoGrupo
              : widget.focoVinculo != null
              ? c['tipo'] == 'privado' &&
                    c['matchingVinculoId'] == widget.focoVinculo
              : c['tipo'] == 'privado' &&
                    c['podeEnviar'] == true &&
                    (c['participantes'] as List? ?? []).whereType<Map>().any(
                      (p) => p['email'] == widget.focoEmail,
                    ),
        );
        if (alvos.isNotEmpty) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted && _valida && pedido == _pedido) _abrir(alvos.first);
          });
        }
      }
    } catch (erro) {
      if (mounted && pedido == _pedido) {
        setState(() {
          _erro = '$erro';
          _carregando = false;
          if (erro is ApiException && [401, 403].contains(erro.statusCode)) {
            _conversas = [];
          }
        });
      }
    }
  }

  Future<void> _abrir(Map<String, dynamic> chat) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => TelaConversaChat(
          api: widget.api,
          chat: chat,
          mudancasSessao: widget.mudancasSessao,
          escopoValido: widget.escopoValido,
        ),
      ),
    );
    if (mounted && _valida) await _carregar();
  }

  @override
  Widget build(BuildContext context) => TemaConversa(
    builder: (context, aparencia, p) => Scaffold(
      backgroundColor: p.tela,
      appBar: AppBar(
        backgroundColor: p.superficie,
        surfaceTintColor: p.superficie,
        foregroundColor: p.texto,
        elevation: 0,
        scrolledUnderElevation: 1,
        title: Text(
          'Conversas',
          style: TextStyle(
            color: p.texto,
            fontWeight: FontWeight.w800,
            fontSize: 22,
          ),
        ),
        actions: [
          IconButton(
            onPressed: () => mostrarPersonalizacaoChat(context),
            icon: Icon(Icons.palette_outlined, color: p.destaque),
            tooltip: 'Personalizar conversas',
          ),
          IconButton(
            onPressed: _valida ? _carregar : null,
            icon: Icon(Icons.refresh, color: p.destaque),
            tooltip: 'Atualizar conversas',
          ),
        ],
      ),
      body: SafeArea(
        child: Column(
          children: [
            if (_carregando) const LinearProgressIndicator(minHeight: 2),
            if (_erro != null)
              _AvisoChat(
                icone: Icons.error_outline,
                texto: _erro!,
                cor: const Color(0xFFB42318),
              ),
            if (!_carregando && _conversas.isEmpty)
              Padding(
                padding: const EdgeInsets.fromLTRB(32, 48, 32, 0),
                child: Column(
                  children: [
                    const Icon(
                      Icons.forum_outlined,
                      size: 56,
                      color: Color(0xFFB9A6E8),
                    ),
                    const SizedBox(height: 12),
                    Text(
                      'Suas conversas aparecem após a confirmação de um vínculo.',
                      textAlign: TextAlign.center,
                      style: TextStyle(color: p.textoSecundario, fontSize: 15),
                    ),
                  ],
                ),
              ),
            Expanded(
              child: ListView.separated(
                padding: const EdgeInsets.fromLTRB(12, 12, 12, 24),
                itemCount: _conversas.length,
                separatorBuilder: (_, _) => const SizedBox(height: 8),
                itemBuilder: (_, i) =>
                    _ItemConversa(chat: _conversas[i], onTap: _abrir),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

/// Linha da lista: avatar, nome, prévia da última mensagem, hora e não lidas.
class _ItemConversa extends StatelessWidget {
  const _ItemConversa({required this.chat, required this.onTap});

  final Map<String, dynamic> chat;
  final void Function(Map<String, dynamic>) onTap;

  @override
  Widget build(BuildContext context) {
    final c = chat;
    final ultima = c['ultimaMensagem'];
    final naoLidas = (c['naoLidas'] as num? ?? 0).toInt();
    final grupo = c['tipo'] == 'coletivo';
    final titulo = tituloConversaChat(c);
    final outro = grupo
        ? null
        : (c['participantes'] as List? ?? [])
              .whereType<Map>()
              .where((p) => p['participacaoId'] != c['minhaParticipacaoId'])
              .firstOrNull;
    final minha =
        ultima is Map &&
        ultima['remetenteParticipacaoId'] == c['minhaParticipacaoId'];
    final temImagem = ultima is Map && ultima['temImagem'] == true;
    final p = PaletaChatTema.of(context);
    return Material(
      color: p.superficie,
      borderRadius: BorderRadius.circular(18),
      child: InkWell(
        borderRadius: BorderRadius.circular(18),
        onTap: () => onTap(c),
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(
            children: [
              grupo
                  ? Container(
                      width: 52,
                      height: 52,
                      decoration: BoxDecoration(
                        color: p.etiqueta,
                        shape: BoxShape.circle,
                      ),
                      child: Icon(
                        Icons.groups_rounded,
                        color: p.destaque,
                        size: 28,
                      ),
                    )
                  : AvatarUsuario(
                      iniciais: iniciaisChat(titulo),
                      fotoUrl: outro?['fotoUrl'] as String?,
                      tamanho: 52,
                    ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            titulo,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              color: p.texto,
                              fontSize: 16,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                        if (ultima is Map)
                          Text(
                            quandoChat(ultima['criadaEm']),
                            style: TextStyle(
                              fontSize: 12,
                              color: naoLidas > 0
                                  ? p.destaque
                                  : p.textoSecundario,
                              fontWeight: naoLidas > 0
                                  ? FontWeight.w700
                                  : FontWeight.w400,
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Row(
                      children: [
                        if (minha)
                          Text(
                            'Você: ',
                            style: TextStyle(
                              color: p.destaque,
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        if (temImagem)
                          Padding(
                            padding: const EdgeInsets.only(right: 4),
                            child: Icon(
                              Icons.photo_outlined,
                              size: 16,
                              color: p.textoSecundario,
                            ),
                          ),
                        Expanded(
                          child: Text(
                            ultima is Map
                                ? (temImagem ? 'Foto' : '${ultima['texto']}')
                                : 'Nenhuma mensagem no seu período.',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              color: p.textoSecundario,
                              fontSize: 14,
                            ),
                          ),
                        ),
                        if (naoLidas > 0)
                          Container(
                            margin: const EdgeInsets.only(left: 8),
                            padding: const EdgeInsets.symmetric(
                              horizontal: 7,
                              vertical: 2,
                            ),
                            constraints: const BoxConstraints(minWidth: 22),
                            decoration: BoxDecoration(
                              color: p.destaque,
                              borderRadius: BorderRadius.circular(11),
                            ),
                            child: Text(
                              '$naoLidas',
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                color: p.escuro ? p.tela : Colors.white,
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 6,
                      children: [
                        _Etiqueta(grupo ? 'Grupo' : 'Privado'),
                        _Etiqueta('${c['programa']}'),
                        if (c['podeEnviar'] != true)
                          const _Etiqueta('Histórico'),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Etiqueta extends StatelessWidget {
  const _Etiqueta(this.texto);
  final String texto;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
    decoration: BoxDecoration(
      color: PaletaChatTema.of(context).etiqueta,
      borderRadius: BorderRadius.circular(8),
    ),
    child: Text(
      texto,
      style: TextStyle(
        color: PaletaChatTema.of(context).destaque,
        fontSize: 11,
        fontWeight: FontWeight.w600,
      ),
    ),
  );
}

/// Aviso compacto (erro, bloqueio, envio pendente) acima da conversa.
class _AvisoChat extends StatelessWidget {
  const _AvisoChat({
    required this.icone,
    required this.texto,
    this.cor = AppColors.primary,
    this.acoes = const [],
  });

  final IconData icone;
  final String texto;
  final Color cor;
  final List<Widget> acoes;

  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.fromLTRB(12, 8, 12, 0),
    padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
    decoration: BoxDecoration(
      color: cor.withValues(alpha: 0.08),
      borderRadius: BorderRadius.circular(14),
      border: Border.all(color: cor.withValues(alpha: 0.2)),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icone, size: 18, color: cor),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                texto,
                semanticsLabel: texto,
                style: TextStyle(color: cor, fontSize: 13),
              ),
            ),
          ],
        ),
        if (acoes.isNotEmpty) Wrap(spacing: 4, children: acoes),
      ],
    ),
  );
}

class TelaConversaChat extends StatefulWidget {
  const TelaConversaChat({
    super.key,
    required this.api,
    required this.chat,
    this.mudancasSessao,
    this.escopoValido,
  });
  final ChatApi api;
  final Map<String, dynamic> chat;
  final Listenable? mudancasSessao;
  final bool Function()? escopoValido;
  @override
  State<TelaConversaChat> createState() => _TelaConversaChatState();
}

class _TelaConversaChatState extends State<TelaConversaChat>
    with WidgetsBindingObserver {
  List<Map<String, dynamic>> _mensagens = [];
  late Map<String, dynamic> _acesso;
  final _texto = TextEditingController();
  final _scroll = ScrollController();
  StreamSubscription<Map<String, dynamic>>? _eventos;
  Timer? _reconectar;
  bool _carregando = false,
      _busy = false,
      _repetir = false,
      _temMais = false,
      _enviando = false,
      _incerta = false,
      _bloqueada = false,
      _resumed = true,
      _conectado = false;
  String? _erro, _clientId, _conteudo;
  PlatformFile? _imagemPendente;
  String? _imagemClientId;
  bool _imagemIncerta = false;
  int _tentativas = 0;
  int _versaoAcesso = 0;
  final Set<int> _imagensRenovadas = {};
  final Set<int> _imagensIndisponiveis = {};
  final Map<int, String> _errosRenovacaoImagem = {};
  int get _id => (widget.chat['id'] as num).toInt();
  bool get _valida => !_bloqueada && (widget.escopoValido?.call() ?? true);
  bool _acessoVigente(int versao) =>
      mounted && _valida && versao == _versaoAcesso;
  @override
  void initState() {
    super.initState();
    _acesso = {...widget.chat};
    unawaited(PreferenciasChat.carregar());
    widget.mudancasSessao?.addListener(_sessao);
    WidgetsBinding.instance.addObserver(this);
    _carregar();
  }

  void _sessao() {
    if (!_valida && mounted) {
      _bloqueada = true;
      _parar();
      setState(() {
        _limparHistorico();
        _texto.clear();
        _limparEnviosPendentes();
        _acesso['podeEnviar'] = false;
        _erro = 'A conta ou o ciclo mudou. Abra as conversas novamente.';
      });
    }
  }

  void _parar() {
    _tentativas = 0;
    _conectado = false;
    _reconectar?.cancel();
    _reconectar = null;
    final anterior = _eventos;
    _eventos = null;
    unawaited(anterior?.cancel());
  }

  void _agendarReconexao() {
    if (!mounted ||
        !_valida ||
        !_resumed ||
        _acesso['podeEnviar'] != true ||
        (_reconectar?.isActive ?? false)) {
      return;
    }
    final segundos = const [
      3,
      6,
      12,
      24,
      30,
    ][_tentativas > 4 ? 4 : _tentativas];
    _tentativas++;
    _reconectar = Timer(Duration(seconds: segundos), () {
      _reconectar = null;
      _carregar();
    });
  }

  @override
  void dispose() {
    _parar();
    widget.mudancasSessao?.removeListener(_sessao);
    WidgetsBinding.instance.removeObserver(this);
    _texto.dispose();
    _scroll.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _resumed = state == AppLifecycleState.resumed;
    if (!_resumed) {
      _parar();
    } else if (_valida) {
      _carregar();
    }
  }

  void _falha(Object erro) {
    if (erro is ApiException && [401, 403, 404].contains(erro.statusCode)) {
      _bloqueada = true;
      _limparHistorico();
      _texto.clear();
      _limparEnviosPendentes();
      _acesso['podeEnviar'] = false;
      _parar();
    }
    _erro = '$erro';
  }

  int _recibosRevisao = 0;
  // Avança somente com páginas consultadas, nunca com a resposta do envio.
  int? _ultimaMensagemConsultada;

  void _limparEnviosPendentes() {
    _clientId = null;
    _conteudo = null;
    _incerta = false;
    _imagemPendente = null;
    _imagemClientId = null;
    _imagemIncerta = false;
  }

  void _limparHistorico() {
    _versaoAcesso++;
    _mensagens = [];
    _ultimaMensagemConsultada = null;
    _recibosRevisao = 0;
    _temMais = false;
    _imagensRenovadas.clear();
    _imagensIndisponiveis.clear();
    _errosRenovacaoImagem.clear();
  }

  Future<void> _carregar({bool anteriores = false}) async {
    if (!mounted || !_valida || !_resumed) return;
    if (_busy) {
      _repetir = true;
      return;
    }
    final versao = _versaoAcesso;
    _busy = true;
    setState(() => _carregando = true);
    try {
      final inicial = _ultimaMensagemConsultada == null;
      final antes = anteriores && _mensagens.isNotEmpty
          ? (_mensagens.first['id'] as num).toInt()
          : null;
      int? depois = anteriores ? null : _ultimaMensagemConsultada;
      Map<String, dynamic> pagina;
      do {
        pagina = await widget.api.mensagens(
          _id,
          antesDe: antes,
          depoisDe: depois,
        );
        if (!_acessoVigente(versao)) return;
        final novas = (pagina['mensagens'] as List? ?? [])
            .whereType<Map>()
            .map((m) => Map<String, dynamic>.from(m))
            .toList();
        final proximo = novas.isEmpty ? 0 : (novas.last['id'] as num).toInt();
        if (!anteriores) {
          _ultimaMensagemConsultada = proximo > (_ultimaMensagemConsultada ?? 0)
              ? proximo
              : (_ultimaMensagemConsultada ?? 0);
        }
        setState(() {
          _mensagens = mesclarMensagensChat(_mensagens, novas);
          _acesso = {..._acesso, ...pagina};
          if (inicial || anteriores) _temMais = pagina['temMais'] == true;
          _erro = null;
        });
        if (depois != null && proximo > depois) {
          depois = proximo;
        } else {
          break;
        }
      } while (pagina['temMais'] == true &&
          !anteriores &&
          _acessoVigente(versao));
      if (!anteriores && _mensagens.isNotEmpty) {
        final estados = await widget.api.recibos(
          _id,
          _recibosRevisao,
          (_mensagens.last['id'] as num).toInt(),
        );
        if (!_acessoVigente(versao)) return;
        final conhecidas = _mensagens.map((m) => m['id']).toSet();
        final recibos = (estados['recibos'] as List? ?? [])
            .whereType<Map>()
            .where((r) => conhecidas.contains(r['id']))
            .map((r) => Map<String, dynamic>.from(r))
            .toList();
        setState(() {
          _mensagens = mesclarMensagensChat(_mensagens, recibos);
          _recibosRevisao =
              (estados['recibosRevisao'] as num?)?.toInt() ?? _recibosRevisao;
          _acesso = {..._acesso, ...estados};
        });
      }
      if (_acesso['podeEnviar'] == true && _resumed && _eventos == null) {
        _conectar();
      }
      if (_acesso['podeEnviar'] != true) _parar();
      if (inicial) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && _scroll.hasClients) {
            _scroll.jumpTo(_scroll.position.maxScrollExtent);
          }
        });
      }
    } catch (erro) {
      if (_acessoVigente(versao)) {
        setState(() => _falha(erro));
        // Com o SSE aberto, heartbeats não trazem a mudança perdida: a
        // consulta que falhou é repetida com o mesmo backoff da reconexão.
        _agendarReconexao();
      }
    } finally {
      _busy = false;
      if (mounted) {
        setState(() => _carregando = false);
        if (_repetir) {
          _repetir = false;
          scheduleMicrotask(_carregar);
        }
      }
    }
  }

  void _conectar() {
    if (!mounted || !_resumed || !_valida || _acesso['podeEnviar'] != true) {
      return;
    }
    final iniciouEm = DateTime.now();
    _reconectar?.cancel();
    _eventos = widget.api
        .observar(_id)
        .listen(
          (evento) {
            if (!mounted || !_valida) return;
            final tipo = evento['tipo'];
            if (tipo == 'chat.access') {
              final dados = evento['dados'] as Map? ?? {};
              setState(() {
                _acesso['podeEnviar'] = false;
                _acesso['motivoBloqueio'] =
                    dados['motivoBloqueio'] ??
                    'Acesso alterado. Atualize suas conversas.';
                _bloqueada = dados['revogado'] == true;
                _limparHistorico();
                _limparEnviosPendentes();
                if (_bloqueada) _texto.clear();
              });
              _parar();
              if (!_bloqueada) _carregar();
            } else if (tipo == 'chat.ready' || tipo == 'chat.changed') {
              if (DateTime.now().difference(iniciouEm) >=
                  const Duration(seconds: 30)) {
                _tentativas = 0;
              }
              setState(() => _conectado = true);
              _carregar();
            } else if (tipo == 'chat.heartbeat') {
              if (DateTime.now().difference(iniciouEm) >=
                  const Duration(seconds: 30)) {
                _tentativas = 0;
              }
              setState(() => _conectado = true);
            }
          },
          onError: (Object erro) {
            if (mounted && _valida) {
              setState(() {
                _conectado = false;
                _falha(erro);
              });
            }
          },
          onDone: () {
            _eventos = null;
            if (DateTime.now().difference(iniciouEm) >=
                const Duration(seconds: 30)) {
              _tentativas = 0;
            }
            if (mounted &&
                _valida &&
                _resumed &&
                _acesso['podeEnviar'] == true) {
              setState(() => _conectado = false);
              _agendarReconexao();
            }
          },
          cancelOnError: false,
        );
  }

  Future<void> _enviar() async {
    if (_enviando ||
        !_valida ||
        _acesso['podeEnviar'] != true ||
        _texto.text.trim().isEmpty) {
      return;
    }
    final versao = _versaoAcesso;
    _clientId ??= novoIdMensagemChat();
    _conteudo ??= _texto.text.trim();
    setState(() {
      _enviando = true;
      _erro = null;
    });
    try {
      final mensagem = await widget.api.enviar(_id, _conteudo!, _clientId!);
      if (!_acessoVigente(versao)) return;
      setState(() {
        _mensagens = mesclarMensagensChat(_mensagens, [mensagem]);
        _texto.clear();
        _clientId = null;
        _conteudo = null;
        _incerta = false;
      });
      await _carregar();
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _scroll.hasClients) {
          _scroll.jumpTo(_scroll.position.maxScrollExtent);
        }
      });
    } catch (erro) {
      if (_acessoVigente(versao)) {
        setState(() {
          _incerta = true;
          _falha(erro);
        });
        if (erro is ApiException && erro.statusCode == 409) await _carregar();
      }
    } finally {
      if (mounted) setState(() => _enviando = false);
    }
  }

  void _descartarImagemPendente() {
    if (_enviando) return;
    setState(() {
      _imagemPendente = null;
      _imagemClientId = null;
      _imagemIncerta = false;
      _erro = null;
    });
  }

  static const _tamanhoMaximoImagem = 5 * 1024 * 1024;

  Future<void> _escolherImagem() async {
    if (_enviando || !_valida || _acesso['podeEnviar'] != true) return;
    // Uma imagem pendente pode ser reenviada ou descartada pelo aviso acima
    // da conversa; escolher outra substitui a pendente por um novo envio.
    final versao = _versaoAcesso;
    const invalida = 'Escolha uma imagem PNG, JPEG ou WebP de até 5 MB.';
    final ImagemEscolhida? escolhida;
    try {
      // Galeria do aparelho; a leitura para no limite, sem carregar o excesso.
      escolhida = await escolherImagemDaGaleria(
        limiteBytes: _tamanhoMaximoImagem,
      );
    } on ImagemGrandeDemaisException {
      if (_acessoVigente(versao)) setState(() => _erro = invalida);
      return;
    } catch (erro) {
      if (_acessoVigente(versao)) setState(() => _erro = '$erro');
      return;
    }
    if (escolhida == null || !_acessoVigente(versao)) return;
    final bytes = escolhida.bytes;
    if (!imagemPngJpegOuWebp(bytes)) {
      setState(() => _erro = invalida);
      return;
    }
    final arquivo = PlatformFile(
      name: escolhida.nome,
      size: bytes.length,
      bytes: bytes,
    );
    setState(() {
      _imagemPendente = arquivo;
      _imagemClientId = novoIdMensagemChat();
      _imagemIncerta = false;
    });
    await _enviarImagem();
  }

  Future<void> _enviarImagem() async {
    final arquivo = _imagemPendente;
    final clientId = _imagemClientId;
    final bytes = arquivo?.bytes;
    if (_enviando ||
        !_valida ||
        _acesso['podeEnviar'] != true ||
        arquivo == null ||
        clientId == null ||
        bytes == null) {
      return;
    }
    final versao = _versaoAcesso;
    setState(() {
      _enviando = true;
      _erro = null;
    });
    try {
      final mensagem = await widget.api.enviarImagem(
        _id,
        bytes,
        arquivo.name,
        clientId,
      );
      if (!_acessoVigente(versao)) return;
      setState(() {
        _mensagens = mesclarMensagensChat(_mensagens, [mensagem]);
        _imagemPendente = null;
        _imagemClientId = null;
        _imagemIncerta = false;
      });
      await _carregar();
    } catch (erro) {
      if (_acessoVigente(versao)) {
        setState(() {
          _imagemIncerta = true;
          _falha(erro);
          if (erro is ApiException &&
              [400, 409, 410].contains(erro.statusCode)) {
            _imagemPendente = null;
            _imagemClientId = null;
            _imagemIncerta = false;
          }
          if (erro is ApiException && erro.motivo == 'chat-access-blocked') {
            _acesso['podeEnviar'] = false;
          }
        });
        if (erro is ApiException && erro.statusCode == 409) {
          await _carregar();
        }
      }
    } finally {
      if (mounted) setState(() => _enviando = false);
    }
  }

  Future<void> _renovarImagem(Map<String, dynamic> mensagem) async {
    final versao = _versaoAcesso;
    final id = (mensagem['id'] as num).toInt();
    _errosRenovacaoImagem.remove(id);
    try {
      final imagem = await widget.api.renovarImagem(_id, id);
      if (!_acessoVigente(versao)) return;
      final indice = _mensagens.indexWhere((m) => m['id'] == id);
      if (indice < 0) return;
      setState(() {
        _mensagens[indice] = {..._mensagens[indice], ...imagem};
        _imagensIndisponiveis.remove(id);
        _errosRenovacaoImagem.remove(id);
      });
    } catch (erro) {
      if (_acessoVigente(versao)) {
        setState(() {
          if (erro is ApiException && [404, 410].contains(erro.statusCode)) {
            _imagensIndisponiveis.add(id);
          } else {
            _errosRenovacaoImagem[id] = '$erro';
          }
        });
      }
    }
  }

  void _tentarRenovarImagem(Map<String, dynamic> mensagem) {
    _imagensRenovadas.remove((mensagem['id'] as num).toInt());
    unawaited(_renovarImagem(mensagem));
  }

  @override
  Widget build(BuildContext context) {
    final meus =
        (_acesso['minhasParticipacoesIds'] as List? ??
        [_acesso['minhaParticipacaoId']]);
    final grupo = widget.chat['tipo'] == 'coletivo';
    final titulo = _valida ? tituloConversaChat(widget.chat) : 'Conversas';
    final outro = grupo
        ? null
        : (widget.chat['participantes'] as List? ?? [])
              .whereType<Map>()
              .where(
                (p) =>
                    p['participacaoId'] != widget.chat['minhaParticipacaoId'],
              )
              .firstOrNull;
    final podeEnviar = _valida && _acesso['podeEnviar'] == true;
    return TemaConversa(
      builder: (context, aparencia, p) => Scaffold(
        backgroundColor: p.superficie,
        appBar: AppBar(
          backgroundColor: p.superficie,
          surfaceTintColor: p.superficie,
          foregroundColor: p.texto,
          elevation: 0,
          scrolledUnderElevation: 1,
          titleSpacing: 0,
          title: InkWell(
            onTap: _valida ? _abrirInfo : null,
            borderRadius: BorderRadius.circular(12),
            child: Row(
              children: [
                grupo
                    ? Container(
                        width: 40,
                        height: 40,
                        decoration: BoxDecoration(
                          color: p.etiqueta,
                          shape: BoxShape.circle,
                        ),
                        child: Icon(Icons.groups_rounded, color: p.destaque),
                      )
                    : AvatarUsuario(
                        iniciais: iniciaisChat(titulo),
                        fotoUrl: outro?['fotoUrl'] as String?,
                        tamanho: 40,
                      ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        titulo,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: p.texto,
                          fontSize: 17,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Row(
                        children: [
                          if (_acesso['podeEnviar'] == true)
                            Container(
                              width: 8,
                              height: 8,
                              margin: const EdgeInsets.only(right: 5),
                              decoration: BoxDecoration(
                                color: _conectado
                                    ? const Color(0xFF15803D)
                                    : const Color(0xFFF59E0B),
                                shape: BoxShape.circle,
                              ),
                            ),
                          Flexible(
                            child: Text(
                              _acesso['podeEnviar'] == true
                                  ? (_conectado
                                        ? 'Atualização conectada'
                                        : 'Reconectando à conversa…')
                                  : 'Histórico',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                color: p.textoSecundario,
                                fontSize: 12,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          actions: [
            IconButton(
              onPressed: () => mostrarPersonalizacaoChat(context),
              icon: Icon(Icons.palette_outlined, color: p.destaque),
              tooltip: 'Personalizar conversa',
            ),
            PopupMenuButton<String>(
              icon: Icon(Icons.more_vert, color: p.destaque),
              tooltip: 'Mais opções',
              color: p.superficie,
              onSelected: (opcao) {
                if (opcao == 'info') _abrirInfo();
                if (opcao == 'atualizar') _carregar();
              },
              itemBuilder: (context) => [
                PopupMenuItem(
                  value: 'info',
                  enabled: _valida,
                  child: Text(
                    grupo ? 'Participantes e mídias' : 'Dados e mídias',
                    style: TextStyle(color: p.texto),
                  ),
                ),
                PopupMenuItem(
                  value: 'atualizar',
                  enabled: _valida,
                  child: Text(
                    'Atualizar conversa',
                    style: TextStyle(color: p.texto),
                  ),
                ),
              ],
            ),
          ],
        ),
        body: SafeArea(
          child: Column(
            children: [
              if (_carregando) const LinearProgressIndicator(minHeight: 2),
              Expanded(
                child: FundoConversa(
                  fundo: aparencia.fundo,
                  escuro: p.escuro,
                  child: Column(
                    children: [
                      if (_acesso['podeEnviar'] != true)
                        _AvisoChat(
                          icone: Icons.lock_outline,
                          texto:
                              '${_acesso['motivoBloqueio'] ?? 'Conversa disponível somente para consulta.'}',
                          cor: p.textoSecundario,
                        ),
                      if (_imagemPendente != null && !_enviando)
                        _AvisoChat(
                          icone: Icons.image_not_supported_outlined,
                          cor: const Color(0xFFB45309),
                          texto: _imagemIncerta
                              ? 'Envio não confirmado: ${_imagemPendente!.name}. '
                                    'Reenviar não duplica a imagem.'
                              : 'Imagem não enviada: ${_imagemPendente!.name}',
                          acoes: [
                            TextButton(
                              onPressed: _acesso['podeEnviar'] == true
                                  ? _enviarImagem
                                  : null,
                              child: const Text('Reenviar imagem'),
                            ),
                            TextButton(
                              onPressed: _descartarImagemPendente,
                              child: const Text('Descartar imagem'),
                            ),
                          ],
                        ),
                      Expanded(
                        child: ListView(
                          controller: _scroll,
                          padding: const EdgeInsets.fromLTRB(12, 12, 12, 12),
                          children: [
                            if (_temMais)
                              Center(
                                child: TextButton.icon(
                                  onPressed: _carregando
                                      ? null
                                      : () => _carregar(anteriores: true),
                                  icon: const Icon(Icons.history, size: 18),
                                  label: const Text('Mensagens anteriores'),
                                ),
                              ),
                            if (!_carregando && _mensagens.isEmpty)
                              Padding(
                                padding: const EdgeInsets.only(top: 48),
                                child: Column(
                                  children: [
                                    const Icon(
                                      Icons.waving_hand_outlined,
                                      size: 44,
                                      color: Color(0xFFB9A6E8),
                                    ),
                                    const SizedBox(height: 10),
                                    Text(
                                      'Nenhuma mensagem no seu período de participação.',
                                      textAlign: TextAlign.center,
                                      style: TextStyle(
                                        color: p.textoSecundario,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            for (var i = 0; i < _mensagens.length; i++) ...[
                              if (_novoDia(i))
                                _SeparadorDia(
                                  diaChat(
                                    dataMensagemChat(
                                      _mensagens[i]['criadaEm'],
                                    )!,
                                  ),
                                ),
                              _bolha(
                                _mensagens[i],
                                minha: meus.contains(
                                  _mensagens[i]['remetenteParticipacaoId'],
                                ),
                                emSequencia:
                                    i > 0 &&
                                    !_novoDia(i) &&
                                    _mensagens[i -
                                            1]['remetenteParticipacaoId'] ==
                                        _mensagens[i]['remetenteParticipacaoId'],
                                grupo: grupo,
                                aparencia: aparencia,
                                paleta: p,
                              ),
                            ],
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              if (_erro != null)
                _AvisoChat(
                  icone: Icons.error_outline,
                  texto: _erro!,
                  cor: const Color(0xFFB42318),
                ),
              if (_incerta)
                const _AvisoChat(
                  icone: Icons.sync_problem,
                  cor: Color(0xFFB45309),
                  texto: 'Uma nova tentativa envia a mesma mensagem, sem duplicá-la.',
                ),
              Container(
                padding: const EdgeInsets.fromLTRB(8, 8, 8, 10),
                decoration: BoxDecoration(
                  color: p.superficie,
                  boxShadow: const [
                    BoxShadow(
                      color: Color(0x12000000),
                      blurRadius: 8,
                      offset: Offset(0, -2),
                    ),
                  ],
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    IconButton(
                      onPressed: podeEnviar && !_enviando
                          ? _escolherImagem
                          : null,
                      icon: const Icon(Icons.add_photo_alternate_outlined),
                      color: p.destaque,
                      tooltip: _imagemPendente != null
                          ? 'Escolher outra imagem'
                          : 'Enviar imagem',
                    ),
                    Expanded(
                      child: TextField(
                        controller: _texto,
                        enabled: podeEnviar && !_enviando && !_incerta,
                        maxLength: 4000,
                        minLines: 1,
                        maxLines: 5,
                        textCapitalization: TextCapitalization.sentences,
                        style: TextStyle(
                          fontSize: aparencia.tamanho.fonte,
                          color: p.texto,
                        ),
                        decoration: InputDecoration(
                          hintText: podeEnviar
                              ? 'Digite uma mensagem'
                              : 'Conversa somente para consulta',
                          counterText: '',
                          hintStyle: TextStyle(color: p.textoSecundario),
                          filled: true,
                          fillColor: p.campo,
                          isDense: true,
                          contentPadding: const EdgeInsets.symmetric(
                            horizontal: 16,
                            vertical: 12,
                          ),
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(24),
                            borderSide: BorderSide.none,
                          ),
                        ),
                        onChanged: (_) => setState(() {}),
                      ),
                    ),
                    const SizedBox(width: 6),
                    IconButton.filled(
                      onPressed:
                          podeEnviar &&
                              !_enviando &&
                              _texto.text.trim().isNotEmpty
                          ? _enviar
                          : null,
                      style: IconButton.styleFrom(
                        backgroundColor: aparencia.corMinha,
                        foregroundColor: Colors.white,
                        disabledBackgroundColor: p.escuro
                            ? const Color(0xFF2E2742)
                            : const Color(0xFFE4DEF2),
                        minimumSize: const Size(46, 46),
                      ),
                      icon: _enviando
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: Colors.white,
                              ),
                            )
                          : const Icon(Icons.send_rounded),
                      tooltip: _incerta
                          ? 'Tentar enviar novamente'
                          : 'Enviar mensagem',
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _abrirInfo() {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => TelaInfoConversa(
          api: widget.api,
          chat: {...widget.chat, ..._acesso},
          mensagensConhecidas: _mensagens,
          meusIds:
              (_acesso['minhasParticipacoesIds'] as List? ??
                      [_acesso['minhaParticipacaoId']])
                  .cast<Object?>(),
        ),
      ),
    );
  }

  /// Abre as fotos carregadas da conversa em tela cheia, a partir de [id].
  void _ampliarImagem(int id) {
    final imagens = _mensagens
        .where((m) => '${m['imagemUrl'] ?? ''}'.isNotEmpty)
        .toList();
    final inicial = imagens.indexWhere((m) => (m['id'] as num).toInt() == id);
    if (inicial < 0) return;
    abrirImagensChat(context, imagens: imagens, inicial: inicial);
  }

  /// A mensagem i começa um dia diferente da anterior.
  bool _novoDia(int i) {
    final data = dataMensagemChat(_mensagens[i]['criadaEm']);
    if (data == null) return false;
    if (i == 0) return true;
    final anterior = dataMensagemChat(_mensagens[i - 1]['criadaEm']);
    return anterior == null || !DateUtils.isSameDay(anterior, data);
  }

  Widget _bolha(
    Map<String, dynamic> m, {
    required bool minha,
    required bool emSequencia,
    required bool grupo,
    required AparenciaChat aparencia,
    required PaletaChat paleta,
  }) {
    final id = (m['id'] as num).toInt();
    final corFundo = minha ? aparencia.corMinha : paleta.bolhaOutro;
    final corTexto = minha ? Colors.white : paleta.texto;
    final corMeta = minha
        ? Colors.white.withValues(alpha: 0.8)
        : paleta.textoSecundario;
    const raio = Radius.circular(18);
    const ponta = Radius.circular(5);
    Widget conteudo;
    if (_imagensIndisponiveis.contains(id)) {
      conteudo = Text(
        'Esta imagem não está mais disponível.',
        style: TextStyle(
          color: corTexto,
          fontStyle: FontStyle.italic,
          fontSize: aparencia.tamanho.fonte,
        ),
      );
    } else if (m['imagemUrl'] case final String imagemUrl
        when imagemUrl.isNotEmpty) {
      conteudo = GestureDetector(
        // Toque amplia; na tela cheia dá para dar zoom e baixar.
        onTap: () => _ampliarImagem(id),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(12),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 240, maxHeight: 260),
            child: Image.network(
              key: ValueKey('${m['id']}:$imagemUrl'),
              imagemUrl,
              fit: BoxFit.cover,
              errorBuilder: (context, error, stackTrace) {
                if (_imagensRenovadas.add(id)) {
                  scheduleMicrotask(() => _renovarImagem(m));
                  return Text(
                    'Atualizando link da imagem...',
                    style: TextStyle(color: corTexto),
                  );
                }
                return TextButton(
                  onPressed: () => _tentarRenovarImagem(m),
                  child: Text(
                    'Tentar abrir imagem',
                    style: TextStyle(color: corTexto),
                  ),
                );
              },
            ),
          ),
        ),
      );
    } else if (m['temImagem'] == true) {
      conteudo = TextButton(
        onPressed: () => _tentarRenovarImagem(m),
        child: Text(
          'Tentar obter link da imagem',
          style: TextStyle(color: corTexto),
        ),
      );
    } else {
      conteudo = Text(
        '${m['texto']}',
        style: TextStyle(
          color: corTexto,
          fontSize: aparencia.tamanho.fonte,
          height: 1.3,
        ),
      );
    }
    final estado = m['estado'];
    return Padding(
      padding: EdgeInsets.only(top: emSequencia ? 2 : 10),
      child: Align(
        alignment: minha ? Alignment.centerRight : Alignment.centerLeft,
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxWidth: MediaQuery.sizeOf(context).width * 0.78,
          ),
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: corFundo,
              borderRadius: BorderRadius.only(
                topLeft: !minha && emSequencia ? ponta : raio,
                topRight: minha && emSequencia ? ponta : raio,
                bottomLeft: minha ? raio : ponta,
                bottomRight: minha ? ponta : raio,
              ),
              boxShadow: const [
                BoxShadow(
                  color: Color(0x14000000),
                  blurRadius: 4,
                  offset: Offset(0, 1),
                ),
              ],
            ),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 6),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (grupo && !minha && !emSequencia)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 3),
                      child: Text(
                        nomeExibicaoChat(
                          '${m['remetenteNome'] ?? 'Participante'}',
                        ),
                        style: TextStyle(
                          color:
                              coresChat[(m['remetenteParticipacaoId'] as num? ??
                                              0)
                                          .toInt() %
                                      coresChat.length]
                                  .$2,
                          fontSize: 13,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  conteudo,
                  if (_errosRenovacaoImagem.containsKey(id))
                    Text(
                      _errosRenovacaoImagem[id]!,
                      style: TextStyle(color: corTexto, fontSize: 12),
                    ),
                  const SizedBox(height: 3),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        horaChat(m['criadaEm']),
                        style: TextStyle(color: corMeta, fontSize: 11),
                      ),
                      if (minha) ...[
                        const SizedBox(width: 4),
                        Icon(
                          estado == 'enviada' || estado == null
                              ? Icons.done
                              : Icons.done_all,
                          size: 15,
                          color: estado == 'lida'
                              ? const Color(0xFF7DD3FC)
                              : corMeta,
                          semanticLabel: estado == 'lida'
                              ? 'Lida por todos'
                              : estado == 'entregue'
                              ? 'Entregue a todos'
                              : 'Enviada ao servidor',
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Selo de data entre as mensagens ("Hoje", "Ontem", "02/12/2026").
class _SeparadorDia extends StatelessWidget {
  const _SeparadorDia(this.texto);
  final String texto;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 10),
    child: Center(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
        decoration: BoxDecoration(
          color: PaletaChatTema.of(context).superficie.withValues(alpha: 0.9),
          borderRadius: BorderRadius.circular(12),
          boxShadow: const [BoxShadow(color: Color(0x0F000000), blurRadius: 3)],
        ),
        child: Text(
          texto,
          style: TextStyle(
            color: PaletaChatTema.of(context).textoSecundario,
            fontSize: 12,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
    ),
  );
}
