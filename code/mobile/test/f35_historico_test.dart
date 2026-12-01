import 'package:ajuda_ai/coordenacao/configurar_programa.dart';
import 'package:ajuda_ai/services/coordenacao_api.dart';
import 'package:ajuda_ai/tela_historico.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('legado encerrado nunca é apresentado como participação ativa', () {
    final ciclo = CicloParticipacao.fromJson({
      'programa': '2025/2',
      'papel': 'padrinho',
      'status': 'em_andamento',
      'programaEncerrado': true,
      'terminoEm': '2025-12-20T12:00:00Z',
    });
    expect(ciclo.status, StatusCiclo.concluido);
    expect(ciclo.descricao, contains('encerrada'));
    expect(ciclo.detalhes.any((d) => d.$1 == 'Término'), isTrue);
  });

  test('encerramento não inventa decisão nem papel de padrinho', () {
    for (final status in [
      'pendente',
      'em_analise',
      'aprovado',
      'nao_aprovado',
    ]) {
      final ciclo = CicloParticipacao.fromJson({
        'programa': '2025/2',
        'papel': 'candidato',
        'status': status,
        'programaEncerrado': true,
      });
      expect(ciclo.papel, PapelCiclo.candidato);
      if (status == 'pendente' || status == 'em_analise') {
        expect(ciclo.rotuloSituacao, 'Encerrada sem decisão');
        expect(ciclo.descricao, contains('sem decisão'));
      } else if (status == 'aprovado') {
        expect(ciclo.descricao, contains('sem efetivação'));
      } else {
        expect(ciclo.status, StatusCiclo.naoAprovado);
      }
    }
  });

  testWidgets('tela identifica o programa encerrado e sua situação histórica', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: HistoricoParticipacaoPage(
          ciclos: [
            CicloParticipacao.fromJson({
              'programa': '2025/2',
              'papel': 'candidato',
              'status': 'pendente',
              'programaEncerrado': true,
            }),
          ],
        ),
      ),
    );
    expect(find.textContaining('histórico · encerrado'), findsOneWidget);
    expect(find.text('Encerrada sem decisão'), findsOneWidget);
  });

  testWidgets('configuração de programa encerrado bloqueia salvar e campos', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ConfigurarPrograma(
            api: CoordenacaoApi(accessToken: 'teste'),
            programa: const {
              'codigo': '2025/2',
              'etapaAtual': 'encerramento',
              'datas': <String, String>{},
              'vagasApadrinhados': 10,
              'gruposPrevistos': 2,
            },
          ),
        ),
      ),
    );
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNull,
    );
    for (final campo in tester.widgetList<TextField>(find.byType(TextField))) {
      expect(campo.enabled, isFalse);
    }
  });
}
