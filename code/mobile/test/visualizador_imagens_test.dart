import 'package:ajuda_ai/widgets/visualizador_imagens_chat.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

final imagens = [
  {
    'id': 1,
    'imagemUrl': 'https://storage.test/chat/a.jpg',
    'remetenteNome': 'demo.rafael.souza@pucminas.edu.br',
    'criadaEm': '2026-12-01T10:00:00Z',
  },
  {
    'id': 2,
    'imagemUrl': 'https://storage.test/chat/b.jpg',
    'remetenteNome': 'Sofia Martins',
    'criadaEm': '2026-12-01T10:05:00Z',
  },
];

void main() {
  testWidgets('baixa a imagem atual e confirma na tela', (tester) async {
    final salvas = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: VisualizadorImagensChat(
          imagens: imagens,
          inicial: 1,
          salvar: (url) async => salvas.add(url),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('Sofia Martins'), findsOneWidget);
    expect(find.textContaining('2 de 2'), findsOneWidget);
    await tester.tap(find.byTooltip('Baixar imagem'));
    await tester.pumpAndSettle();

    expect(salvas, ['https://storage.test/chat/b.jpg']);
    expect(find.text('Imagem salva na galeria.'), findsOneWidget);
  });

  testWidgets('falha ao salvar mostra o motivo sem fechar a tela', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: VisualizadorImagensChat(
          imagens: imagens,
          inicial: 0,
          salvar: (_) async => throw StateError('Acesso à galeria negado'),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('Rafael Souza'), findsOneWidget);
    await tester.tap(find.byTooltip('Baixar imagem'));
    await tester.pumpAndSettle();

    expect(find.textContaining('Acesso à galeria negado'), findsOneWidget);
    expect(find.byType(VisualizadorImagensChat), findsOneWidget);
  });
}
