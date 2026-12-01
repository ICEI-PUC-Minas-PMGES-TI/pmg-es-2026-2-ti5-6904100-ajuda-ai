import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Imagem escolhida pelo usuário, já lida em memória.
class ImagemEscolhida {
  const ImagemEscolhida({required this.nome, required this.bytes});

  final String nome;
  final Uint8List bytes;
}

/// A imagem passou do limite pedido; nada foi carregado além dele.
class ImagemGrandeDemaisException implements Exception {
  const ImagemGrandeDemaisException();

  @override
  String toString() => 'A imagem escolhida passa do tamanho permitido.';
}

const _canal = MethodChannel('br.pucminas.ajuda_ai/galeria');

/// Seletor usado quando a galeria nativa não está disponível. Substituível
/// em testes.
@visibleForTesting
Future<FilePickerResult?> Function({required int? limiteBytes})
seletorAlternativoImagem = _seletorPadrao;

/// Permite simular a plataforma nos testes.
@visibleForTesting
bool Function() usarGaleriaNativa = () =>
    !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

Future<FilePickerResult?> _seletorPadrao({required int? limiteBytes}) =>
    FilePicker.pickFiles(type: FileType.image, withReadStream: true);

/// Abre a galeria do aparelho (Android) para escolher uma imagem. Retorna
/// null se a pessoa cancelar. Sem app de galeria, ou fora do Android, usa o
/// seletor de imagens do sistema.
Future<ImagemEscolhida?> escolherImagemDaGaleria({int? limiteBytes}) async {
  if (usarGaleriaNativa()) {
    try {
      final resposta = await _canal.invokeMapMethod<String, Object?>(
        'escolherImagem',
        {'limiteBytes': limiteBytes ?? 0},
      );
      if (resposta == null) return null;
      final bytes = resposta['bytes'];
      if (bytes is! Uint8List || bytes.isEmpty) return null;
      return ImagemEscolhida(
        nome: (resposta['nome'] as String?) ?? 'imagem',
        bytes: bytes,
      );
    } on PlatformException catch (erro) {
      if (erro.code == 'muito_grande') throw const ImagemGrandeDemaisException();
      if (erro.code != 'sem_galeria') rethrow;
    } on MissingPluginException {
      // Engine sem o canal (ex.: testes): segue para o seletor do sistema.
    }
  }
  final resultado = await seletorAlternativoImagem(limiteBytes: limiteBytes);
  if (resultado == null || resultado.files.isEmpty) return null;
  final arquivo = resultado.files.first;
  if (limiteBytes != null && arquivo.size > limiteBytes) {
    throw const ImagemGrandeDemaisException();
  }
  final bytes =
      arquivo.bytes ??
      await _lerComLimite(arquivo.readStream, limiteBytes: limiteBytes);
  if (bytes == null || bytes.isEmpty) return null;
  return ImagemEscolhida(nome: arquivo.name, bytes: bytes);
}

/// A galeria aceita qualquer imagem (HEIC, GIF…); o chat só envia o que a API
/// aceita, conferido pela assinatura do arquivo como no backend.
bool imagemPngJpegOuWebp(Uint8List bytes) {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  bool comeca(List<int> assinatura, [int inicio = 0]) {
    if (bytes.length < inicio + assinatura.length) return false;
    for (var i = 0; i < assinatura.length; i++) {
      if (bytes[inicio + i] != assinatura[i]) return false;
    }
    return true;
  }

  return comeca(png) ||
      comeca(const [0xff, 0xd8, 0xff]) ||
      (comeca('RIFF'.codeUnits) && comeca('WEBP'.codeUnits, 8));
}

Future<Uint8List?> _lerComLimite(
  Stream<List<int>>? stream, {
  required int? limiteBytes,
}) async {
  if (stream == null) return null;
  final bytes = BytesBuilder(copy: false);
  await for (final parte in stream) {
    if (limiteBytes != null && bytes.length + parte.length > limiteBytes) {
      throw const ImagemGrandeDemaisException();
    }
    bytes.add(parte);
  }
  return bytes.takeBytes();
}
