import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:path_provider/path_provider.dart';

import '../theme/colors.dart';

/// Cores que a pessoa pode escolher para as próprias mensagens.
const coresChat = <(String, Color)>[
  ('Roxo', AppColors.primary),
  ('Lavanda', Color(0xFF7C4DDB)),
  ('Azul', Color(0xFF2563EB)),
  ('Verde', Color(0xFF15803D)),
  ('Rosa', Color(0xFFDB2777)),
  ('Laranja', Color(0xFFEA580C)),
];

/// Fundos disponíveis para a conversa.
enum FundoChat { claro, lilas, degrade, pontilhado }

extension FundoChatRotulo on FundoChat {
  String get rotulo => switch (this) {
    FundoChat.claro => 'Claro',
    FundoChat.lilas => 'Lilás',
    FundoChat.degrade => 'Degradê',
    FundoChat.pontilhado => 'Pontilhado',
  };
}

/// Tema das telas de conversa.
enum TemaChat { sistema, claro, escuro }

extension TemaChatRotulo on TemaChat {
  String get rotulo => switch (this) {
    TemaChat.sistema => 'Sistema',
    TemaChat.claro => 'Claro',
    TemaChat.escuro => 'Escuro',
  };
  IconData get icone => switch (this) {
    TemaChat.sistema => Icons.brightness_auto_outlined,
    TemaChat.claro => Icons.light_mode_outlined,
    TemaChat.escuro => Icons.dark_mode_outlined,
  };
}

/// Cores das telas de conversa no tema claro ou escuro.
@immutable
class PaletaChat {
  const PaletaChat._({
    required this.escuro,
    required this.tela,
    required this.superficie,
    required this.texto,
    required this.textoSecundario,
    required this.bolhaOutro,
    required this.campo,
    required this.destaque,
    required this.etiqueta,
    required this.sombra,
  });

  final bool escuro;
  final Color tela, superficie, texto, textoSecundario, bolhaOutro, campo;
  final Color destaque, etiqueta, sombra;

  static const claro = PaletaChat._(
    escuro: false,
    tela: Color(0xFFF7F5FC),
    superficie: Colors.white,
    texto: AppColors.ink,
    textoSecundario: AppColors.muted,
    bolhaOutro: Colors.white,
    campo: Color(0xFFF3F0FA),
    destaque: AppColors.primary,
    etiqueta: AppColors.lavender,
    sombra: Color(0x14000000),
  );

  static const escuroPadrao = PaletaChat._(
    escuro: true,
    tela: Color(0xFF0F0D16),
    superficie: Color(0xFF1A1724),
    texto: Color(0xFFF1EEF8),
    textoSecundario: Color(0xFFA9A3BD),
    bolhaOutro: Color(0xFF252134),
    campo: Color(0xFF252134),
    destaque: Color(0xFFC4B1FF),
    etiqueta: Color(0xFF2E2742),
    sombra: Color(0x33000000),
  );

  /// Paleta conforme a escolha ("Sistema" segue o modo do aparelho).
  static PaletaChat de(BuildContext context, AparenciaChat aparencia) {
    final escuro = switch (aparencia.tema) {
      TemaChat.escuro => true,
      TemaChat.claro => false,
      TemaChat.sistema =>
        MediaQuery.platformBrightnessOf(context) == Brightness.dark,
    };
    return escuro ? escuroPadrao : claro;
  }
}

/// Tamanhos do texto das mensagens.
enum TamanhoTextoChat { pequeno, medio, grande }

extension TamanhoTextoChatValor on TamanhoTextoChat {
  double get fonte => switch (this) {
    TamanhoTextoChat.pequeno => 14,
    TamanhoTextoChat.medio => 15.5,
    TamanhoTextoChat.grande => 17.5,
  };
  String get rotulo => switch (this) {
    TamanhoTextoChat.pequeno => 'Pequeno',
    TamanhoTextoChat.medio => 'Médio',
    TamanhoTextoChat.grande => 'Grande',
  };
}

/// Aparência do chat escolhida pela pessoa. Fica só no aparelho.
@immutable
class AparenciaChat {
  const AparenciaChat({
    this.cor = 0,
    this.fundo = FundoChat.lilas,
    this.tamanho = TamanhoTextoChat.medio,
    this.tema = TemaChat.claro,
  });

  final int cor;
  final FundoChat fundo;
  final TamanhoTextoChat tamanho;
  final TemaChat tema;

  Color get corMinha => coresChat[cor.clamp(0, coresChat.length - 1)].$2;

