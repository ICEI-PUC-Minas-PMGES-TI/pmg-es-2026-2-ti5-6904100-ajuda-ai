import 'dart:async';

import 'package:flutter/material.dart';

import 'services/chat_api.dart';
import 'widgets/avatar_usuario.dart';
import 'widgets/chat_visual.dart';

/// Informações da conversa: quem participa e as fotos já enviadas.
class TelaInfoConversa extends StatefulWidget {
  const TelaInfoConversa({
    super.key,
    required this.api,
    required this.chat,
    this.mensagensConhecidas = const [],
    this.meusIds = const [],
  });

  final ChatApi api;
  final Map<String, dynamic> chat;

  /// Mensagens já carregadas na conversa (evita buscar de novo).
  final List<Map<String, dynamic>> mensagensConhecidas;
  final List<Object?> meusIds;

  @override
  State<TelaInfoConversa> createState() => _TelaInfoConversaState();
}

class _TelaInfoConversaState extends State<TelaInfoConversa> {
  /// Páginas antigas buscadas atrás de fotos (50 mensagens cada).
  static const _maxPaginas = 10;

  late List<Map<String, dynamic>> _participantes;
  final Map<int, Map<String, dynamic>> _midias = {};
  bool _carregandoPessoas = true,
      _carregandoMidias = true,
      _haMaisMidias = false;
  String? _erroPessoas;

  int get _id => (widget.chat['id'] as num).toInt();
  bool get _grupo => widget.chat['tipo'] == 'coletivo';

  @override
  void initState() {
    super.initState();
    _participantes = (widget.chat['participantes'] as List? ?? [])
        .whereType<Map>()
        .map((p) => Map<String, dynamic>.from(p))
        .toList();
    _guardarMidias(widget.mensagensConhecidas);
    unawaited(_carregarPessoas());
    unawaited(_carregarMidias());
  }

  void _guardarMidias(Iterable<Map<String, dynamic>> mensagens) {
    for (final m in mensagens) {
      if (m['temImagem'] == true || '${m['imagemUrl'] ?? ''}'.isNotEmpty) {
        _midias[(m['id'] as num).toInt()] = m;
      }
    }
  }

  Future<void> _carregarPessoas() async {
    try {
      final lista = await widget.api.participantes(_id);
      if (!mounted) return;
      setState(() {
        if (lista.isNotEmpty) _participantes = lista;
        _carregandoPessoas = false;
      });
    } catch (erro) {
      if (!mounted) return;
      setState(() {
        _erroPessoas = '$erro';
        _carregandoPessoas = false;
      });
    }
  }

  /// Percorre o histórico do período visível atrás das fotos.
  Future<void> _carregarMidias() async {
    int? antesDe;
    var temMais = true;
    try {
      for (var pagina = 0; pagina < _maxPaginas && temMais; pagina++) {
        final resposta = await widget.api.mensagens(_id, antesDe: antesDe);
        if (!mounted) return;
        final mensagens = (resposta['mensagens'] as List? ?? [])
            .whereType<Map>()
            .map((m) => Map<String, dynamic>.from(m))
            .toList();
        setState(() => _guardarMidias(mensagens));
        temMais = resposta['temMais'] == true && mensagens.isNotEmpty;
        if (mensagens.isNotEmpty) {
          antesDe = mensagens
              .map((m) => (m['id'] as num).toInt())
              .reduce((a, b) => a < b ? a : b);
        }
      }
    } catch (_) {
      // Fotos são complementares: falha mantém as já conhecidas.
    }
    if (mounted) {
      setState(() {
        _carregandoMidias = false;
        _haMaisMidias = temMais;
      });
    }
  }

  List<Map<String, dynamic>> get _midiasOrdenadas =>
      _midias.values.toList()
        ..sort((a, b) => (b['id'] as num).compareTo(a['id'] as num));

  Future<void> _renovar(Map<String, dynamic> m) async {
    try {
      final nova = await widget.api.renovarImagem(
        _id,
        (m['id'] as num).toInt(),
      );
      if (!mounted) return;
      setState(() => _midias[(m['id'] as num).toInt()] = {...m, ...nova});
    } catch (_) {
      // Mantém o espaço com o aviso de imagem indisponível.
    }
  }

