import 'dart:convert';

import 'package:ajuda_ai/services/api_config.dart';
import 'package:ajuda_ai/services/encontros_api.dart';
import 'package:ajuda_ai/services/participacoes_api.dart';
import 'package:ajuda_ai/sessao_usuario.dart';
import 'package:ajuda_ai/tela_encontro_detalhe.dart';
import 'package:ajuda_ai/tela_encontro_novo.dart';
import 'package:ajuda_ai/widgets/painel_notificacoes.dart';
import 'package:campus_map/campus_map.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const id = '6f1c2b0e-3d7a-4c61-9a52-1b8e0f4d2a77';
const posicao = CampusUserLocation(
  latitude: -19.92,
  longitude: -43.98,
  accuracy: 9,
);

Map<String, dynamic> encontro({
  required DateTime abre,
  required DateTime fecha,
  bool podeAlterar = true,
}) => {
  'id': id,
  'organizador': {'nome': 'Thiago'},
  'local': {'pucstopId': 'totem', 'nome': 'Biblioteca', 'ativo': true},
  'inicio': abre.toIso8601String(),
  'fim': fecha.toIso8601String(),
  'agenda': 'agenda-1',
  'checkinAbre': abre.toIso8601String(),
  'checkinFecha': fecha.toIso8601String(),
  'status': 'agendado',
  'souOrganizador': true,
  'podeConfirmarPresenca': true,
  'podeRemarcar': podeAlterar,
  'podeAlterar': podeAlterar,
  'convites': [],
};