  AparenciaChat copyWith({
    int? cor,
    FundoChat? fundo,
    TamanhoTextoChat? tamanho,
    TemaChat? tema,
  }) => AparenciaChat(
    cor: cor ?? this.cor,
    fundo: fundo ?? this.fundo,
    tamanho: tamanho ?? this.tamanho,
    tema: tema ?? this.tema,
  );

  Map<String, Object> toJson() => {
    'cor': cor,
    'fundo': fundo.name,
    'tamanho': tamanho.name,
    'tema': tema.name,
  };

  static AparenciaChat fromJson(Object? json) {
    if (json is! Map) return const AparenciaChat();
    return AparenciaChat(
      cor: (json['cor'] as num?)?.toInt().clamp(0, coresChat.length - 1) ?? 0,
      fundo: FundoChat.values.asNameMap()[json['fundo']] ?? FundoChat.lilas,
      tamanho:
          TamanhoTextoChat.values.asNameMap()[json['tamanho']] ??
          TamanhoTextoChat.medio,
      tema: TemaChat.values.asNameMap()[json['tema']] ?? TemaChat.claro,
    );
  }
}

/// Preferência global da aparência do chat (salva em JSON no aparelho).
class PreferenciasChat {
  PreferenciasChat._();

  static final aparencia = ValueNotifier<AparenciaChat>(const AparenciaChat());
  static bool _carregado = false;

  @visibleForTesting
  static Future<Directory> Function() pasta = getApplicationSupportDirectory;

  static Future<File> _arquivo() async => File(
    '${(await pasta()).path}${Platform.pathSeparator}chat_aparencia.json',
  );

  /// Lê uma vez; sem acesso ao disco (ex.: testes) fica no padrão.
  static Future<void> carregar() async {
    if (_carregado) return;
    _carregado = true;
    try {
      final arquivo = await _arquivo();
      if (await arquivo.exists()) {
        aparencia.value = AparenciaChat.fromJson(
          jsonDecode(await arquivo.readAsString()),
        );
      }
    } catch (_) {
      // Preferência visual opcional: qualquer falha mantém o padrão.
    }
  }

  static Future<void> salvar(AparenciaChat nova) async {
    aparencia.value = nova;
    try {
      final arquivo = await _arquivo();
      await arquivo.parent.create(recursive: true);
      await arquivo.writeAsString(jsonEncode(nova.toJson()));
    } catch (_) {
      // Sem disco a escolha vale só nesta sessão.
    }
  }
}

/// Nome legível: contas demo e perfis sem nome chegam como e-mail.
String nomeExibicaoChat(String? valor) {
  final texto = (valor ?? '').trim();
  if (!texto.contains('@')) return texto;
  final usuario = texto.split('@').first.replaceFirst(RegExp(r'^demo\.'), '');
  return usuario
      .split(RegExp(r'[._-]+'))
      .where((p) => p.isNotEmpty)
      .map((p) => p[0].toUpperCase() + p.substring(1))
      .join(' ');
}

String iniciaisChat(String nome) {
  final partes = nome.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty);
  return partes.take(2).map((p) => p[0].toUpperCase()).join();
}

DateTime? dataMensagemChat(Object? valor) =>
    valor == null ? null : DateTime.tryParse('$valor')?.toLocal();

String horaChat(Object? valor) {
  final data = dataMensagemChat(valor);
  if (data == null) return '';
  String dois(int n) => n.toString().padLeft(2, '0');
  return '${dois(data.hour)}:${dois(data.minute)}';
}

/// "Hoje", "Ontem" ou a data, para separar as mensagens por dia.
String diaChat(DateTime data, {DateTime? agora}) {
  final hoje = DateUtils.dateOnly(agora ?? DateTime.now());
  final dia = DateUtils.dateOnly(data);
  final diferenca = hoje.difference(dia).inDays;
  if (diferenca == 0) return 'Hoje';
  if (diferenca == 1) return 'Ontem';
  String dois(int n) => n.toString().padLeft(2, '0');
  return '${dois(dia.day)}/${dois(dia.month)}/${dia.year}';
}

/// Horário curto para a lista: hora se for hoje, senão a data.
String quandoChat(Object? valor, {DateTime? agora}) {
  final data = dataMensagemChat(valor);
  if (data == null) return '';
  final dia = diaChat(data, agora: agora);
  return dia == 'Hoje' ? horaChat(valor) : dia;
}

/// Fundo da conversa conforme a preferência (com variante escura).
class FundoConversa extends StatelessWidget {
  const FundoConversa({
    super.key,
    required this.fundo,
    required this.child,
    this.escuro = false,
  });

  final FundoChat fundo;
  final Widget child;
  final bool escuro;

