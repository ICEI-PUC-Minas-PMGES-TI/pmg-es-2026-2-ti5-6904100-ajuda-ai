import 'dart:async';

import 'package:ajuda_ai/services/auth_api.dart';
import 'package:ajuda_ai/services/participacoes_api.dart';
import 'package:ajuda_ai/sessao_usuario.dart';
import 'package:ajuda_ai/tela_login.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  final sessao = SessaoUsuario.atual;
  setUp(sessao.limpar);
  tearDown(sessao.limpar);

  void entrar(http.Client client) {
    sessao.configurarApi(
      ParticipacoesApi(client: client, baseUrl: 'http://api.test'),
    );
    sessao.assumirSessao(
      accessToken: 'jwt-atual',
      nome: 'Aluno',
      email: 'aluno@example.test',
    );
  }

  Future<void> abrir(
    WidgetTester tester, {
    String? coordenador,
    http.Client? client,
  }) => tester.pumpWidget(
    MaterialApp(
      home: Builder(
        builder: (context) => Scaffold(
          body: TextButton(
            onPressed: () => encerrarSessao(
              context,
              accessToken: coordenador,
              client: client,
              baseUrl: client == null ? null : 'http://api.test',
            ),
            child: const Text('Sair teste'),
          ),
        ),
      ),
    ),
  );

  for (final status in [200, 401]) {
    testWidgets(
      'confirmação $status encerra no servidor antes de limpar e navegar',
      (tester) async {
        final resposta = Completer<http.Response>();
        var chamadas = 0;
        final client = MockClient((r) {
          chamadas++;
          expect(r.url.path, '/auth/logout');
          expect(r.method, 'POST');
          expect(r.headers['authorization'], 'Bearer jwt-atual');
          return resposta.future;
        });
        entrar(client);
        await abrir(tester);
        await tester.tap(find.text('Sair teste'));
        await tester.pump();
        await tester.tap(find.text('Sair teste'));
        await tester.pump();
        expect(chamadas, 1);
        expect(sessao.accessToken, 'jwt-atual');
        expect(find.byType(LoginPage), findsNothing);
        resposta.complete(http.Response('{"encerrada":true}', status));
        await tester.pumpAndSettle();
        expect(sessao.accessToken, isNull);
        expect(find.byType(LoginPage), findsOneWidget);
      },
    );
  }

  for (final modo in ['offline', '503', 'sem confirmação']) {
    testWidgets(
      '$modo mantém a conta e informa que a saída não foi confirmada',
      (tester) async {
        final client = MockClient((_) async {
          if (modo == 'offline') throw http.ClientException('offline');
          return http.Response('{}', modo == '503' ? 503 : 200);
        });
        entrar(client);
        await abrir(tester);
        await tester.tap(find.text('Sair teste'));
        await tester.pumpAndSettle();
        expect(sessao.accessToken, 'jwt-atual');
        expect(find.byType(LoginPage), findsNothing);
        expect(
          find.textContaining('Não foi possível encerrar a sessão no servidor'),
          findsOneWidget,
        );
      },
    );
  }

  testWidgets(
    'resposta de logout antiga não apaga nem redireciona uma conta nova',
    (tester) async {
      final resposta = Completer<http.Response>();
      final client = MockClient((_) => resposta.future);
      entrar(client);
      await abrir(tester);
      await tester.tap(find.text('Sair teste'));
      await tester.pump();
      sessao.assumirSessao(
        accessToken: 'jwt-novo',
        nome: 'Outra',
        email: 'outra@example.test',
      );
      resposta.complete(http.Response('{"encerrada":true}', 200));
      await tester.pumpAndSettle();
      expect(sessao.accessToken, 'jwt-novo');
      expect(find.byType(LoginPage), findsNothing);
    },
  );

  testWidgets('logout durante onboarding envia o token de cadastro', (
    tester,
  ) async {
    final client = MockClient((r) async {
      expect(r.headers['authorization'], 'Bearer jwt-onboarding');
      return http.Response('{"encerrada":true}', 200);
    });
    sessao.configurarApi(
      ParticipacoesApi(client: client, baseUrl: 'http://api.test'),
    );
    sessao.iniciarOnboarding(
      nome: 'Novo',
      email: 'novo@example.test',
      token: 'jwt-onboarding',
    );
    await abrir(tester);
    await tester.tap(find.text('Sair teste'));
    await tester.pumpAndSettle();
    expect(sessao.onboardingToken, isNull);
    expect(find.byType(LoginPage), findsOneWidget);
  });

  testWidgets(
    'saída da coordenação revoga também a sessão local que será removida',
    (tester) async {
      final tokens = <String?>[];
      final client = MockClient((r) async {
        tokens.add(r.headers['authorization']);
        return http.Response('{"encerrada":true}', 200);
      });
      entrar(client);
      await abrir(tester, coordenador: 'jwt-coord', client: client);
      await tester.tap(find.text('Sair teste'));
      await tester.pumpAndSettle();
      expect(tokens.toSet(), {'Bearer jwt-coord', 'Bearer jwt-atual'});
      expect(sessao.accessToken, isNull);
      expect(find.byType(LoginPage), findsOneWidget);
    },
  );

  test(
    'AuthApi não aceita uma resposta HTML como confirmação de logout',
    () async {
      final api = AuthApi(
        client: MockClient(
          (_) async => http.Response('<html>Login</html>', 200),
        ),
        baseUrl: 'http://api.test',
      );
      await expectLater(api.logout('jwt'), throwsException);
    },
  );
}
