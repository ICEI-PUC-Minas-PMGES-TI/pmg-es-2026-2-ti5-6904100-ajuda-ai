import 'package:ajuda_ai/sessao_usuario.dart';
import 'package:ajuda_ai/tela_home.dart';
import 'package:ajuda_ai/widgets/avatar_usuario.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/api_falsa.dart';

void main() {
  late ApiFalsa api;
  final sessao = SessaoUsuario.atual;

  setUp(() {
    api = ApiFalsa().instalar();
    sessao.definirIdentidade(
      nome: 'Camila Duarte',
      email: 'camila@pucminas.edu.br',
    );
    sessao.fotoUrl = 'https://storage.test/foto-antiga';
  });

  tearDown(sessao.limpar);

  testWidgets('a Home reflete upload e remoção da foto da sessão', (
    tester,
  ) async {
    await tester.pumpWidget(const MaterialApp(home: HomePage()));
    await tester.pump();

    AvatarUsuario avatar() => tester.widget<AvatarUsuario>(
      find.byType(AvatarUsuario).first,
    );

    expect(avatar().fotoUrl, 'https://storage.test/foto-antiga');
    sessao.fotoUrl = 'https://storage.test/foto-atualizada';
    await tester.pump();
    expect(avatar().fotoUrl, 'https://storage.test/foto-atualizada');

    sessao.fotoUrl = null;
    await tester.pump();
    expect(avatar().fotoUrl, isNull);
    expect(
      api.requisicoes.where(
        (requisicao) =>
            requisicao.method == 'GET' && requisicao.url.path == '/me/foto',
      ),
      isEmpty,
    );
  });
}
