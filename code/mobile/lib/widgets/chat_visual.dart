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
  });

  final int cor;
  final FundoChat fundo;
  final TamanhoTextoChat tamanho;

  Color get corMinha => coresChat[cor.clamp(0, coresChat.length - 1)].$2;

  AparenciaChat copyWith({
    int? cor,
    FundoChat? fundo,
    TamanhoTextoChat? tamanho,
  }) => AparenciaChat(
    cor: cor ?? this.cor,
    fundo: fundo ?? this.fundo,
    tamanho: tamanho ?? this.tamanho,
  );

  Map<String, Object> toJson() => {
    'cor': cor,
    'fundo': fundo.name,
    'tamanho': tamanho.name,
  };

  static AparenciaChat fromJson(Object? json) {
    if (json is! Map) return const AparenciaChat();
    return AparenciaChat(
      cor: (json['cor'] as num?)?.toInt().clamp(0, coresChat.length - 1) ?? 0,
      fundo: FundoChat.values.asNameMap()[json['fundo']] ?? FundoChat.lilas,
      tamanho:
          TamanhoTextoChat.values.asNameMap()[json['tamanho']] ??
          TamanhoTextoChat.medio,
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

/// Fundo da conversa conforme a preferência.
class FundoConversa extends StatelessWidget {
  const FundoConversa({super.key, required this.fundo, required this.child});

  final FundoChat fundo;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final decoracao = switch (fundo) {
      FundoChat.claro => const BoxDecoration(color: Color(0xFFFCFCFE)),
      FundoChat.lilas => const BoxDecoration(color: Color(0xFFF4F0FB)),
      FundoChat.degrade => const BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [Color(0xFFEDE6FA), Color(0xFFFFF5F0)],
        ),
      ),
      FundoChat.pontilhado => const BoxDecoration(color: Color(0xFFF7F5FC)),
    };
    return DecoratedBox(
      decoration: decoracao,
      child: fundo == FundoChat.pontilhado
          ? CustomPaint(painter: _Pontilhado(), child: child)
          : child,
    );
  }
}

class _Pontilhado extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final tinta = Paint()..color = AppColors.primary.withValues(alpha: 0.07);
    const passo = 22.0;
    for (var y = 8.0; y < size.height; y += passo) {
      final deslocamento = ((y / passo).round().isEven) ? 0.0 : passo / 2;
      for (var x = 8.0 + deslocamento; x < size.width; x += passo) {
        canvas.drawCircle(Offset(x, y), 1.6, tinta);
      }
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

/// Folha "Personalizar conversa": cor das minhas mensagens, fundo e texto.
Future<void> mostrarPersonalizacaoChat(BuildContext context) {
  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    // Rola quando a tela é baixa ou a fonte do sistema é grande.
    isScrollControlled: true,
    constraints: BoxConstraints(
      maxHeight: MediaQuery.sizeOf(context).height * 0.85,
    ),
    backgroundColor: Colors.white,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
    ),
    builder: (context) => ValueListenableBuilder<AparenciaChat>(
      valueListenable: PreferenciasChat.aparencia,
      builder: (context, atual, _) => SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Personalizar conversa',
                style: TextStyle(
                  color: AppColors.ink,
                  fontSize: 18,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 4),
              const Text(
                'Vale para todas as conversas neste aparelho.',
                style: TextStyle(color: AppColors.muted, fontSize: 13),
              ),
              const SizedBox(height: 18),
              const _Titulo('Cor das suas mensagens'),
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
                                  ? AppColors.ink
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
              const _Titulo('Fundo'),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final f in FundoChat.values)
                    ChoiceChip(
                      label: Text(f.rotulo),
                      selected: atual.fundo == f,
                      selectedColor: AppColors.lavender,
                      onSelected: (_) =>
                          PreferenciasChat.salvar(atual.copyWith(fundo: f)),
                    ),
                ],
              ),
              const SizedBox(height: 18),
              const _Titulo('Tamanho do texto'),
              SegmentedButton<TamanhoTextoChat>(
                segments: [
                  for (final t in TamanhoTextoChat.values)
                    ButtonSegment(value: t, label: Text(t.rotulo)),
                ],
                selected: {atual.tamanho},
                showSelectedIcon: false,
                onSelectionChanged: (s) =>
                    PreferenciasChat.salvar(atual.copyWith(tamanho: s.first)),
              ),
              const SizedBox(height: 18),
              const _Titulo('Prévia'),
              ClipRRect(
                borderRadius: BorderRadius.circular(16),
                child: SizedBox(
                  width: double.infinity,
                  child: FundoConversa(
                    fundo: atual.fundo,
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Align(
                            alignment: Alignment.centerLeft,
                            child: _Previa(
                              texto: 'Oi! Tudo certo por aí?',
                              cor: Colors.white,
                              corTexto: AppColors.ink,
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
    ),
  );
}

class _Titulo extends StatelessWidget {
  const _Titulo(this.texto);
  final String texto;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: Text(
      texto,
      style: const TextStyle(
        color: AppColors.ink,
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
