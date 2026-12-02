import 'dart:async';

import 'package:campus_map/campus_map.dart';
import 'package:flutter/material.dart';

import 'services/api_config.dart';
import 'services/encontros_api.dart';
import 'sessao_usuario.dart';
import 'tela_encontro_novo.dart';
import 'tela_encontros.dart';
import 'widgets/codigo_do_padrinho.dart';

class TelaEncontroDetalhe extends StatefulWidget {
  const TelaEncontroDetalhe({
    super.key,
    required this.id,
    this.api,
    this.localizacao,
  });

  final String id;
  final EncontrosApi? api;
  final CampusLocationService? localizacao;

  @override
  State<TelaEncontroDetalhe> createState() => _TelaEncontroDetalheState();
}

class _TelaEncontroDetalheState extends State<TelaEncontroDetalhe> {
  late final _api = widget.api ?? EncontrosApi();
  late final _localizacao =
      widget.localizacao ?? GeolocatorCampusLocationService();
  late Future<Encontro> _detalhe;
  late final Timer _relogio;
  Timer? _proximaMudanca;
  bool _ocupado = false;
  String? _agendaDaChegada;
  String? _mensagem;
  String? _erro;

  String get _token =>
      SessaoUsuario.atual.accessToken ??
      (throw const ApiException('Sua sessão expirou.'));

  @override
  void initState() {
    super.initState();
    _detalhe = _carregar();
    _relogio = Timer.periodic(const Duration(seconds: 15), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _relogio.cancel();
    _proximaMudanca?.cancel();
    super.dispose();
  }

  Future<Encontro> _carregar() async {
    _agendaDaChegada = null;
    final encontro = await _api.detalhe(_token, widget.id);
    if (mounted) _agendarProximaMudanca(encontro);
    return encontro;
  }

  /// Redesenha exatamente quando a janela abre, o encontro começa ou a
  /// confirmação fecha: botões de responder, confirmar, editar e o código do
  /// padrinho somem (ou aparecem) na hora, sem esperar o relógio da tela.
  void _agendarProximaMudanca(Encontro encontro) {
    _proximaMudanca?.cancel();
    final momento = encontro.proximaMudancaDepois(DateTime.now());
    if (momento == null) return;
    _proximaMudanca = Timer(
      momento.difference(DateTime.now()) + const Duration(milliseconds: 50),
      () {
        if (!mounted) return;
        setState(() {});
        _agendarProximaMudanca(encontro);
      },
    );
  }

  Future<void> _agir(
    Future<String?> Function() acao, {
    bool atualizarDetalhe = true,
  }) async {
    if (_ocupado) return;
    setState(() {
      _ocupado = true;
      _erro = null;
      _mensagem = null;
    });
    try {
      final mensagem = await acao();
      if (mounted) {
        setState(() {
          _mensagem = mensagem;
          if (atualizarDetalhe) _detalhe = _carregar();
        });
      }
    } on ApiException catch (erro) {
      if (mounted) {
        setState(() {
          _erro = erro.mensagem;
          if (erro.statusCode == 409 ||
              erro.motivo == 'fora-da-janela' ||
              erro.motivo == 'nao-vinculado') {
            _detalhe = _carregar();
          } else if (const {
            'fora-do-local',
            'precisao-insuficiente',
            'localizacao-obrigatoria',
          }.contains(erro.motivo)) {
            _agendaDaChegada = null;
          }
        });
      }
    } catch (erro) {
      if (mounted) setState(() => _erro = erro.toString());
    } finally {
      if (mounted) setState(() => _ocupado = false);
    }
  }

  Future<CampusUserLocation> _lerLocalizacao() async {
    final leitura = await _localizacao.locate();
    final posicao = leitura.location;
    if (leitura.status == CampusLocationStatus.located && posicao != null) {
      return posicao;
    }
    throw ApiException(switch (leitura.status) {
      CampusLocationStatus.serviceDisabled =>
        'Ligue a localização do celular para verificar a chegada.',
      CampusLocationStatus.denied || CampusLocationStatus.deniedForever =>
        'Permita o acesso à localização para verificar a chegada.',
      _ => 'Não foi possível obter sua localização. Tente de novo.',
    }, motivo: 'localizacao-obrigatoria');
  }

  Future<void> _verificarChegada(Encontro encontro) => _agir(() async {
    final posicao = await _lerLocalizacao();
    await _api.verificarChegada(
      _token,
      encontro.id,
      posicao,
      agenda: encontro.agenda,
    );
    if (mounted) setState(() => _agendaDaChegada = encontro.agenda);
    return null;
  }, atualizarDetalhe: false);

  /// O apadrinhado prova que está com o padrinho digitando o código da tela
  /// dele; o padrinho confirma só com a localização. O código é pedido antes
  /// de a tela ficar ocupada: voltar no diálogo não envia nada.
  Future<void> _confirmarPresenca(Encontro encontro) async {
    String? codigo;
    if (!encontro.souOrganizador) {
      codigo = await _pedirCodigo();
      if (codigo == null || !mounted) return;
    }
    await _agir(() => _confirmar(encontro, codigo));
  }

  Future<String?> _confirmar(Encontro encontro, String? codigo) async {
    final posicao = await _lerLocalizacao();
    final xp = await _api.confirmar(
      _token,
      encontro.id,
      posicao,
      agenda: encontro.agenda,
      codigo: codigo,
    );
    unawaited(SessaoUsuario.atual.atualizarXp());
    return xp > 0
        ? 'Presença confirmada. Você ganhou $xp XP.'
        : 'Presença confirmada.';
  }

  Future<String?> _pedirCodigo() => showDialog<String>(
    context: context,
    builder: (_) => const _DialogoCodigo(),
  );

  Future<void> _cancelar() async {
    final sim = await showDialog<bool>(
      context: context,
      builder: (dialogo) => AlertDialog(
        title: const Text('Cancelar encontro?'),
        content: const Text('Os convidados serão avisados.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogo, false),
            child: const Text('Voltar'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogo, true),
            child: const Text('Cancelar encontro'),
          ),
        ],
      ),
    );
    if (sim != true || !mounted) return;
    await _agir(() async {
      await _api.cancelar(_token, widget.id);
      return 'Encontro cancelado.';
    });
  }

