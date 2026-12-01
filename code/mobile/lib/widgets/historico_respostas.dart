import 'package:flutter/material.dart';

import '../models/preferencia_genero.dart';

const _rotulos = {
  'nome': 'Nome',
  'curso': 'Curso',
  'periodo': 'Período',
  'turno': 'Turno',
  'motivacao': 'Motivação',
  'expectativa': 'Expectativa',
  'experiencias': 'Experiências',
  'outrasInformacoes': 'Outras informações',
  'genero': 'Gênero',
  'areas': 'Áreas',
  'disponibilidade': 'Disponibilidade',
  'bolsistaProuni': 'Bolsista ProUni',
  'deOutraCidade': 'De outra cidade',
  'declaraPrimeiroPeriodo': 'Declara primeiro período',
  'interesses': 'Interesses',
  'requisitos': 'Requisitos',
  'preferenciaGenero': 'Preferência de gênero',
};
String _data(Object? valor) {
  final d = DateTime.tryParse('$valor')?.toLocal();
  return d == null
      ? 'Data não disponível'
      : '${d.day.toString().padLeft(2, '0')}/${d.month.toString().padLeft(2, '0')}/${d.year} ${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
}

String _texto(Object? v) => switch (v) {
  bool b => b ? 'Sim' : 'Não',
  List lista => lista.map(_texto).join(', '),
  Map mapa =>
    mapa['descricao'] != null
        ? '${mapa['descricao']}: ${_texto(mapa['cumpre'])}'
        : mapa['modo'] != null
        ? PreferenciaGenero.fromJson(mapa)?.descricao ?? 'Não informado'
        : mapa.entries.map((e) => '${e.key}: ${_texto(e.value)}').join('; '),
  _ => '${v ?? 'Não informado'}',
};

class HistoricoRespostas extends StatelessWidget {
  const HistoricoRespostas({super.key, required this.respostas});
  final Map<String, dynamic> respostas;
  @override
  Widget build(BuildContext context) {
    final edicoes =
        ((respostas['_servidor'] as Map?)?['edicoes'] as List? ?? [])
            .whereType<Map>();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'Histórico de respostas',
          style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
        ),
        if (edicoes.isEmpty) const Text('Nenhuma alteração registrada.'),
        for (final e in edicoes)
          ExpansionTile(
            title: Text('Versão ${e['versao']}'),
            subtitle: Text('Substituída em ${_data(e['em'])} por ${e['por']}'),
            children: [
              for (final r in (e['respostas'] as Map).entries)
                if (r.key != '_servidor' && r.key != 'extras')
                  ListTile(
                    title: Text(_rotulos[r.key] ?? '${r.key}'),
                    subtitle: Text(_texto(r.value)),
                  ),
              for (final r
                  in ((e['respostas'] as Map)['extras'] as Map? ?? {}).entries)
                ListTile(
                  title: Text(
                    (((e['formulario'] as Map?)?['perguntas'] as List? ?? [])
                                .whereType<Map>()
                                .where((p) => p['id'] == r.key)
                                .firstOrNull?['enunciado'] ??
                            '${r.key}')
                        .toString(),
                  ),
                  subtitle: Text(_texto(r.value)),
                ),
            ],
          ),
      ],
    );
  }
}