  @override
  Widget build(BuildContext context) => TemaConversa(
    builder: (context, aparencia, p) {
      final titulo = tituloConversaChat(widget.chat);
      final midias = _midiasOrdenadas;
      return Scaffold(
        backgroundColor: p.tela,
        appBar: AppBar(
          backgroundColor: p.superficie,
          surfaceTintColor: p.superficie,
          foregroundColor: p.texto,
          elevation: 0,
          title: Text(
            _grupo ? 'Dados do grupo' : 'Dados da conversa',
            style: TextStyle(color: p.texto, fontWeight: FontWeight.w700),
          ),
        ),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 20, 16, 32),
          children: [
            Center(
              child: _grupo
                  ? Container(
                      width: 88,
                      height: 88,
                      decoration: BoxDecoration(
                        color: p.etiqueta,
                        shape: BoxShape.circle,
                      ),
                      child: Icon(
                        Icons.groups_rounded,
                        size: 46,
                        color: p.destaque,
                      ),
                    )
                  : AvatarUsuario(iniciais: iniciaisChat(titulo), tamanho: 88),
            ),
            const SizedBox(height: 12),
            Text(
              titulo,
              textAlign: TextAlign.center,
              style: TextStyle(
                color: p.texto,
                fontSize: 20,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              '${_grupo ? 'Grupo' : 'Conversa privada'} · '
              '${_participantes.length} participante'
              '${_participantes.length == 1 ? '' : 's'} · '
              'Programa ${widget.chat['programa'] ?? ''}',
              textAlign: TextAlign.center,
              style: TextStyle(color: p.textoSecundario, fontSize: 13),
            ),
            const SizedBox(height: 20),
            _Secao(
              titulo: 'Mídias',
              contagem: midias.length,
              carregando: _carregandoMidias,
              conteudo: midias.isEmpty
                  ? Padding(
                      padding: const EdgeInsets.all(16),
                      child: Text(
                        _carregandoMidias
                            ? 'Buscando fotos…'
                            : 'Nenhuma foto enviada nesta conversa.',
                        style: TextStyle(color: p.textoSecundario),
                      ),
                    )
                  : Padding(
                      padding: const EdgeInsets.all(8),
                      child: GridView.builder(
                        shrinkWrap: true,
                        physics: const NeverScrollableScrollPhysics(),
                        itemCount: midias.length,
                        gridDelegate:
                            const SliverGridDelegateWithFixedCrossAxisCount(
                              crossAxisCount: 3,
                              mainAxisSpacing: 6,
                              crossAxisSpacing: 6,
                            ),
                        itemBuilder: (context, i) => _Miniatura(
                          mensagem: midias[i],
                          onErro: _renovar,
                          onTap: () => _abrirVisualizador(midias, i),
                        ),
                      ),
                    ),
              rodape: _haMaisMidias
                  ? 'Mostrando as fotos das mensagens mais recentes.'
                  : null,
            ),
            const SizedBox(height: 16),
            _Secao(
              titulo: 'Participantes',
              contagem: _participantes.length,
              carregando: _carregandoPessoas,
              rodape: _erroPessoas == null
                  ? null
                  : 'Não foi possível atualizar a lista agora.',
              conteudo: Column(
                children: [
                  for (final pessoa in _ordenarParticipantes())
                    _LinhaParticipante(
                      pessoa: pessoa,
                      voce: widget.meusIds.contains(pessoa['participacaoId']),
                    ),
                ],
              ),
            ),
          ],
        ),
      );
    },
  );

  /// Padrinhos primeiro, depois em ordem alfabética.
  List<Map<String, dynamic>> _ordenarParticipantes() =>
      [..._participantes]..sort((a, b) {
        final pa = a['papel'] == 'padrinho' ? 0 : 1;
        final pb = b['papel'] == 'padrinho' ? 0 : 1;
        if (pa != pb) return pa.compareTo(pb);
        return nomeExibicaoChat('${a['nome']}')
            .compareTo(nomeExibicaoChat('${b['nome']}'));
      });

  void _abrirVisualizador(List<Map<String, dynamic>> midias, int inicial) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => _VisualizadorMidias(midias: midias, inicial: inicial),
      ),
    );
  }
}

class _Secao extends StatelessWidget {
  const _Secao({
    required this.titulo,
    required this.contagem,
    required this.carregando,
    required this.conteudo,
    this.rodape,
  });

  final String titulo;
  final int contagem;
  final bool carregando;
  final Widget conteudo;
  final String? rodape;