  Future<void> _editar(Encontro encontro) async {
    final salvou = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => TelaEncontroNovo(api: _api, encontro: encontro),
      ),
    );
    if (mounted && salvou == true) setState(() => _detalhe = _carregar());
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Detalhe do encontro'),
        actions: [
          IconButton(
            tooltip: 'Atualizar encontro',
            onPressed: _ocupado
                ? null
                : () => setState(() => _detalhe = _carregar()),
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: FutureBuilder<Encontro>(
        future: _detalhe,
        builder: (context, snapshot) {
          final encontro = snapshot.data;
          if (snapshot.hasError) {
            return Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(snapshot.error.toString(), textAlign: TextAlign.center),
                  TextButton(
                    onPressed: () => setState(() => _detalhe = _carregar()),
                    child: const Text('Tentar novamente'),
                  ),
                ],
              ),
            );
          }
          if (encontro == null) {
            return const Center(child: CircularProgressIndicator());
          }
          return _conteudo(encontro);
        },
      ),
    );
  }

  Widget _conteudo(Encontro encontro) {
    final agora = DateTime.now();
    final janela = encontro.janelaAberta(agora);
    final resposta = encontro.meuConvite?.resposta;
    final podeVerificarChegada = encontro.podeConfirmar && janela;
    final chegadaVerificada =
        podeVerificarChegada && _agendaDaChegada == encontro.agenda;
    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        Text(encontro.local, style: Theme.of(context).textTheme.headlineSmall),
        if (!encontro.localAtivo) const Text('Este PucStop foi desativado.'),
        Text('Início: ${horarioEncontro(context, encontro.inicio)}'),
        Text('Fim: ${horarioEncontro(context, encontro.fim)}'),
        Text('Organizador: ${encontro.organizador}'),
        if (encontro.descricao?.isNotEmpty == true) Text(encontro.descricao!),
        if (encontro.cancelado)
          const Text('Encontro cancelado.')
        else if (encontro.realizado)
          const Text('Encontro realizado.'),
        if (encontro.souOrganizador)
          for (final convite in encontro.convites)
            ListTile(
              title: Text(convite.nome),
              trailing: Text(convite.presente ? 'Presente' : convite.rotulo),
            ),
        if (encontro.rotuloDoMeuConviteEm(agora) != null)
          Text('Convite: ${encontro.rotuloDoMeuConviteEm(agora)}'),
        if (encontro.podeResponderEm(agora))
          Wrap(
            spacing: 8,
            children: [
              if (resposta != 'aceito')
                OutlinedButton(
                  onPressed: _ocupado
                      ? null
                      : () => _agir(() async {
                          await _api.responder(
                            _token,
                            encontro.id,
                            'aceito',
                            agenda: encontro.agenda,
                          );
                          return 'Convite aceito.';
                        }),
                  child: const Text('Aceitar convite'),
                ),
              if (resposta != 'recusado')
                OutlinedButton(
                  onPressed: _ocupado
                      ? null
                      : () => _agir(() async {
                          await _api.responder(
                            _token,
                            encontro.id,
                            'recusado',
                            agenda: encontro.agenda,
                          );
                          return 'Convite recusado.';
                        }),
                  child: const Text('Recusar convite'),
                ),
            ],
          ),
        // O código fica na tela durante toda a janela, mesmo depois que o
        // padrinho confirma a própria presença: é dele que os apadrinhados
        // precisam para confirmar a deles.
        if (encontro.souOrganizador && !encontro.cancelado && janela) ...[
          const SizedBox(height: 12),
          CodigoDoPadrinho(
            key: ValueKey('codigo-${encontro.id}'),
            carregar: () => _api.codigoPresenca(_token, encontro.id),
          ),
        ],
        if (encontro.presente)
          const Text('Sua presença está confirmada.')
        else if (!encontro.cancelado) ...[
          const SizedBox(height: 12),
          if (chegadaVerificada) const Text('Chegada verificada.'),
          FilledButton(
            onPressed: _ocupado || !podeVerificarChegada
                ? null
                : chegadaVerificada
                ? () => _confirmarPresenca(encontro)
                : () => _verificarChegada(encontro),
            child: Text(
              chegadaVerificada ? 'Confirmar presença' : 'Verificar chegada',
            ),
          ),
          // Janela fechada vem primeiro: depois dela o convite também não
          // aceita resposta, e pedir para aceitar seria uma instrução impossível.
          if (agora.isAfter(encontro.checkinFecha))
            const Text('A janela de confirmação terminou.')
          else if (!encontro.podeConfirmar && encontro.podeResponderEm(agora))
            const Text('Aceite o convite para confirmar presença.')
          else if (!janela)
            Text(
              'Confirmação disponível a partir de ${horarioEncontro(context, encontro.checkinAbre)}.',
            ),
        ],
        if (encontro.podeAlterarEm(agora)) ...[
          const SizedBox(height: 8),
          OutlinedButton(
            onPressed: _ocupado ? null : () => _editar(encontro),
            child: const Text('Editar encontro'),
          ),
          if (!encontro.realizado)
            TextButton(
              onPressed: _ocupado ? null : _cancelar,
              child: const Text('Cancelar encontro'),
            ),
        ],
        if (_ocupado) const LinearProgressIndicator(),
        if (_mensagem != null) Text(_mensagem!),
        if (_erro != null)
          Text(
            _erro!,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
      ],
    );
  }
}

