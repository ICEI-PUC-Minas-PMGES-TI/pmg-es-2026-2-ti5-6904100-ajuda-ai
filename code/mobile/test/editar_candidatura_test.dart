import 'dart:convert';

import 'package:ajuda_ai/services/participacoes_api.dart';
import 'package:ajuda_ai/sessao_usuario.dart';
import 'package:ajuda_ai/tela_editar_candidatura.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

Map<String, dynamic> _dados({bool editavel = true}) => {
  'tipo': 'padrinho',
  'versao': 1,
  'podeEditar': editavel,
  'motivoBloqueio': editavel ? null : 'Programa histórico encerrado.',
  'perguntas': [],
  'requisitos': [],
  'registro': {
    'respostas': {
      'nome': 'Ana',
      'curso': 'SI',
      'periodo': 3,
      'genero': 'Feminino',
      'motivacao': 'Apoiar alunos.',
      'areas': ['Projetos'],
      'disponibilidade': ['Noite'],
      'bolsistaProuni': false,
      'deOutraCidade': false,
    },
  },
};
void main() {
  tearDown(SessaoUsuario.atual.limpar);
  for (final bloqueada in [false, true]) {
    testWidgets(
      bloqueada
          ? 'histórico mostra respostas e bloqueio sem salvar'
          : 'edição confirma, envia versão base e preserva histórico',
      (tester) async {
        var envios = 0;
        final dados = _dados(editavel: !bloqueada);
        final api =
            ParticipacoesApi(
                baseUrl: '',
                client: MockClient((r) async {
                  if (r.method == 'PATCH') {
                    envios++;
                    final corpo = jsonDecode(r.body) as Map;
                    expect(corpo['programa'], '2026/2');
                    expect(corpo['versaoBase'], 1);
                    expect(corpo['respostas']['motivacao'], 'Nova motivação.');
                    return http.Response(
                      jsonEncode({
                        ...dados,
                        'versao': 2,
                        'registro': {
                          'respostas': {
                            ...corpo['respostas'] as Map,
                            '_servidor': {
                              'edicoes': [
                                {
                                  'versao': 1,
                                  'em': '2026-12-01T12:00:00Z',
                                  'por': 'ana@pucminas.edu.br',
                                  'respostas':
                                      (dados['registro'] as Map)['respostas'],
                                },
                              ],
                            },
                          },
                        },
                      }),
                      200,
                      headers: {'content-type':'application/json; charset=utf-8'},
                    );
                  }
                  return http.Response(
                    jsonEncode(
                      r.url.path == '/cadastro/candidatura' ? dados : {},
                    ),
                    200,
                    headers: {'content-type':'application/json; charset=utf-8'},
                  );
                }),
              )
              ..accessToken = 'jwt'
              ..programa = '2026/2';
        SessaoUsuario.atual.configurarApi(api);
        await tester.pumpWidget(
          const MaterialApp(home: EditarCandidaturaPage()),
        );
        await tester.pumpAndSettle();
        if (bloqueada) {
          expect(find.text('Programa histórico encerrado.'), findsOneWidget);
          expect(find.text('Revisar e salvar alterações'), findsNothing);
          return;
        }
        await tester.enterText(
          find.widgetWithText(TextFormField, 'Motivação'),
          'Nova motivação.',
        );
        await tester.ensureVisible(find.text('Revisar e salvar alterações'));
        await tester.tap(find.text('Revisar e salvar alterações'));
        await tester.pumpAndSettle();
        expect(envios, 0);
        expect(find.text('Confirmar alterações?'), findsOneWidget);
        await tester.tap(find.text('Confirmar'));
        await tester.pumpAndSettle();
        expect(envios, 1);
        expect(
          find.text('Respostas salvas. A candidatura aguarda nova análise.'),
          findsOneWidget,
        );
        expect(find.text('Versão 1'), findsOneWidget);
      },
    );
  }
}