  @override
  Widget build(BuildContext context) {
    final decoracao = escuro
        ? switch (fundo) {
            FundoChat.claro => const BoxDecoration(color: Color(0xFF121019)),
            FundoChat.lilas => const BoxDecoration(color: Color(0xFF17121F)),
            FundoChat.degrade => const BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [Color(0xFF1E1630), Color(0xFF0F0D16)],
              ),
            ),
            FundoChat.pontilhado => const BoxDecoration(
              color: Color(0xFF13111B),
            ),
          }
        : switch (fundo) {
            FundoChat.claro => const BoxDecoration(color: Color(0xFFFCFCFE)),
            FundoChat.lilas => const BoxDecoration(color: Color(0xFFF4F0FB)),
            FundoChat.degrade => const BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [Color(0xFFEDE6FA), Color(0xFFFFF5F0)],
              ),
            ),
            FundoChat.pontilhado => const BoxDecoration(
              color: Color(0xFFF7F5FC),
            ),
          };
    return DecoratedBox(
      decoration: decoracao,
      child: fundo == FundoChat.pontilhado
          ? CustomPaint(
              painter: _Pontilhado(escuro: escuro),
              child: child,
            )
          : child,
    );
  }
}

class _Pontilhado extends CustomPainter {
  _Pontilhado({required this.escuro});
  final bool escuro;

  @override
  void paint(Canvas canvas, Size size) {
    final tinta = Paint()
      ..color = escuro
          ? const Color(0xFFC4B1FF).withValues(alpha: 0.08)
          : AppColors.primary.withValues(alpha: 0.07);
    const passo = 22.0;
    for (var y = 8.0; y < size.height; y += passo) {
      final deslocamento = ((y / passo).round().isEven) ? 0.0 : passo / 2;
      for (var x = 8.0 + deslocamento; x < size.width; x += passo) {
        canvas.drawCircle(Offset(x, y), 1.6, tinta);
      }
    }
  }

  @override
  bool shouldRepaint(covariant _Pontilhado antigo) => antigo.escuro != escuro;
}

