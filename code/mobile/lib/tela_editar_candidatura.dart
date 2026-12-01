import 'package:flutter/material.dart';

import 'sessao_usuario.dart';
import 'models/formulario.dart';
import 'models/preferencia_genero.dart';
import 'widgets/perguntas_adicionais.dart';
import 'widgets/preferencia_genero.dart';
import 'widgets/historico_respostas.dart';

class EditarCandidaturaPage extends StatefulWidget {
  const EditarCandidaturaPage({super.key});
  @override
  State<EditarCandidaturaPage> createState() => _EditarCandidaturaPageState();
}

class _EditarCandidaturaPageState extends State<EditarCandidaturaPage> {
  final _sessao = SessaoUsuario.atual;
  final _form = GlobalKey<FormState>();
  late final String _programa;
  late final String? _token;
  Map<String, dynamic>? _dados;
  Map<String, dynamic> _respostas = {}, _extras = {};
  final Map<String, TextEditingController> _campos = {};
  String? _erro, _aviso;
  bool _salvando = false, _validar = false;
  bool get _vigente =>
      mounted &&
      _sessao.accessToken == _token &&
      _sessao.programaAtual == _programa;
  List<PerguntaFormulario> get _perguntas =>
      (_dados?['perguntas'] as List? ?? [])
          .whereType<Map>()
          .map((p) => PerguntaFormulario.fromJson(Map<String, dynamic>.from(p)))
          .toList();
  @override
  void initState() {
    super.initState();
    _programa = _sessao.programaAtual;
    _token = _sessao.accessToken;
    _carregar();
  }

  @override
  void dispose() {
    for (final c in _campos.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _carregar() async {
    try {
      final d = await _sessao.participacoesApi.edicaoCandidatura(_programa);
      if (!_vigente) return;
      setState(() {
        _dados = d;
        _erro = null;
        _respostas = Map<String, dynamic>.from(
          (d['registro'] as Map)['respostas'] as Map? ?? {},
        )..remove('_servidor');
        _extras = Map<String, dynamic>.from(_respostas['extras'] as Map? ?? {});
        for (final chave in [
          'nome',
          'curso',
          'periodo',
          'turno',
          'motivacao',
          'expectativa',
          'experiencias',
          'outrasInformacoes',
        ]) {
          (_campos[chave] ??= TextEditingController()).text =
              '${_respostas[chave] ?? ''}';
        }
      });
    } catch (e) {
      if (_vigente) setState(() => _erro = e.toString());
    }
  }

  Future<void> _salvar() async {
    setState(() {
      _validar = true;
      _erro = null;
    });
    if (!_form.currentState!.validate() ||
        PerguntasAdicionais.pendentes(_perguntas, _extras).isNotEmpty) {
      return;
    }
    final pref = _respostas['preferenciaGenero'];
    if (pref != null && PreferenciaGenero.fromJson(pref) == null) {
      setState(() => _erro = 'Confira a preferência de gênero.');
      return;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Confirmar alterações?'),
        content: const Text(
          'As respostas anteriores serão preservadas. Sua candidatura voltará a pendente e exigirá nova conferência da coordenação.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancelar'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Confirmar'),
          ),
        ],
      ),
    );
    if (ok != true || !_vigente) return;
    setState(() => _salvando = true);
    try {
      final r = {
        ..._respostas,
        for (final e in _campos.entries) e.key: e.value.text.trim(),
        'periodo': int.tryParse(_campos['periodo']!.text),
        'extras': PerguntasAdicionais.limpar(_perguntas, _extras),
      };
      final d = await _sessao.participacoesApi.editarCandidatura(
        _programa,
        _dados!['versao'] as int,
        r,
      );
      if (!_vigente) return;
      setState(() {
        _dados = d;
        _aviso = 'Respostas salvas. A candidatura aguarda nova análise.';
      });
      await _sessao.sincronizarSituacao(forcar: true);
    } catch (e) {
      if (_vigente) setState(() => _erro = e.toString());
    } finally {
      if (_vigente) setState(() => _salvando = false);
    }
  }