Future<void> abrirDetalhe(
  WidgetTester tester,
  Map<String, dynamic> dados,
) async {
  final client = MockClient((_) async => http.Response(jsonEncode(dados), 200));
  SessaoUsuario.atual.configurarApi(
    ParticipacoesApi(client: client)..accessToken = 'jwt',
  );
  addTearDown(SessaoUsuario.atual.limpar);
  await tester.pumpWidget(
    MaterialApp(
      home: TelaEncontroDetalhe(
        id: id,
        api: EncontrosApi(client: client, baseUrl: 'https://api.test'),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  test(
    'cliente usa Bearer, filtros, métodos e coordenadas de check-in',
    () async {
      final pedidos = <http.Request>[];
      final dados = encontro(
        abre: DateTime.utc(2026, 12, 1),
        fecha: DateTime.utc(2026, 12, 2),
      );
      final client = MockClient((pedido) async {
        pedidos.add(pedido);
        if (pedido.url.path.endsWith('/presenca')) {
          return http.Response('{"xpGanho":25}', 200);
        }
        if (pedido.url.path.endsWith('/apadrinhados')) {
          return http.Response('[{"id":7,"nome":"Camila"}]', 200);
        }
        final corpo = pedido.url.queryParameters['quando'] == 'anteriores'
            ? [dados]
            : dados;
        return http.Response(jsonEncode(corpo), 200);
      });
      final api = EncontrosApi(client: client, baseUrl: 'https://api.test');
      expect(
        (await api.listar('jwt', anteriores: true)).single.local,
        'Biblioteca',
      );
      expect(await api.apadrinhados('jwt'), [(id: 7, nome: 'Camila')]);
      await api.salvar('jwt', {
        'pucstopId': 'totem',
        'apadrinhadoIds': [7],
      });
      await api.salvar('jwt', {'descricao': 'Revisão'}, id: id);
      await api.responder('jwt', id, 'aceito', agenda: 'agenda-1');
      await api.cancelar('jwt', id);
      await api.verificarChegada('jwt', id, posicao, agenda: 'agenda-1');
      expect(await api.confirmar('jwt', id, posicao, agenda: 'agenda-1'), 25);
      expect(
        await api.confirmar(
          'jwt',
          id,
          posicao,
          agenda: 'agenda-1',
          codigo: '123456',
        ),
        25,
      );

      expect(pedidos.map((p) => [p.method, p.url.path]), [
        ['GET', '/me/encontros'],
        ['GET', '/me/encontros/apadrinhados'],
        ['POST', '/me/encontros'],
        ['PATCH', '/me/encontros/$id'],
        ['POST', '/me/encontros/$id/responder'],
        ['POST', '/me/encontros/$id/cancelar'],
        ['POST', '/me/encontros/$id/chegada'],
        ['POST', '/me/encontros/$id/presenca'],
        ['POST', '/me/encontros/$id/presenca'],
      ]);
      expect(
        pedidos.every((p) => p.headers['authorization'] == 'Bearer jwt'),
        isTrue,
      );
      expect(jsonDecode(pedidos[4].body), {
        'resposta': 'aceito',
        'agenda': 'agenda-1',
      });
      expect(jsonDecode(pedidos[6].body), {
        'latitude': -19.92,
        'longitude': -43.98,
        'accuracy': 9,
        'agenda': 'agenda-1',
      });
      expect(jsonDecode(pedidos[pedidos.length - 2].body), {
        'latitude': -19.92,
        'longitude': -43.98,
        'accuracy': 9,
        'agenda': 'agenda-1',
      });
      expect(jsonDecode(pedidos.last.body), {
        'latitude': -19.92,
        'longitude': -43.98,
        'accuracy': 9,
        'agenda': 'agenda-1',
        'codigo': '123456',
      });
    },
  );

  test('preserva motivo de recusa e reconhece o link no sino', () async {
    final api = EncontrosApi(
      client: MockClient((pedido) async {
        expect(jsonDecode(pedido.body), {'agenda': 'agenda-1'});
        return http.Response(
          '{"message":"Envie a localização.","motivo":"localizacao-obrigatoria"}',
          422,
        );
      }),
      baseUrl: 'https://api.test',
    );
    await expectLater(
      api.confirmar('jwt', id, null, agenda: 'agenda-1'),
      throwsA(
        isA<ApiException>().having(
          (erro) => erro.motivo,
          'motivo',
          'localizacao-obrigatoria',
        ),
      ),
    );
    expect(encontroDaNotificacao('/encontros/$id'), id);
    expect(encontroDaNotificacao('/missoes'), isNull);
  });

  testWidgets('exibe a janela da API e bloqueia o botão antes da abertura', (
    tester,
  ) async {
    final agora = DateTime.now();
    final dados = encontro(
      abre: agora.add(const Duration(hours: 1)),
      fecha: agora.add(const Duration(hours: 3)),
    );
    final client = MockClient(
      (_) async => http.Response(jsonEncode(dados), 200),
    );
    SessaoUsuario.atual.configurarApi(
      ParticipacoesApi(client: client)..accessToken = 'jwt',
    );
    addTearDown(SessaoUsuario.atual.limpar);
    await tester.pumpWidget(
      MaterialApp(
        home: TelaEncontroDetalhe(
          id: id,
          api: EncontrosApi(client: client, baseUrl: 'https://api.test'),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final botao = tester.widget<FilledButton>(
      find.widgetWithText(FilledButton, 'Verificar chegada'),
    );
    expect(botao.onPressed, isNull);
    expect(
      find.textContaining('Confirmação disponível a partir'),
      findsOneWidget,
    );
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('oferece editar e cancelar só antes de o encontro começar', (
    tester,
  ) async {
    final agora = DateTime.now();
    await abrirDetalhe(
      tester,
      encontro(
        abre: agora.add(const Duration(hours: 1)),
        fecha: agora.add(const Duration(hours: 3)),
      ),
    );
    expect(find.text('Editar encontro'), findsOneWidget);
    expect(find.text('Cancelar encontro'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());

    await abrirDetalhe(
      tester,
      encontro(
        abre: agora.subtract(const Duration(minutes: 1)),
        fecha: agora.add(const Duration(hours: 1)),
      ),
    );
    expect(find.text('Editar encontro'), findsNothing);
    expect(find.text('Cancelar encontro'), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('a resposta ao convite leva a agenda que a tela mostrou', (
    tester,
  ) async {
    final agora = DateTime.now();
    final dados = {
      ...encontro(
        abre: agora.add(const Duration(hours: 1)),
        fecha: agora.add(const Duration(hours: 3)),
        podeAlterar: false,
      ),
      'souOrganizador': false,
      'podeResponder': true,
      'meuConvite': {
        'usuarioId': 9,
        'nome': 'Camila',
        'resposta': 'pendente',
        'presenteEm': null,
      },
    };
    final respostas = <Map<String, dynamic>>[];
    final client = MockClient((pedido) async {
      if (pedido.url.path.endsWith('/responder')) {
        respostas.add(jsonDecode(pedido.body) as Map<String, dynamic>);
      }
      return http.Response(jsonEncode(dados), 200);
    });
    SessaoUsuario.atual.configurarApi(
      ParticipacoesApi(client: client)..accessToken = 'jwt',
    );
    addTearDown(SessaoUsuario.atual.limpar);
    await tester.pumpWidget(
      MaterialApp(
        home: TelaEncontroDetalhe(
          id: id,
          api: EncontrosApi(client: client, baseUrl: 'https://api.test'),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Aceitar convite'));
    await tester.pumpAndSettle();

    expect(respostas, [
      {'resposta': 'aceito', 'agenda': 'agenda-1'},
    ]);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('convite pendente depois da janela não pede para aceitar', (
    tester,
  ) async {
    final agora = DateTime.now();
    await abrirDetalhe(tester, {
      ...encontro(
        abre: agora.subtract(const Duration(hours: 4)),
        fecha: agora.subtract(const Duration(hours: 1)),
        podeAlterar: false,
      ),
      'souOrganizador': false,
      'podeConfirmarPresenca': false,
      'podeResponder': false,
      'meuConvite': {
        'usuarioId': 9,
        'nome': 'Camila',
        'resposta': 'pendente',
        'presenteEm': null,
      },
    });

    expect(find.text('A janela de confirmação terminou.'), findsOneWidget);
    expect(
      find.text('Aceite o convite para confirmar presença.'),
      findsNothing,
    );
    expect(find.text('Aceitar convite'), findsNothing);
    expect(find.text('Convite: Sem resposta'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  group('código do padrinho', () {
    Map<String, dynamic> aberto({required bool organizador}) {
      final agora = DateTime.now();
      return {
        ...encontro(
          abre: agora.subtract(const Duration(minutes: 10)),
          fecha: agora.add(const Duration(minutes: 50)),
          podeAlterar: organizador,
        ),
        'souOrganizador': organizador,
        if (!organizador) ...{
          'podeResponder': true,
          'meuConvite': {
            'usuarioId': 9,
            'nome': 'Camila',
            'resposta': 'aceito',
            'presenteEm': null,
          },
        },
      };
    }

    Future<List<http.Request>> abrir(
      WidgetTester tester,
      Map<String, dynamic> dados, {
      CampusLocationService? localizacao,
      bool foraDoLocal = false,
    }) async {
      final pedidos = <http.Request>[];
      final client = MockClient((pedido) async {
        pedidos.add(pedido);
        if (pedido.url.path.endsWith('/codigo')) {
          return http.Response(
            jsonEncode({
              'codigo': '123456',
              'validoAte': DateTime.now()
                  .add(const Duration(seconds: 30))
                  .toUtc()
                  .toIso8601String(),
              'periodoSegundos': 60,
            }),
            200,
          );
        }
        if (pedido.url.path.endsWith('/presenca')) {
          return http.Response('{"xpGanho": 25}', 200);
        }
        if (pedido.url.path.endsWith('/chegada')) {
          return foraDoLocal
              ? http.Response(
                  '{"motivo":"fora-do-local","message":"Aproxime-se do local do encontro."}',
                  422,
                )
              : http.Response('{"distanciaMetros":0,"raioMetros":60}', 200);
        }
        return http.Response(jsonEncode(dados), 200);
      });
      SessaoUsuario.atual.configurarApi(
        ParticipacoesApi(client: client)..accessToken = 'jwt',
      );
      addTearDown(SessaoUsuario.atual.limpar);
      await tester.pumpWidget(
        MaterialApp(
          home: TelaEncontroDetalhe(
            id: id,
            api: EncontrosApi(client: client, baseUrl: 'https://api.test'),
            localizacao: localizacao ?? _LocalizacaoFixa(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      return pedidos;
    }

    testWidgets(
      'o código continua na tela depois que o padrinho confirma a presença dele',
      (tester) async {
        final dados = aberto(organizador: true)
          ..['organizador'] = {
            'nome': 'Thiago',
            'presenteEm': DateTime.now().toUtc().toIso8601String(),
          };
        await abrir(tester, dados);

        expect(find.text('Sua presença está confirmada.'), findsOneWidget);
        expect(find.text('123 456'), findsOneWidget);
        await tester.pumpWidget(const SizedBox.shrink());
      },
    );

    testWidgets('o padrinho vê o código durante o check-in', (tester) async {
      final pedidos = await abrir(tester, aberto(organizador: true));

      expect(find.text('123 456'), findsOneWidget);
      expect(find.text('Código para os apadrinhados'), findsOneWidget);
      expect(pedidos.where((p) => p.url.path.endsWith('/codigo')).length, 1);
      await tester.pumpWidget(const SizedBox.shrink());
    });

    testWidgets(
      'verifica a chegada e pede o código antes de confirmar com nova localização',
      (tester) async {
        final gps = _LocalizacaoFixa();
        final pedidos = await abrir(
          tester,
          aberto(organizador: false),
          localizacao: gps,
        );
        expect(find.text('Código para os apadrinhados'), findsNothing);
        expect(find.text('Confirmar presença'), findsNothing);

        await tester.tap(
          find.widgetWithText(FilledButton, 'Verificar chegada'),
        );
        await tester.pumpAndSettle();
        expect(find.text('Chegada verificada.'), findsOneWidget);
        expect(find.byType(TextFormField), findsNothing);
        expect(pedidos.where((p) => p.url.path.endsWith('/presenca')), isEmpty);
        expect(gps.leituras, 1);

        await tester.tap(
          find.widgetWithText(FilledButton, 'Confirmar presença'),
        );
        await tester.pumpAndSettle();
        await tester.enterText(find.byType(TextFormField), '123 456');
        await tester.tap(find.widgetWithText(FilledButton, 'Confirmar'));
        await tester.pumpAndSettle();

        final presenca = pedidos.singleWhere(
          (p) => p.url.path.endsWith('/presenca'),
        );
        expect(gps.leituras, 2);
        expect(jsonDecode(presenca.body), {
          'latitude': -19.92,
          'longitude': -43.98,
          'accuracy': 9,
          'codigo': '123456',
          'agenda': 'agenda-1',
        });
        expect(find.textContaining('Você ganhou 25 XP'), findsOneWidget);
        await tester.pumpWidget(const SizedBox.shrink());
      },
    );

    testWidgets('voltar no pedido do código não envia nada', (tester) async {
      final pedidos = await abrir(tester, aberto(organizador: false));

      await tester.tap(find.widgetWithText(FilledButton, 'Verificar chegada'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Confirmar presença'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(TextButton, 'Voltar'));
      await tester.pumpAndSettle();

      expect(pedidos.where((p) => p.url.path.endsWith('/presenca')), isEmpty);
      await tester.pumpWidget(const SizedBox.shrink());
    });

    testWidgets('fora do local, a chegada pode ser tentada de novo', (
      tester,
    ) async {
      final pedidos = await abrir(
        tester,
        aberto(organizador: false),
        foraDoLocal: true,
      );
      await tester.tap(find.widgetWithText(FilledButton, 'Verificar chegada'));
      await tester.pumpAndSettle();

      expect(find.text('Aproxime-se do local do encontro.'), findsOneWidget);
      expect(find.text('Verificar chegada'), findsOneWidget);
      expect(find.text('Confirmar presença'), findsNothing);
      expect(pedidos.where((p) => p.url.path.endsWith('/presenca')), isEmpty);
      await tester.pumpWidget(const SizedBox.shrink());
    });

    testWidgets(
      'permissão negada explica o bloqueio antes de consultar a chegada',
      (tester) async {
        final pedidos = await abrir(
          tester,
          aberto(organizador: false),
          localizacao: _LocalizacaoFixa(status: CampusLocationStatus.denied),
        );
        await tester.tap(
          find.widgetWithText(FilledButton, 'Verificar chegada'),
        );
        await tester.pumpAndSettle();

        expect(
          find.textContaining('Permita o acesso à localização'),
          findsOneWidget,
        );
        expect(find.text('Confirmar presença'), findsNothing);
        expect(pedidos.where((p) => p.url.path.endsWith('/chegada')), isEmpty);
        await tester.pumpWidget(const SizedBox.shrink());
      },
    );
  });

  testWidgets(
    'com a tela aberta, os botões de resposta somem quando o prazo vence',
    (tester) async {
      final agora = DateTime.now();
      final dados = {
        ...encontro(
          abre: agora.subtract(const Duration(hours: 2)),
          fecha: agora.add(const Duration(milliseconds: 1500)),
          podeAlterar: false,
        ),
        'souOrganizador': false,
        'podeResponder': true,
        'podeConfirmarPresenca': false,
        'meuConvite': {
          'usuarioId': 9,
          'nome': 'Camila',
          'resposta': 'pendente',
          'presenteEm': null,
        },
      };
      await abrirDetalhe(tester, dados);
      expect(find.text('Aceitar convite'), findsOneWidget);
      expect(find.text('Convite: Pendente'), findsOneWidget);

      // O relógio de verdade passa do prazo; o timer da tela redesenha.
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 1700)),
      );
      await tester.pump(const Duration(seconds: 2));

      expect(find.text('Aceitar convite'), findsNothing);
      expect(find.text('Recusar convite'), findsNothing);
      expect(find.text('Convite: Sem resposta'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets('preserva a edição e oculta o cancelamento após a realização', (
    tester,
  ) async {
    final agora = DateTime.now();
    await abrirDetalhe(
      tester,
      encontro(
        abre: agora.add(const Duration(minutes: 5)),
        fecha: agora.add(const Duration(hours: 1)),
      )..['realizado'] = true,
    );

    expect(find.text('Encontro realizado.'), findsOneWidget);
    expect(find.text('Editar encontro'), findsOneWidget);
    expect(find.text('Cancelar encontro'), findsNothing);
  });

  test('o que a tela oferece segue o relógio, não só o carregamento', () {
    final base = DateTime.utc(2026, 12, 3, 18);
    final modelo = Encontro.fromJson({
      ...encontro(
        abre: base.subtract(const Duration(minutes: 30)),
        fecha: base.add(const Duration(minutes: 120)),
      ),
      'inicio': base.add(const Duration(minutes: 60)).toIso8601String(),
      'fim': base.add(const Duration(minutes: 90)).toIso8601String(),
      'podeResponder': true,
      'meuConvite': {
        'usuarioId': 9,
        'nome': 'Camila',
        'resposta': 'pendente',
        'presenteEm': null,
      },
    });
    expect(modelo.podeResponderEm(base), isTrue);
    expect(
      modelo.podeResponderEm(base.add(const Duration(minutes: 121))),
      isFalse,
    );
    expect(modelo.podeAlterarEm(base.add(const Duration(minutes: 59))), isTrue);
    expect(
      modelo.podeAlterarEm(base.add(const Duration(minutes: 60))),
      isFalse,
    );
    expect(modelo.rotuloDoMeuConviteEm(base), 'Pendente');
    expect(
      modelo.rotuloDoMeuConviteEm(base.add(const Duration(minutes: 121))),
      'Sem resposta',
    );
    expect(
      modelo.proximaMudancaDepois(base),
      base.add(const Duration(minutes: 60)),
    );
    expect(
      modelo.proximaMudancaDepois(base.add(const Duration(minutes: 60))),
      base.add(const Duration(minutes: 120)),
    );
    expect(
      modelo.proximaMudancaDepois(base.add(const Duration(minutes: 120))),
      isNull,
    );
  });

  test('o calendário do encontro vai até o fim do semestre', () {
    expect(fimDoSemestre(DateTime(2026, 3, 10)), DateTime(2026, 6, 30));
    expect(fimDoSemestre(DateTime(2026, 6, 30, 23)), DateTime(2026, 6, 30));
    expect(fimDoSemestre(DateTime(2026, 7, 1)), DateTime(2026, 12, 31));
    expect(fimDoSemestre(DateTime(2026, 11, 28)), DateTime(2026, 12, 31));
  });
}

class _LocalizacaoFixa implements CampusLocationService {
  _LocalizacaoFixa({this.status = CampusLocationStatus.located});

  final CampusLocationStatus status;
  int leituras = 0;

  @override
  Future<CampusLocationResult> locate() async {
    leituras++;
    return CampusLocationResult(
      status,
      location: status == CampusLocationStatus.located ? posicao : null,
    );
  }

  @override
  Future<bool> openAppSettings() async => false;

  @override
  Future<bool> openLocationSettings() async => false;
}