/// Folha "Personalizar conversa": tema, cor das minhas mensagens, fundo e texto.
Future<void> mostrarPersonalizacaoChat(BuildContext context) {
  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    // Rola quando a tela é baixa ou a fonte do sistema é grande.
    isScrollControlled: true,
    constraints: BoxConstraints(
      maxHeight: MediaQuery.sizeOf(context).height * 0.85,
    ),
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
    ),
    builder: (context) => ValueListenableBuilder<AparenciaChat>(
      valueListenable: PreferenciasChat.aparencia,
      builder: (context, atual, _) {
        final paleta = PaletaChat.de(context, atual);
        return ColoredBox(
          color: paleta.superficie,
          child: SafeArea(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Personalizar conversa',
                    style: TextStyle(
                      color: paleta.texto,
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Vale para todas as conversas neste aparelho.',
                    style: TextStyle(
                      color: paleta.textoSecundario,
                      fontSize: 13,
                    ),
                  ),
                  const SizedBox(height: 18),
                  _Titulo('Tema', paleta),
                  SegmentedButton<TemaChat>(
                    style: _estiloSegmento(paleta),
                    segments: [
                      for (final t in TemaChat.values)
                        ButtonSegment(
                          value: t,
                          icon: Icon(t.icone, size: 18),
                          label: Text(t.rotulo),
                        ),
                    ],
                    selected: {atual.tema},
                    showSelectedIcon: false,
                    onSelectionChanged: (s) =>
                        PreferenciasChat.salvar(atual.copyWith(tema: s.first)),
                  ),
                  const SizedBox(height: 18),
                  _Titulo('Cor das suas mensagens', paleta),
                  Wrap(
                    spacing: 12,
                    runSpacing: 12,
                    children: [
                      for (var i = 0; i < coresChat.length; i++)
                        Semantics(
                          button: true,
                          selected: atual.cor == i,
                          label: coresChat[i].$1,
                          child: InkWell(
                            customBorder: const CircleBorder(),
                            onTap: () =>
                                PreferenciasChat.salvar(atual.copyWith(cor: i)),
                            child: Container(
                              width: 42,
                              height: 42,
                              decoration: BoxDecoration(
                                color: coresChat[i].$2,
                                shape: BoxShape.circle,
                                border: Border.all(
                                  color: atual.cor == i
                                      ? paleta.texto
                                      : Colors.transparent,
                                  width: 3,
                                ),
                              ),
                              child: atual.cor == i
                                  ? const Icon(Icons.check, color: Colors.white)
                                  : null,
                            ),
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 18),
                  _Titulo('Fundo', paleta),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      for (final f in FundoChat.values)
                        ChoiceChip(
                          label: Text(f.rotulo),
                          selected: atual.fundo == f,
                          selectedColor: paleta.etiqueta,
                          backgroundColor: paleta.superficie,
                          labelStyle: TextStyle(color: paleta.texto),
                          checkmarkColor: paleta.destaque,
                          side: BorderSide(
                            color: paleta.textoSecundario.withValues(
                              alpha: 0.4,
                            ),
                          ),
                          onSelected: (_) =>
                              PreferenciasChat.salvar(atual.copyWith(fundo: f)),
                        ),
                    ],
                  ),
                  const SizedBox(height: 18),
                  _Titulo('Tamanho do texto', paleta),
                  SegmentedButton<TamanhoTextoChat>(
                    style: _estiloSegmento(paleta),
                    segments: [
                      for (final t in TamanhoTextoChat.values)
                        ButtonSegment(value: t, label: Text(t.rotulo)),
                    ],
                    selected: {atual.tamanho},
                    showSelectedIcon: false,
                    onSelectionChanged: (s) => PreferenciasChat.salvar(
                      atual.copyWith(tamanho: s.first),
                    ),
                  ),
                  const SizedBox(height: 18),
                  _Titulo('Prévia', paleta),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(16),
                    child: SizedBox(
                      width: double.infinity,
                      child: FundoConversa(
                        fundo: atual.fundo,
                        escuro: paleta.escuro,
                        child: Padding(
                          padding: const EdgeInsets.all(12),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Align(
                                alignment: Alignment.centerLeft,
                                child: _Previa(
                                  texto: 'Oi! Tudo certo por aí?',
                                  cor: paleta.bolhaOutro,
                                  corTexto: paleta.texto,
                                  tamanho: atual.tamanho.fonte,
                                ),
                              ),
                              const SizedBox(height: 8),
                              Align(
                                alignment: Alignment.centerRight,
                                child: _Previa(
                                  texto: 'Tudo ótimo 😄',
                                  cor: atual.corMinha,
                                  corTexto: Colors.white,
                                  tamanho: atual.tamanho.fonte,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    ),
  );
}

ButtonStyle _estiloSegmento(PaletaChat paleta) => SegmentedButton.styleFrom(
  foregroundColor: paleta.texto,
  selectedForegroundColor: paleta.escuro ? paleta.tela : Colors.white,
  selectedBackgroundColor: paleta.destaque,
  side: BorderSide(color: paleta.textoSecundario.withValues(alpha: 0.4)),
);

class _Titulo extends StatelessWidget {
  const _Titulo(this.texto, this.paleta);
  final String texto;
  final PaletaChat paleta;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: Text(
      texto,
      style: TextStyle(
        color: paleta.texto,
        fontSize: 14,
        fontWeight: FontWeight.w700,
      ),
    ),
  );
}

class _Previa extends StatelessWidget {
  const _Previa({
    required this.texto,
    required this.cor,
    required this.corTexto,
    required this.tamanho,
  });

  final String texto;
  final Color cor, corTexto;
  final double tamanho;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
    decoration: BoxDecoration(
      color: cor,
      borderRadius: BorderRadius.circular(16),
      boxShadow: const [
        BoxShadow(
          color: Color(0x14000000),
          blurRadius: 4,
          offset: Offset(0, 1),
        ),
      ],
    ),
    child: Text(
      texto,
      style: TextStyle(color: corTexto, fontSize: tamanho),
    ),
  );
}

/// Disponibiliza a paleta do chat para os widgets das telas de conversa.
class PaletaChatTema extends InheritedWidget {
  const PaletaChatTema({super.key, required this.paleta, required super.child});

  final PaletaChat paleta;

  static PaletaChat of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<PaletaChatTema>()?.paleta ??
      PaletaChat.claro;

  @override
  bool updateShouldNotify(PaletaChatTema antigo) => antigo.paleta != paleta;
}

/// Monta a tela com a paleta atual (tema claro/escuro e preferências).
class TemaConversa extends StatelessWidget {
  const TemaConversa({super.key, required this.builder});

  final Widget Function(
    BuildContext context,
    AparenciaChat aparencia,
    PaletaChat paleta,
  )
  builder;

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<AparenciaChat>(
    valueListenable: PreferenciasChat.aparencia,
    builder: (context, aparencia, _) {
      final paleta = PaletaChat.de(context, aparencia);
      return PaletaChatTema(
        paleta: paleta,
        child: Builder(
          builder: (context) => builder(context, aparencia, paleta),
        ),
      );
    },
  );
}