  @override
  Widget build(BuildContext context) {
    final p = PaletaChatTema.of(context);
    return Container(
      decoration: BoxDecoration(
        color: p.superficie,
        borderRadius: BorderRadius.circular(18),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 4),
            child: Row(
              children: [
                Text(
                  titulo,
                  style: TextStyle(
                    color: p.texto,
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 1,
                  ),
                  decoration: BoxDecoration(
                    color: p.etiqueta,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text(
                    '$contagem',
                    style: TextStyle(
                      color: p.destaque,
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                const Spacer(),
                if (carregando)
                  SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: p.destaque,
                    ),
                  ),
              ],
            ),
          ),
          conteudo,
          if (rodape != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
              child: Text(
                rodape!,
                style: TextStyle(color: p.textoSecundario, fontSize: 12),
              ),
            ),
        ],
      ),
    );
  }
}

class _LinhaParticipante extends StatelessWidget {
  const _LinhaParticipante({required this.pessoa, required this.voce});

  final Map<String, dynamic> pessoa;
  final bool voce;

  @override
  Widget build(BuildContext context) {
    final p = PaletaChatTema.of(context);
    final nome = nomeExibicaoChat('${pessoa['nome'] ?? pessoa['email'] ?? ''}');
    final padrinho = pessoa['papel'] == 'padrinho';
    return ListTile(
      leading: AvatarUsuario(
        iniciais: iniciaisChat(nome),
        fotoUrl: pessoa['fotoUrl'] as String?,
        tamanho: 44,
      ),
      title: Text(
        voce ? '$nome (você)' : nome,
        style: TextStyle(color: p.texto, fontWeight: FontWeight.w600),
      ),
      subtitle: Text(
        '${pessoa['email'] ?? ''}',
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(color: p.textoSecundario, fontSize: 12),
      ),
      trailing: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        decoration: BoxDecoration(
          color: padrinho ? p.destaque.withValues(alpha: 0.15) : p.etiqueta,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Text(
          padrinho ? 'Padrinho' : 'Apadrinhado',
          style: TextStyle(
            color: p.destaque,
            fontSize: 12,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
    );
  }
}

class _Miniatura extends StatefulWidget {
  const _Miniatura({
    required this.mensagem,
    required this.onErro,
    required this.onTap,
  });

  final Map<String, dynamic> mensagem;
  final Future<void> Function(Map<String, dynamic>) onErro;
  final VoidCallback onTap;

  @override
  State<_Miniatura> createState() => _MiniaturaState();
}

class _MiniaturaState extends State<_Miniatura> {
  bool _renovou = false;

  @override
  Widget build(BuildContext context) {
    final p = PaletaChatTema.of(context);
    final url = '${widget.mensagem['imagemUrl'] ?? ''}';
    final vazio = ColoredBox(
      color: p.etiqueta,
      child: Icon(Icons.image_not_supported_outlined, color: p.destaque),
    );
    return ClipRRect(
      borderRadius: BorderRadius.circular(10),
      child: Material(
        color: p.etiqueta,
        child: InkWell(
          onTap: url.isEmpty ? null : widget.onTap,
          child: url.isEmpty
              ? vazio
              : Image.network(
                  url,
                  key: ValueKey(url),
                  fit: BoxFit.cover,
                  errorBuilder: (context, erro, pilha) {
                    if (!_renovou) {
                      _renovou = true;
                      scheduleMicrotask(() => widget.onErro(widget.mensagem));
                    }
                    return vazio;
                  },
                ),
        ),
      ),
    );
  }
}

/// Fotos em tela cheia, com zoom e deslize entre elas.
class _VisualizadorMidias extends StatefulWidget {
  const _VisualizadorMidias({required this.midias, required this.inicial});

  final List<Map<String, dynamic>> midias;
  final int inicial;

  @override
  State<_VisualizadorMidias> createState() => _VisualizadorMidiasState();
}

class _VisualizadorMidiasState extends State<_VisualizadorMidias> {
  late final _controle = PageController(initialPage: widget.inicial);
  late int _atual = widget.inicial;

  @override
  void dispose() {
    _controle.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final m = widget.midias[_atual];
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
            if (data != null)
              Text(
                '${diaChat(data)} · ${horaChat(m['criadaEm'])}',
                style: const TextStyle(fontSize: 12, color: Colors.white70),
              ),
          ],
        ),
      ),
      body: PageView.builder(
        controller: _controle,
        itemCount: widget.midias.length,
        onPageChanged: (i) => setState(() => _atual = i),
        itemBuilder: (context, i) => InteractiveViewer(
          maxScale: 4,
          child: Center(
            child: Image.network(
              '${widget.midias[i]['imagemUrl'] ?? ''}',
              fit: BoxFit.contain,
              errorBuilder: (context, erro, pilha) => const Text(
                'Esta imagem não está mais disponível.',
                style: TextStyle(color: Colors.white70),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
