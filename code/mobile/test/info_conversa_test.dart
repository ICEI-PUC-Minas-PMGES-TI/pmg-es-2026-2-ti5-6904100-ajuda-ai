import 'dart:convert';

import 'package:ajuda_ai/services/chat_api.dart';
import 'package:ajuda_ai/tela_conversas.dart';
import 'package:ajuda_ai/tela_info_conversa.dart';
import 'package:ajuda_ai/widgets/chat_visual.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

http.Response json(Object valor) => http.Response(
  jsonEncode(valor),
  200,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Map<String, dynamic> grupo() => {
  'id': 7,
  'tipo': 'coletivo',
  'titulo': 'Grupo-16',
  'programa': '2026/2',
  'podeEnviar': true,
  'minhaParticipacaoId': 100,
  'minhasParticipacoesIds': [100],
  'participantes': [
    {
      'participacaoId': 1,
      'nome': 'demo.mariana.lopes@pucminas.edu.br',
      'papel': 'padrinho',
    },
    {'participacaoId': 100, 'nome': 'Helena Prado', 'papel': 'apadrinhado'},
  ],
};

void main() {
  tearDown(() => PreferenciasChat.aparencia.value = const AparenciaChat());

  test('grupo automático recebe o nome do padrinho', () {
    expect(tituloConversaChat(grupo()), 'Grupo de Mariana Lopes');
  });

  testWidgets('mostra participantes da API e as fotos do histórico', (
    tester,
  ) async {
    final pedidos = <String>[];
    final api = ChatApi(
      token: () => 'jwt',
      baseUrl: '',
      client: MockClient((pedido) async {
        pedidos.add(pedido.url.toString());
        if (pedido.url.path.endsWith('/participantes')) {
          return json([
            {
              'participacaoId': 1,
              'nome': 'Mariana Lopes',
              'email': 'mariana@pucminas.edu.br',
              'papel': 'padrinho',
            },
            {
              'participacaoId': 100,
              'nome': 'Helena Prado',
              'email': 'helena@pucminas.edu.br',
              'papel': 'apadrinhado',
            },
            {
              'participacaoId': 101,
              'nome': 'Igor Fonseca',
              'email': 'igor@pucminas.edu.br',
              'papel': 'apadrinhado',
            },
          ]);
        }
        return json({
          'mensagens': [
            {
              'id': 3,
              'texto': 'Imagem',
              'temImagem': true,
              'imagemUrl': '',
              'criadaEm': '2026-12-01T10:00:00Z',
            },
            {
              'id': 4,
              'texto': 'oi',
              'temImagem': false,
              'criadaEm': '2026-12-01T10:01:00Z',
            },
          ],
          'temMais': false,
        });
      }),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TelaInfoConversa(api: api, chat: grupo(), meusIds: const [100]),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Dados do grupo'), findsOneWidget);
    expect(find.text('Mariana Lopes'), findsOneWidget);
    expect(find.text('Helena Prado (você)'), findsOneWidget);
    expect(find.text('Igor Fonseca'), findsOneWidget);
    expect(find.text('Padrinho'), findsOneWidget);
    expect(find.text('Apadrinhado'), findsNWidgets(2));
    // Uma foto encontrada no histórico (a mensagem de texto não entra).
    expect(find.byIcon(Icons.image_not_supported_outlined), findsOneWidget);
    expect(pedidos.any((u) => u.contains('/chats/7/participantes')), isTrue);
    expect(pedidos.any((u) => u.contains('/chats/7/mensagens')), isTrue);
  });

  testWidgets('tema escuro aplica a paleta escura na lista de conversas', (
    tester,
  ) async {
    PreferenciasChat.aparencia.value = const AparenciaChat(
      tema: TemaChat.escuro,
    );
    final api = ChatApi(
      token: () => 'jwt',
      baseUrl: '',
      client: MockClient((_) async => json([grupo()])),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TelaConversas(api: api, programa: '2026/2'),
      ),
    );
    await tester.pumpAndSettle();
    final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
    expect(scaffold.backgroundColor, PaletaChat.escuroPadrao.tela);
    expect(find.text('Grupo de Mariana Lopes'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
