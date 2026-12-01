import 'dart:typed_data';

import 'package:ajuda_ai/services/galeria.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const canal = MethodChannel('br.pucminas.ajuda_ai/galeria');
  final png = Uint8List.fromList([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, //
  ]);

  tearDown(() {
    usarGaleriaNativa = () => false;
    seletorAlternativoImagem = ({required int? limiteBytes}) async => null;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(canal, null);
  });

  test('no Android usa a galeria nativa e devolve nome e bytes', () async {
    usarGaleriaNativa = () => true;
    MethodCall? chamada;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(canal, (call) async {
          chamada = call;
          return {'nome': 'foto.png', 'tipo': 'image/png', 'bytes': png};
        });

    final imagem = await escolherImagemDaGaleria(limiteBytes: 1024);

    expect(chamada?.method, 'escolherImagem');
    expect(chamada?.arguments, {'limiteBytes': 1024});
    expect(imagem?.nome, 'foto.png');
    expect(imagem?.bytes, png);
  });

  test('imagem acima do limite na galeria vira erro próprio', () async {
    usarGaleriaNativa = () => true;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(canal, (call) async {
          throw PlatformException(code: 'muito_grande');
        });

    await expectLater(
      escolherImagemDaGaleria(limiteBytes: 10),
      throwsA(isA<ImagemGrandeDemaisException>()),
    );
  });

  test('sem app de galeria usa o seletor do sistema', () async {
    usarGaleriaNativa = () => true;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(canal, (call) async {
          throw PlatformException(code: 'sem_galeria');
        });
    seletorAlternativoImagem = ({required int? limiteBytes}) async =>
        FilePickerResult([
          PlatformFile(name: 'sistema.png', size: png.length, bytes: png),
        ]);

    final imagem = await escolherImagemDaGaleria();

    expect(imagem?.nome, 'sistema.png');
  });

  test('seletor do sistema respeita o limite antes de ler', () async {
    seletorAlternativoImagem = ({required int? limiteBytes}) async =>
        FilePickerResult([
          PlatformFile(
            name: 'grande.png',
            size: 50,
            readStream: Stream.value(List.filled(50, 0)),
          ),
        ]);

    await expectLater(
      escolherImagemDaGaleria(limiteBytes: 10),
      throwsA(isA<ImagemGrandeDemaisException>()),
    );
  });

  test('reconhece PNG, JPEG e WebP pela assinatura', () {
    expect(imagemPngJpegOuWebp(png), isTrue);
    expect(imagemPngJpegOuWebp(Uint8List.fromList([0xff, 0xd8, 0xff, 0])), isTrue);
    expect(
      imagemPngJpegOuWebp(Uint8List.fromList('RIFF0000WEBP'.codeUnits)),
      isTrue,
    );
    expect(imagemPngJpegOuWebp(Uint8List.fromList('GIF89a'.codeUnits)), isFalse);
  });
}