/// Pede o código do padrinho. Dono do próprio controller: ele só é descartado
/// quando o diálogo sai da tela (depois da animação de fechar).
class _DialogoCodigo extends StatefulWidget {
  const _DialogoCodigo();

  @override
  State<_DialogoCodigo> createState() => _DialogoCodigoState();
}

class _DialogoCodigoState extends State<_DialogoCodigo> {
  final _campo = TextEditingController();
  final _formulario = GlobalKey<FormState>();

  @override
  void dispose() {
    _campo.dispose();
    super.dispose();
  }

  String get _digitos => _campo.text.replaceAll(' ', '');

  void _enviar() {
    if (_formulario.currentState?.validate() != true) return;
    Navigator.pop(context, _digitos);
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Código do padrinho'),
      content: Form(
        key: _formulario,
        child: TextFormField(
          controller: _campo,
          autofocus: true,
          keyboardType: TextInputType.number,
          maxLength: 7,
          decoration: const InputDecoration(
            labelText: 'Código de 6 dígitos',
            helperText: 'Aparece no app do seu padrinho.',
          ),
          onFieldSubmitted: (_) => _enviar(),
          validator: (_) => RegExp(r'^\d{6}$').hasMatch(_digitos)
              ? null
              : 'Digite os 6 dígitos.',
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Voltar'),
        ),
        FilledButton(onPressed: _enviar, child: const Text('Confirmar')),
      ],
    );
  }
}
