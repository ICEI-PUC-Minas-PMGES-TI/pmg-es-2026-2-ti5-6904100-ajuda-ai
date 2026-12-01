import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

import '../services/feed_image_save.dart';
import 'chat_visual.dart';

/// Salva a imagem da URL na galeria do aparelho. Substituível em testes.
typedef SalvarImagemChat = Future<void> Function(String url);

Future<void> _salvarNaGaleria(String url) async {
  final cliente = http.Client();
  try {
    await salvarImagemDoFeed(url, client: cliente);
  } finally {
    cliente.close();
  }
}

/// Abre as imagens da conversa em tela cheia, começando por [inicial].
Future<void> abrirImagensChat(
  BuildContext context, {
  required List<Map<String, dynamic>> imagens,
  required int inicial,
  SalvarImagemChat? salvar,
}) {
  return Navigator.of(context).push(
    MaterialPageRoute<void>(
      builder: (_) => VisualizadorImagensChat(
        imagens: imagens,
        inicial: inicial,
        salvar: salvar,
      ),
    ),
  );
}

/// Fotos em tela cheia: zoom (pinça ou toque duplo), deslize entre elas e
/// botão para baixar na galeria.
class VisualizadorImagensChat extends StatefulWidget {
  const VisualizadorImagensChat({
    super.key,
    required this.imagens,
    required this.inicial,
    this.salvar,
  });

  final List<Map<String, dynamic>> imagens;
  final int inicial;
  final SalvarImagemChat? salvar;

  @override
  State<VisualizadorImagensChat> createState() =>
      _VisualizadorImagensChatState();
}

class _VisualizadorImagensChatState extends State<VisualizadorImagensChat> {
  late final _paginas = PageController(initialPage: widget.inicial);
  late int _atual = widget.inicial;
  bool _baixando = false;
  bool _comZoom = false;

  @override
  void dispose() {
    _paginas.dispose();
    super.dispose();
  }

  String _url(int i) => '${widget.imagens[i]['imagemUrl'] ?? ''}';

  Future<void> _baixar() async {
    final url = _url(_atual);
    if (_baixando || url.isEmpty) return;
    setState(() => _baixando = true);
    final aviso = ScaffoldMessenger.of(context);
    try {
      await (widget.salvar ?? _salvarNaGaleria)(url);
      aviso.showSnackBar(
        const SnackBar(content: Text('Imagem salva na galeria.')),
      );
    } catch (erro) {
      aviso.showSnackBar(
        SnackBar(content: Text('Não foi possível salvar a imagem: $erro')),
      );
    } finally {
      if (mounted) setState(() => _baixando = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final m = widget.imagens[_atual];
    final data = dataMensagemChat(m['criadaEm']);
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              nomeExibicaoChat('${m['remetenteNome'] ?? 'Participante'}'),
              style: const TextStyle(fontSize: 16),
            ),
            Text(
              [
                if (data != null)
                  '${diaChat(data)} · ${horaChat(m['criadaEm'])}',
                if (widget.imagens.length > 1)
                  '${_atual + 1} de ${widget.imagens.length}',
              ].join('  ·  '),
              style: const TextStyle(fontSize: 12, color: Colors.white70),
            ),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Baixar imagem',
            onPressed: _baixando || _url(_atual).isEmpty ? null : _baixar,
            icon: _baixando
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Icon(Icons.download_rounded),
          ),
        ],
      ),
      body: PageView.builder(
        controller: _paginas,
        // Com zoom, o arraste move a foto em vez de trocar de página.
        physics: _comZoom
            ? const NeverScrollableScrollPhysics()
            : const PageScrollPhysics(),
        itemCount: widget.imagens.length,
        onPageChanged: (i) => setState(() {
          _atual = i;
          _comZoom = false;
        }),
        itemBuilder: (context, i) => _ImagemAmpliavel(
          key: ValueKey('img-$i'),
          url: _url(i),
          onZoom: (ativo) {
            if (ativo != _comZoom) setState(() => _comZoom = ativo);
          },
        ),
      ),
    );
  }
}

class _ImagemAmpliavel extends StatefulWidget {
  const _ImagemAmpliavel({super.key, required this.url, required this.onZoom});

  final String url;
  final ValueChanged<bool> onZoom;

  @override
  State<_ImagemAmpliavel> createState() => _ImagemAmpliavelState();
}

class _ImagemAmpliavelState extends State<_ImagemAmpliavel>
    with SingleTickerProviderStateMixin {
  final _transformacao = TransformationController();
  late final _animacao = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 220),
  );
  Animation<Matrix4>? _tween;
  TapDownDetails? _toque;

  @override
  void initState() {
    super.initState();
    _animacao.addListener(() {
      if (_tween != null) _transformacao.value = _tween!.value;
    });
  }

  @override
  void dispose() {
    _animacao.dispose();
    _transformacao.dispose();
    super.dispose();
  }

  bool get _ampliada => _transformacao.value.getMaxScaleOnAxis() > 1.01;

  /// Toque duplo alterna entre o tamanho normal e 2,5x no ponto tocado.
  void _alternarZoom() {
    final ponto = _toque?.localPosition ?? Offset.zero;
    final destino = _ampliada
        ? Matrix4.identity()
        : (Matrix4.identity()
            ..translateByDouble(-ponto.dx * 1.5, -ponto.dy * 1.5, 0, 1)
            ..scaleByDouble(2.5, 2.5, 1, 1));
    _tween = Matrix4Tween(
      begin: _transformacao.value,
      end: destino,
    ).animate(CurvedAnimation(parent: _animacao, curve: Curves.easeOut));
    _animacao.forward(from: 0);
    widget.onZoom(!_ampliada);
  }

  @override
  Widget build(BuildContext context) => GestureDetector(
    onDoubleTapDown: (d) => _toque = d,
    onDoubleTap: _alternarZoom,
    child: InteractiveViewer(
      transformationController: _transformacao,
      minScale: 1,
      maxScale: 5,
      onInteractionEnd: (_) => widget.onZoom(_ampliada),
      child: SizedBox.expand(
        child: widget.url.isEmpty
            ? const _Indisponivel()
            : Image.network(
                widget.url,
                fit: BoxFit.contain,
                loadingBuilder: (context, filho, progresso) => progresso == null
                    ? filho
                    : const Center(
                        child: CircularProgressIndicator(color: Colors.white),
                      ),
                errorBuilder: (context, erro, pilha) => const _Indisponivel(),
              ),
      ),
    ),
  );
}

class _Indisponivel extends StatelessWidget {
  const _Indisponivel();

  @override
  Widget build(BuildContext context) => const Center(
    child: Text(
      'Esta imagem não está mais disponível.',
      style: TextStyle(color: Colors.white70),
    ),
  );
}
