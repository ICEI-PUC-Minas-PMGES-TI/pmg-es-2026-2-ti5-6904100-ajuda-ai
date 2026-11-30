import 'package:flutter/material.dart';

import '../services/coordenacao_api.dart';
import '../theme/colors.dart';
import 'componentes_coord.dart';
import 'detalhe_candidatura_coord.dart';
import 'painel_coord.dart';

const _papeis = <(String?, String)>[
  (null, 'Todos os papéis'),
  ('candidato', 'Candidatos'),
  ('padrinho', 'Padrinhos'),
  ('apadrinhado', 'Apadrinhados'),
];

String rotuloSituacaoCoord(String? situacao) => switch (situacao) {
  'nenhuma' => 'Sem participação',
  'candidatura_pendente' => 'Candidatura nova',
  'candidatura_em_analise' => 'Candidatura em análise',
  'candidatura_rejeitada' => 'Candidatura rejeitada',
  'candidatura_aprovada_aguardando_matching' => 'Aprovado aguardando matching',
  'padrinho_ativo' => 'Padrinho ativo',
  'apadrinhado_pendente' => 'Cadastro aguardando aprovação',
  'apadrinhado_rejeitado' => 'Cadastro rejeitado',
  'apadrinhado_aguardando' => 'Aprovado — aguardando matching',
  'apadrinhado_ativo' => 'Apadrinhado com padrinho',
  'concluido' => 'Concluído',
  _ => situacao ?? '',
};

String _normalizar(Object? valor) {
  var texto = '${valor ?? ''}'.toLowerCase();
  const acentos = 'áàâãäéèêëíìîïóòôõöúùûüç';
  const letras = 'aaaaaeeeeiiiiooooouuuuc';
  for (var i = 0; i < acentos.length; i++) {
    texto = texto.replaceAll(acentos[i], letras[i]);
  }
  return texto;
}

class TelaUsuariosCoord extends StatefulWidget {
  const TelaUsuariosCoord({super.key, required this.api, this.programa});
  final CoordenacaoApi api;
  final String? programa;
  @override
  State<TelaUsuariosCoord> createState() => _TelaUsuariosCoordState();
}

class _TelaUsuariosCoordState extends State<TelaUsuariosCoord> {
  List<Map<String, dynamic>> _itens = const [];
  bool _carregando = true;
  String? _erro;
  String? _papel;
  String? _situacao;
  final _busca = TextEditingController();
  int _requisicao = 0;

  @override
  void initState() {
    super.initState();
    _carregar();
  }

