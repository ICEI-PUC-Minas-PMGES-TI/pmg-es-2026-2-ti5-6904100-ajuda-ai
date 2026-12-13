# Modelos 3D do campus

A versão [2026-09-30-r3](./campus/versions/2026-09-30-r3/models/) reúne os 29 arquivos GLB usados pelo mapa do Ajuda-aí. O aplicativo continua carregando os modelos do Azure Blob Storage. Esta cópia permite recuperar os arquivos e reproduzir a publicação.

| Pasta | Conteúdo | Arquivos |
| --- | --- | ---: |
| [lod0](./campus/versions/2026-09-30-r3/models/lod0/) | Prédios em maior detalhe | 12 |
| [lod1](./campus/versions/2026-09-30-r3/models/lod1/) | Prédios simplificados | 4 |
| [vegetation](./campus/versions/2026-09-30-r3/models/vegetation/) | Árvores | 4 |
| [props](./campus/versions/2026-09-30-r3/models/props/) | Veículos e estruturas esportivas | 8 |
| [pucstops](./campus/versions/2026-09-30-r3/models/pucstops/) | Totem interativo | 1 |

O [manifesto do aplicativo](../../code/mobile/packages/campus_map/assets/data/campus_models.json) registra os caminhos, tamanhos e hashes SHA-256 dos arquivos. Para validar ou republicar esta versão, siga o [guia de publicação](../../docs/tecnico/mapa/assets-pipeline.md) e use `../../../assets/map-assets/campus/versions/2026-09-30-r3` como valor de `--source` a partir de `code/back/api`.

Os modelos derivam do projeto PUCMaps. Consulte os [créditos do PUCMaps e do OpenStreetMap](../../docs/tecnico/origem-pucmaps.md).
