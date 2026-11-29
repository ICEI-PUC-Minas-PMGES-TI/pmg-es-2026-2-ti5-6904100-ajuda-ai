import 'dart:async';

import 'package:flutter/material.dart';

import '../services/api_config.dart';
import '../services/encontros_api.dart';

/// Código que o padrinho mostra aos apadrinhados durante o check-in. Busca o
/// código na API e troca sozinho quando ele vence (a cada minuto).
class CodigoDoPadrinho extends StatefulWidget {
  const CodigoDoPadrinho({super.key, required this.carregar});

  final Future<CodigoPresenca> Function() carregar;

  @override
  State<CodigoDoPadrinho> createState() => _CodigoDoPadrinhoState();
}

class _CodigoDoPadrinhoState extends State<CodigoDoPadrinho> {
  /// Recusas que não melhoram tentando de novo.
  static const _definitivas = {
    'fora-da-janela',
    'encontro-cancelado',
    'nao-vinculado',
  };

  CodigoPresenca? _codigo;
  String? _erro;
  Timer? _proximo;

  @override
  void initState() {
    super.initState();
    _buscar();
  }

  @override
  void dispose() {
    _proximo?.cancel();
    super.dispose();
  }

  Future<void> _buscar() async {
    try {
      final codigo = await widget.carregar();
      if (!mounted) return;
      setState(() {
        _codigo = codigo;
        _erro = null;
      });
      final espera =
          codigo.validoAte.difference(DateTime.now()) +
          const Duration(seconds: 1);
      _agendar(espera.isNegative ? const Duration(seconds: 1) : espera);
    } on ApiException catch (erro) {
      if (!mounted) return;
      setState(() {
        _codigo = null;
        _erro = erro.mensagem;
      });
      if (!_definitivas.contains(erro.motivo)) {
        _agendar(const Duration(seconds: 10));
      }
    } catch (_) {
      if (!mounted) return;
      setState(() => _erro = 'Não foi possível buscar o código agora.');
      _agendar(const Duration(seconds: 10));
    }
  }

  void _agendar(Duration espera) {
    _proximo?.cancel();
    _proximo = Timer(espera, _buscar);
  }

  @override
  Widget build(BuildContext context) {
    final tema = Theme.of(context);
    final codigo = _codigo;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Código para os apadrinhados',
              style: tema.textTheme.titleMedium,
            ),
            const SizedBox(height: 8),
            if (codigo != null)
              Semantics(
                label: 'Código ${codigo.codigo.split('').join(' ')}',
                excludeSemantics: true,
                child: Text(
                  codigo.formatado,
                  style: tema.textTheme.displaySmall?.copyWith(
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              )
            else if (_erro != null)
              Text(_erro!)
            else
              const LinearProgressIndicator(),
            const SizedBox(height: 8),
            const Text(
              'Mostre este código para quem está com você. Ele muda a cada minuto.',
            ),
          ],
        ),
      ),
    );
  }
}