  @override
  void didUpdateWidget(covariant TelaUsuariosCoord oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.programa != widget.programa || oldWidget.api != widget.api) {
      _papel = null;
      _situacao = null;
      _busca.clear();
      _carregar();
    }
  }

  @override
  void dispose() {
    _busca.dispose();
    super.dispose();
  }

  Future<void> _carregar() async {
    final atual = ++_requisicao;
    setState(() {
      _carregando = true;
      _erro = null;
      _itens = const [];
    });
    try {
      final lista = await widget.api.usuarios(programa: widget.programa);
      if (!mounted || atual != _requisicao) return;
      setState(() {
        _itens = lista;
        _carregando = false;
      });
    } catch (erro) {
      if (!mounted || atual != _requisicao) return;
      setState(() {
        _erro = mensagemDeErro(erro);
        _carregando = false;
      });
    }
  }

  bool _aguardando(Map<String, dynamic> item) =>
      item['situacao'] == 'apadrinhado_aguardando';

  bool get _temFiltros =>
      _papel != null || _situacao != null || _busca.text.isNotEmpty;

  void _limpar() => setState(() {
    _papel = null;
    _situacao = null;
    _busca.clear();
  });

  void _atalho(String valor) => setState(() {
    if (valor == 'aguardando') {
      _situacao = _situacao == 'apadrinhado_aguardando'
          ? null
          : 'apadrinhado_aguardando';
      _papel = null;
    } else {
      _papel = _papel == valor ? null : valor;
      _situacao = null;
    }
    _busca.clear();
  });

  List<Map<String, dynamic>> get _visiveis {
    final termo = _normalizar(_busca.text.trim());
    return _itens
        .where(
          (item) =>
              (_papel == null || item['papel'] == _papel) &&
              (_situacao == null || item['situacao'] == _situacao) &&
              (termo.isEmpty ||
                  [
                    item['nome'],
                    item['email'],
                    item['curso'],
                    item['grupo'],
                    item['periodo'],
                  ].any((v) => _normalizar(v).contains(termo))),
        )
        .toList();
  }

  Future<void> _filtrar() async {
    var papel = _papel;
    var situacao = _situacao;
    final situacoes = {
      ..._itens.map((i) => '${i['situacao']}'),
      if (_situacao != null) _situacao!,
    }.toList();
    final resultado = await showModalBottomSheet<(String?, String?)>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      builder: (context) => StatefulBuilder(
        builder: (context, atualizar) => SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const TituloPainelCoord(
                  titulo: 'Filtrar participantes',
                  descricao:
                      'Combine papel e situação para encontrar quem procura.',
                ),
                DropdownButtonFormField<String>(
                  initialValue: papel ?? '',
                  isExpanded: true,
                  decoration: const InputDecoration(
                    labelText: 'Papel',
                    border: OutlineInputBorder(),
                  ),
                  items: [
                    for (final (valor, rotulo) in _papeis)
                      DropdownMenuItem(value: valor ?? '', child: Text(rotulo)),
                  ],
                  onChanged: (v) => atualizar(() => papel = v == '' ? null : v),
                ),
                const SizedBox(height: 18),
                DropdownButtonFormField<String>(
                  initialValue: situacao ?? '',
                  isExpanded: true,
                  decoration: const InputDecoration(
                    labelText: 'Situação',
                    border: OutlineInputBorder(),
                  ),
                  items: [
                    const DropdownMenuItem(
                      value: '',
                      child: Text('Todas as situações'),
                    ),
                    for (final v in situacoes)
                      DropdownMenuItem(
                        value: v,
                        child: Text(
                          rotuloSituacaoCoord(v),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                  ],
                  onChanged: (v) =>
                      atualizar(() => situacao = v == '' ? null : v),
                ),
                const SizedBox(height: 24),
                FilledButton(
                  onPressed: () => Navigator.pop(context, (papel, situacao)),
                  style: FilledButton.styleFrom(
                    backgroundColor: AppColors.primary,
                    minimumSize: const Size.fromHeight(46),
                  ),
                  child: const Text('Aplicar filtros'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (resultado != null && mounted) {
      setState(() {
        _papel = resultado.$1;
        _situacao = resultado.$2;
      });
    }
  }

  Future<void> _abrir(Map<String, dynamic> item) async {
    final id = idDe(item);
    if (id == null) return;
    if (_aguardando(item)) {
      final ok = await definirPadrinhoCoord(
        context,
        api: widget.api,
        apadrinhadoId: id,
        nomeApadrinhado: '${item['nome'] ?? ''}',
        programa: widget.programa ?? item['programa'] as String?,
      );
      if (ok && mounted) await _carregar();
      return;
    }
    final alterado = await mostrarDetalheCandidatura(
      context,
      api: widget.api,
      item: item,
      programa: widget.programa,
    );
    if (alterado && mounted) await _carregar();
  }

  Widget _resumo() => LayoutBuilder(
    builder: (context, constraints) {
      final colunas = constraints.maxWidth >= 700 ? 4 : 2;
      return Wrap(
        spacing: 10,
        runSpacing: 10,
        children: [
          for (final (valor, titulo, icone) in [
            ('candidato', 'Candidatos', Icons.assignment_outlined),
            ('padrinho', 'Padrinhos', Icons.person_outline),
            ('apadrinhado', 'Apadrinhados', Icons.people_outline),
            ('aguardando', 'Aguardando padrinho', Icons.link),
          ])
            SizedBox(
              width: (constraints.maxWidth - (colunas - 1) * 10) / colunas,
              child: Builder(
                builder: (context) {
                  final selecionado = valor == 'aguardando'
                      ? _situacao == 'apadrinhado_aguardando'
                      : _papel == valor;
                  final total = _itens
                      .where(
                        (i) => valor == 'aguardando'
                            ? _aguardando(i)
                            : i['papel'] == valor,
                      )
                      .length;
                  return Semantics(
                    selected: selecionado,
                    child: Material(
                      color: selecionado
                          ? const Color(0xFFF1EAFF)
                          : Colors.white,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                        side: BorderSide(
                          color: selecionado
                              ? AppColors.primary
                              : AppAccents.cardBorder,
                        ),
                      ),
                      child: InkWell(
                        onTap: () => _atalho(valor),
                        borderRadius: BorderRadius.circular(12),
                        child: Padding(
                          padding: const EdgeInsets.all(14),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Expanded(
                                    child: Text(
                                      titulo,
                                      style: const TextStyle(
                                        fontSize: 12,
                                        color: corTextoSecundarioCoord,
                                        height: 1.4,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 6),
                                  Icon(
                                    icone,
                                    size: 18,
                                    color: valor == 'aguardando'
                                        ? const Color(0xFF9A6509)
                                        : AppColors.primary,
                                  ),
                                ],
                              ),
                              const SizedBox(height: 12),
                              Text(
                                _carregando || _erro != null ? '—' : '$total',
                                style: TextStyle(
                                  fontSize: 27,
                                  fontWeight: FontWeight.w700,
                                  color: valor == 'aguardando'
                                      ? const Color(0xFF9A6509)
                                      : AppColors.ink,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  );
                },
              ),
            ),
        ],
      );
    },
  );

  @override
  Widget build(BuildContext context) {
    final visiveis = _visiveis;
    return Scaffold(
      backgroundColor: corFundoCoord,
      body: SafeArea(
        child: RefreshIndicator(
          color: AppColors.primary,
          onRefresh: _carregar,
          child: CustomScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            slivers: [
              SliverToBoxAdapter(
                child: Column(
                  children: [
                    const CabecalhoCoord(
                      voltar: true,
                      titulo: 'Usuários',
                      subtitulo: 'Encontre participantes, acompanhe a situação de cada um e gerencie seus vínculos.',
                    ),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 12, 16, 20),
                      child: _resumo(),
                    ),
                    CartaoPainelCoord(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              const Expanded(
                                child: Text(
                                  'Participantes',
                                  style: TextStyle(
                                    fontSize: 16,
                                    fontWeight: FontWeight.w700,
                                    color: AppColors.ink,
                                  ),
                                ),
                              ),
                              if (!_carregando && _erro == null)
                                SeloPainelCoord('${_itens.length}'),
                            ],
                          ),
                          const SizedBox(height: 6),
                          const Text(
                            'Todos os perfis do ciclo, em um só lugar.',
                            style: TextStyle(
                              fontSize: 12,
                              color: corTextoSecundarioCoord,
                            ),
                          ),
                          const SizedBox(height: 16),
                          Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: _busca,
                                  onChanged: (_) => setState(() {}),
                                  decoration: InputDecoration(
                                    hintText: 'Buscar participante…',
                                    prefixIcon: const Icon(
                                      Icons.search,
                                      size: 20,
                                    ),
                                    isDense: true,
                                    border: OutlineInputBorder(
                                      borderRadius: BorderRadius.circular(9),
                                    ),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                              IconButton.outlined(
                                onPressed: _filtrar,
                                tooltip: 'Filtrar participantes',
                                icon: Badge(
                                  isLabelVisible:
                                      _papel != null || _situacao != null,
                                  child: const Icon(
                                    Icons.tune,
                                    color: AppColors.primary,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          if (_temFiltros)
                            Padding(
                              padding: const EdgeInsets.only(top: 12),
                              child: Wrap(
                                spacing: 6,
                                runSpacing: 6,
                                children: [
                                  if (_papel != null)
                                    InputChip(
                                      label: Text(
                                        _papeis
                                            .firstWhere((p) => p.$1 == _papel)
                                            .$2,
                                      ),
                                      onDeleted: () =>
                                          setState(() => _papel = null),
                                    ),
                                  if (_situacao != null)
                                    InputChip(
                                      label: Text(
                                        rotuloSituacaoCoord(_situacao),
                                      ),
                                      onDeleted: () =>
                                          setState(() => _situacao = null),
                                    ),
                                  TextButton.icon(
                                    onPressed: _limpar,
                                    icon: const Icon(Icons.close, size: 15),
                                    label: const Text('Limpar filtros'),
                                  ),
                                ],
                              ),
                            ),
                          if (!_carregando && _erro == null)
                            Padding(
                              padding: const EdgeInsets.only(top: 14),
                              child: Text(
                                '${visiveis.length} ${visiveis.length == 1 ? 'participante encontrado' : 'participantes encontrados'}',
                                style: const TextStyle(
                                  color: corTextoSecundarioCoord,
                                  fontSize: 12,
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              if (_carregando)
                const SliverToBoxAdapter(
                  child: Padding(
                    padding: EdgeInsets.all(32),
                    child: Center(
                      child: CircularProgressIndicator(
                        color: AppColors.primary,
                      ),
                    ),
                  ),
                )
              else if (_erro != null || visiveis.isEmpty)
                SliverToBoxAdapter(
                  child: CartaoPainelCoord(
                    child: Column(
                      children: [
                        Icon(
                          _erro != null
                              ? Icons.cloud_off_outlined
                              : Icons.person_search_outlined,
                          size: 32,
                          color: AppColors.primary,
                        ),
                        const SizedBox(height: 14),
                        Text(
                          _erro ?? 'Nenhum participante encontrado',
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                            color: AppColors.ink,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        const SizedBox(height: 8),
                        if (_erro == null)
                          const Text(
                            'Tente outro nome ou ajuste os filtros da busca.',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              color: corTextoSecundarioCoord,
                              fontSize: 12,
                            ),
                          ),
                        if (_erro != null || _temFiltros)
                          TextButton(
                            onPressed: _erro != null ? _carregar : _limpar,
                            child: Text(
                              _erro != null
                                  ? 'Tentar novamente'
                                  : 'Limpar filtros',
                            ),
                          ),
                      ],
                    ),
                  ),
                )
              else
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                  sliver: SliverList.builder(
                    itemCount: visiveis.length,
                    itemBuilder: (context, i) => _CartaoUsuario(
                      item: visiveis[i],
                      aguardando: _aguardando(visiveis[i]),
                      onAbrir: () => _abrir(visiveis[i]),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _CartaoUsuario extends StatelessWidget {
  const _CartaoUsuario({
    required this.item,
    required this.aguardando,
    required this.onAbrir,
  });
  final Map<String, dynamic> item;
  final bool aguardando;
  final VoidCallback onAbrir;
  @override
  Widget build(BuildContext context) {
    final papel = '${item['papel']}';
    final situacao = '${item['situacao'] ?? ''}';
    final (cor, fundo) = situacao.contains('rejeitad')
        ? (const Color(0xFFAA2544), const Color(0xFFFFEFF3))
        : situacao.contains('pendente') ||
              situacao.contains('analise') ||
              aguardando
        ? (const Color(0xFF8D5900), const Color(0xFFFFF4DC))
        : (const Color(0xFF176C4B), const Color(0xFFE9F7F0));
    return CartaoPainelCoord(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              AvatarCoord(item: item, raio: 19),
              const SizedBox(width: 11),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '${item['nome'] ?? ''}',
                      style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                        color: AppColors.ink,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '${item['email'] ?? ''}',
                      style: const TextStyle(
                        fontSize: 11,
                        color: corTextoSecundarioCoord,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(49, 8, 0, 14),
            child: Text(
              '${item['curso'] ?? 'Curso não informado'}${item['periodo'] == null ? '' : ' · ${item['periodo']}º período'}',
              style: const TextStyle(
                fontSize: 12,
                color: corTextoSecundarioCoord,
                height: 1.5,
              ),
            ),
          ),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              SeloPainelCoord(
                papel == 'padrinho'
                    ? 'Padrinho'
                    : papel == 'apadrinhado'
                    ? 'Apadrinhado'
                    : 'Candidato',
                verde: papel == 'padrinho',
              ),
              if (papel == 'padrinho')
                Text(
                  '${item['apadrinhados'] ?? 0} apadrinhado(s)',
                  style: const TextStyle(
                    fontSize: 11,
                    color: corTextoSecundarioCoord,
                  ),
                ),
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    Icons.groups_outlined,
                    size: 15,
                    color: item['grupo'] != null
                        ? AppColors.primary
                        : corTextoSecundarioCoord,
                  ),
                  const SizedBox(width: 5),
                  Text(
                    '${item['grupo'] ?? 'Sem grupo'}',
                    style: const TextStyle(
                      fontSize: 11,
                      color: corTextoSecundarioCoord,
                    ),
                  ),
                ],
              ),
            ],
          ),
          const SizedBox(height: 12),
          Align(
            alignment: Alignment.centerLeft,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
              decoration: BoxDecoration(
                color: fundo,
                borderRadius: BorderRadius.circular(6),
              ),
              child: Text(
                rotuloSituacaoCoord(situacao),
                style: TextStyle(
                  color: cor,
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
          const SizedBox(height: 12),
          const Divider(height: 1, color: Color(0xFFF0EDF7)),
          const SizedBox(height: 10),
          Align(
            alignment: Alignment.centerRight,
            child: aguardando
                ? FilledButton.icon(
                    onPressed: onAbrir,
                    style: FilledButton.styleFrom(
                      backgroundColor: AppColors.primary,
                    ),
                    icon: const Icon(Icons.link, size: 17),
                    label: const Text('Definir padrinho'),
                  )
                : OutlinedButton.icon(
                    onPressed: onAbrir,
                    icon: const Icon(Icons.arrow_forward, size: 16),
                    label: Text(
                      papel == 'apadrinhado' ? 'Ver perfil' : 'Ver candidatura',
                    ),
                  ),
          ),
        ],
      ),
    );
  }
}
