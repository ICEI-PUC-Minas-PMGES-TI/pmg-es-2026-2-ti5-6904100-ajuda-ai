import 'package:ajuda_ai/widgets/chat_visual.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('nome legível a partir do e-mail das contas sem nome', () {
    expect(
      nomeExibicaoChat('demo.mariana.lopes@pucminas.edu.br'),
      'Mariana Lopes',
    );
    expect(nomeExibicaoChat('Padrinho João'), 'Padrinho João');
    expect(iniciaisChat('Mariana Lopes'), 'ML');
  });

  test('hora e dia curtos para mensagens', () {
    final agora = DateTime(2026, 12, 1, 15);
    expect(diaChat(DateTime(2026, 12, 1, 9), agora: agora), 'Hoje');
    expect(diaChat(DateTime(2026, 11, 30, 9), agora: agora), 'Ontem');
    expect(diaChat(DateTime(2026, 11, 2, 9), agora: agora), '02/11/2026');
    expect(horaChat(null), '');
  });

  test('aparência salva volta igual e valores inválidos caem no padrão', () {
    const escolhida = AparenciaChat(
      cor: 3,
      fundo: FundoChat.pontilhado,
      tamanho: TamanhoTextoChat.grande,
    );
    final lida = AparenciaChat.fromJson(escolhida.toJson());
    expect(lida.cor, 3);
    expect(lida.fundo, FundoChat.pontilhado);
    expect(lida.tamanho, TamanhoTextoChat.grande);
    final padrao = AparenciaChat.fromJson({'cor': 99, 'fundo': 'x'});
    expect(padrao.cor, coresChat.length - 1);
    expect(padrao.fundo, FundoChat.lilas);
  });

  testWidgets('personalização cabe em tela de celular e aplica a escolha', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(360 * 3, 640 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => mostrarPersonalizacaoChat(context),
              child: const Text('abrir'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('abrir'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('Pontilhado'));
    await tester.pumpAndSettle();
    expect(PreferenciasChat.aparencia.value.fundo, FundoChat.pontilhado);
  });
}