  Widget _campo(
    String chave,
    String titulo, {
    bool obrigatorio = false,
    int? max,
    int linhas = 1,
  }) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: TextFormField(
      enabled: _dados?['podeEditar'] == true && !_salvando,
      controller: _campos[chave],
      maxLines: linhas,
      maxLength: max,
      decoration: InputDecoration(labelText: titulo),
      keyboardType: chave == 'periodo' ? TextInputType.number : null,
      validator: (v) => obrigatorio && (v ?? '').trim().isEmpty
          ? 'Preencha este campo.'
          : null,
    ),
  );
  Widget _multiplo(String chave, String titulo, List<String> opcoes) {
    final valores = List<String>.from(_respostas[chave] as List? ?? []);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(titulo, style: Theme.of(context).textTheme.titleMedium),
        for (final v in {...opcoes, ...valores})
          CheckboxListTile(
            title: Text(v),
            value: valores.contains(v),
            onChanged: (marcado) => setState(() {
              if (marcado == true) {
                valores.add(v);
              } else {
                valores.remove(v);
              }
              _respostas[chave] = valores;
            }),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final d = _dados;
    final padrinho = d?['tipo'] == 'padrinho';
    return Scaffold(
      appBar: AppBar(title: const Text('Respostas da candidatura')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Programa $_programa'),
            if (_erro != null)
              Text(_erro!, style: const TextStyle(color: Colors.red)),
            if (_erro != null)
              TextButton(
                onPressed: _salvando ? null : _carregar,
                child: const Text('Recarregar respostas'),
              ),
            if (_aviso != null) Text(_aviso!),
            if (d == null && _erro == null)
              const CircularProgressIndicator()
            else if (d != null) ...[
              Text('Versão ${d['versao']}. Formulário utilizado na inscrição.'),
              if (d['podeEditar'] != true) Text('${d['motivoBloqueio']}'),
              AbsorbPointer(
                absorbing: _salvando || d['podeEditar'] != true,
                child: Form(
                  key: _form,
                  child: Column(
                    children: [
                      _campo(
                        'nome',
                        'Nome completo',
                        obrigatorio: true,
                        max: 120,
                      ),
                      _campo('curso', 'Curso', obrigatorio: true, max: 120),
                      _campo('periodo', 'Período', obrigatorio: true),
                      _campo('turno', 'Turno', max: 40),
                      DropdownButtonFormField<String>(
                        initialValue: _respostas['genero'] as String?,
                        decoration: const InputDecoration(labelText: 'Gênero'),
                        items:
                            {
                                  'Feminino',
                                  'Masculino',
                                  'Não binário',
                                  'Prefiro não informar',
                                  if (_respostas['genero'] is String)
                                    _respostas['genero'] as String,
                                }
                                .map(
                                  (v) => DropdownMenuItem(
                                    value: v,
                                    child: Text(v),
                                  ),
                                )
                                .toList(),
                        onChanged: (v) => _respostas['genero'] = v,
                        validator: (v) =>
                            v == null ? 'Selecione o gênero.' : null,
                      ),
                      _campo(
                        padrinho ? 'motivacao' : 'expectativa',
                        padrinho ? 'Motivação' : 'Expectativa',
                        obrigatorio: true,
                        max: 500,
                        linhas: 4,
                      ),
                      _campo(
                        padrinho ? 'experiencias' : 'outrasInformacoes',
                        padrinho ? 'Experiências' : 'Outras informações',
                        max: 300,
                        linhas: 3,
                      ),
                      _multiplo('areas', 'Áreas de apoio', [
                        'Rotina universitária',
                        'Disciplinas e provas',
                        'Projetos',
                        'Tecnologia',
                        'Carreira e estágio',
                        'Vida no campus',
                      ]),
                      _multiplo('disponibilidade', 'Disponibilidade', [
                        'Manhã',
                        'Tarde',
                        'Noite',
                        'Fins de semana',
                        'Online',
                      ]),
                      CampoPreferenciaGenero(
                        valor: PreferenciaGenero.fromJson(
                          _respostas['preferenciaGenero'],
                        ),
                        onChanged: (v) => setState(
                          () => _respostas['preferenciaGenero'] = v?.toJson(),
                        ),
                      ),
                      for (final e in {
                        'bolsistaProuni': 'Sou bolsista ProUni',
                        'deOutraCidade': 'Sou de outra cidade',
                        if (!padrinho)
                          'declaraPrimeiroPeriodo':
                              'Declaro que estou no 1º período',
                      }.entries)
                        CheckboxListTile(
                          title: Text(e.value),
                          value: _respostas[e.key] == true,
                          onChanged: (v) =>
                              setState(() => _respostas[e.key] = v),
                        ),
                      for (final r
                          in (d['requisitos'] as List? ?? []).whereType<Map>())
                        CheckboxListTile(
                          title: Text(
                            '${r['descricao']}${r['obrigatorio'] == true ? ' (obrigatório)' : ''}',
                          ),
                          value: (_respostas['requisitos'] as List? ?? [])
                              .whereType<Map>()
                              .any(
                                (x) =>
                                    x['id'] == r['id'] && x['cumpre'] == true,
                              ),
                          onChanged: (v) => setState(
                            () => _respostas['requisitos'] = [
                              ...(_respostas['requisitos'] as List? ?? [])
                                  .whereType<Map>()
                                  .where((x) => x['id'] != r['id']),
                              {'id': r['id'], 'cumpre': v == true},
                            ],
                          ),
                        ),
                      PerguntasAdicionais(
                        perguntas: _perguntas,
                        respostas: _extras,
                        validar: _validar,
                      ),
                      if (d['podeEditar'] == true)
                        FilledButton(
                          onPressed: _salvando ? null : _salvar,
                          child: Text(
                            _salvando
                                ? 'Salvando…'
                                : 'Revisar e salvar alterações',
                          ),
                        ),
                    ],
                  ),
                ),
              ),
              HistoricoRespostas(
                respostas: Map<String, dynamic>.from(
                  (d['registro'] as Map)['respostas'] as Map? ?? {},
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
