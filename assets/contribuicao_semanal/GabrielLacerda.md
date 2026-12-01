# Relatório Individual de Contribuição

**Aluno:** Gabriel Lacerda Lemos  
**Projeto:** Ajuda-aí  
**Papel no projeto:** Arquiteto / Desenvolvedor  

## Contribuição

### Sprint 1
#### Semana 1 (04/08 - 11/08)

- Contribuí para a definição do objetivo, dos benefícios, do escopo e do contra-escopo do produto.
- Trabalhei na modelagem 3D no Blender e na definição dos requisitos funcionais e não funcionais.

### Sprint 2
#### Semana 2 (18/08 - 08/09)

- Elaborei slides para a apresentação inicial e contribuí para os wireframes e para os ajustes no PUCMaps.
- Documentei a visão geral da solução e a macroarquitetura, com o diagrama de arquitetura. Atualizei a apresentação escrita, os READMEs e os metadados de citação do projeto. [Modelagem](../../docs/4.modelagem.md) · [Apresentação](../../docs/1.apresentacao.md) · [Citação](../../CITATION.cff)

### Sprint 3
#### Semana 3 (09/09 - 15/09)

- Desenvolvi parte do Mapa da PUC (RF13) e apresentei o andamento na reunião de 14/09. A equipe alinhou a continuidade do desenvolvimento para a Sprint 4. [Ata da reunião](../atas/ATA-15-09-2026.md)
- Preparei o ambiente local com PostgreSQL via Docker Compose e `.env.example`, escrevi testes de widget da tela de login e iniciei a animação pós-login no Flutter. [Registro da branch `perfil-e-web`][web-inicial]

### Sprint 4
#### Semana 4 (16/09 - 22/09)

- Concluí a transição pós-login no Flutter com SVG institucional e testes de widget. Entreguei a configuração do PostgreSQL local e ajustes de build Android na PR `ajuste-login`, que abri e integrei à `main`. [PR #19][pr19]
- Iniciei o frontend em React com as telas de login e inicial e documentei o contexto do produto. [Commit `da12aa3` na branch `perfil-e-web`][web-inicial]

#### Semana 5 (23/09 - 29/09)

- Ajustei o mapa e corrigi com Fernanda Soares os tokens necessários para seu funcionamento. Participei da reunião de 27/09, em que a equipe organizou o trabalho nas jornadas da coordenação, do padrinho e do apadrinhado. [Ata da reunião](../atas/ATA-27-09-2026.md)

#### 30/09 - 06/10

- Ajustei o perfil, a tela inicial e o histórico no Flutter. Trabalhei no painel da coordenação e na tela de resgate, com testes de widget.
- Implementei e integrei telas e serviços de cadastro, perfil, candidaturas e coordenação em React, Flutter e na API, incluindo testes de sessão e de participação. Abri e integrei à `main` a PR de consolidação das telas web e mobile. [PR #20][pr20]

### Sprint 5
#### 13/10 - 19/10

- Implementei cadastro com aprovação pela coordenação, persistência em PostgreSQL/Supabase, requisitos por ciclo e validação de períodos acadêmicos. Integrei o fluxo de primeiro acesso com Microsoft Entra ID e JWT, ajustei sessão e logout no Flutter e disponibilizei contas de demonstração para desenvolvimento. [PR #54][pr54]
- Centralizei o armazenamento no Azure Blob Storage na API NestJS, com suporte a contêineres públicos e privados e URLs temporárias de leitura e upload. [PR #54][pr54]
- Integrei edição de perfil e foto, escolha de participação e candidatura a padrinho, com requisitos por ciclo, janela de inscrições e histórico de respostas. A candidatura aprovada fica aguardando o matching, e a participação ativa começa depois da confirmação do vínculo. Ampliei o gerenciamento de programas e ciclos pela coordenação. [PR #55][pr55]
- Adaptei o PUCMaps ao Ajuda-aí no Flutter, com Mapbox, mapa 2D e 3D, modelos remotos, dados geográficos em PostGIS, busca, geolocalização, rotas comuns e acessíveis com recálculo, PUCStops com XP e integração de eventos, restaurantes e cardápios. Documentei as decisões de arquitetura e a origem dos dados e modelos. [PR #56][pr56] · [Origem do PUCMaps](../../docs/tecnico/origem-pucmaps.md)

#### Semana 8 (20/10 - 27/10)

- Corrigi o matching e o tratamento de respostas e visibilidade dos formulários, com testes de regressão na API e no Flutter. A integração do mapa à `Sprint-5` foi concluída em 20/10. [Commit `bd27a6c`][matching] · [PR #56][pr56]

#### 28/10 - 03/11

- Implementei o feed em tempo real na API, no React e no Flutter, com RabbitMQ, SSE e outbox transacional. Evoluí publicações com imagens, curtidas, comentários e respostas, centralizei os comunicados no feed e ajustei a permissão de publicação dos padrinhos ativos no ciclo. Resolvi conflitos e integrei a entrega à `Sprint-5`. [PR #60][pr60] · [Documentação do feed](../../docs/tecnico/feed.md)
- Revisei e aprovei a PR de correções da equipe. [PR #62][pr62]

#### 04/11 - 11/11

- Implementei o gerenciamento de PUCStops pela coordenação no Flutter e no React, com configuração de XP e seleção de posição no mapa 3D. Adicionei detalhes, imagens e rotas para os locais do campus, com persistência, migrações e testes. [PR #66][pr66]
- Aprovei as PRs da lojinha e da integração da sprint. Integrei a PR #67 à `Sprint-5` e abri e integrei a PR #68, que levou as entregas coletivas da sprint para a `main`. [PR #63][pr63] · [PR #67][pr67] · [PR #68][pr68]

### Sprint 6
#### 11/11 - 17/11

- Atualizei a interface do mapa no Flutter, com locais salvos visíveis e interação de giro para coletar o totem. Ajustei o acesso ao feed, à lojinha e aos totens conforme a participação no ciclo vigente.
- Organizei o feed por semestre e habilitei a consulta de semestres anteriores pela coordenação em modo de leitura. Implementei a lista de curtidas, a exclusão do próprio post e a moderação de comentários. Redesenhei o feed e a navegação no Flutter.
- Separei XP acumulado de moedas de resgate, implementei 10 níveis, limites de ganho por ciclo e orçamento de totens. Adicionei indicadores de nível e moedas, emblemas em pixel art e contas de demonstração com carga de dados idempotente. [PR #69][pr69]

#### 18/11 - 24/11

- Implementei celebrações de subida de nível com animação e som na web e no app, confirmação pela API e painel de QA para simular a progressão. Ajustei a responsividade do feed, a legibilidade do painel e o contraste das interfaces. [PR #74][pr74]
- Preparei a homologação no Azure com Docker, scripts de provisionamento e deploy da API e da web, geração do APK e workflows de CI e deploy. Configurei a separação de ambientes, as verificações de saúde e o login demo com chave digitada na web e no APK. Corrigi o deploy web e o rollback e documentei a hospedagem e a autenticação. [PR #71][pr71]
- Publiquei a versão de 24/11 do Documento de Arquitetura de Software e revisei PRs sobre XP, moedas e resgates, matching e missões com notificações. [DAS de 24/11][arquitetura] · [PR #70][pr70] · [PR #73][pr73] · [PR #75][pr75]

#### 25/11 - 01/12

- Ajustei a migração, os testes e a confirmação das celebrações de nível após a revisão. A entrega foi integrada à `Sprint-6` em 28/11. [PR #74][pr74]
- Revisei as entregas de matching, missões, conquistas, encontros e regras de XP, painel da coordenação, chat e correções de interface. [PR #73][pr73] · [PR #75][pr75] · [PR #76][pr76] · [PR #77][pr77] · [PR #79][pr79] · [PR #72][pr72] · [PR #78][pr78]
- Corrigi a publicação de eventos e o envio de imagens no chat, preservando uploads pendentes e permitindo novas tentativas após falhas. Ajustei a concorrência no resgate da lojinha web, o filtro de recompensas no app e o tratamento de fotos de perfil. As correções entraram na `Sprint-6` em 01/12. [PR #72][pr72] · [PR #78][pr78]
- Na branch `mobile-front`, redesenhei o chat em Flutter e React com personalização de aparência, modo escuro, informações do grupo, participantes, mídias e ampliação de imagens. No Flutter, acrescentei download de imagens do chat, seleção de foto pela galeria, ajustes no seletor de programa da coordenação e testes. Em 01/12, essas alterações constavam nos commits da `mobile-front` à frente da `Sprint-6`. [Comparação das branches][mobile-front]
- Atualizei a modelagem para refletir a API NestJS como monólito modular. Revisei a macroarquitetura e recriei em Mermaid os diagramas de classes, componentes e dados. Conferi com as migrações as relações de apadrinhamento, chat, feed, encontros, gamificação, missões e notificações. [Modelagem](../../docs/4.modelagem.md)
- Revisei a documentação de missões e notificações conforme a API, incluindo a validação dos requisitos, os avisos de encontros e a sincronização na consulta ao sino. Verifiquei o comportamento com 241 testes selecionados da API. [Solução](../../docs/7.solucao.md#missões-e-notificações) · [Regras e rotas](../../docs/tecnico/gamificacao/missoes.md)
- Finalizei a Avaliação da Arquitetura com sete cenários baseados no ATAM, evidências de testes e requisitos pendentes de validação. Consolidei o DAS v1.1 com o estado integrado da Sprint 6, os fluxos de implantação e os riscos operacionais. [Avaliação da Arquitetura](../../docs/8.avaliacao_arquitetura.md) · [DAS v1.1](../../docs/DOCUMENTO_ARQUITETURA_SOFTWARE.md)
- Documentei a versão final dos testes das funcionalidades desejáveis em uma matriz de 20 cenários para os seis requisitos, com resultados esperados, resultados observados e evidências. Executei localmente 282 testes da API e 39 da web, todos aprovados. Conferi os logs do CI para os casos de integração e Flutter e registrei as pendências, incluindo a consulta estruturada de disciplinas do RF010. [Implementação de testes](../../docs/9.testes_funcionalidades_desejaveis.md#testes-desejaveis)

O relatório cobre as contribuições registradas até 01/12/2026. As atividades foram conferidas nas atas, no histórico Git de Gabriel Lacerda Lemos e `Stteinz` e nos pull requests do GitHub. Os períodos sem numeração no relatório agrupam as datas dos registros. A melhoria do mapa de 11/11 consta na Sprint 6 porque foi integrada pela PR #69.

[web-inicial]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/commit/da12aa3
[matching]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/commit/bd27a6c
[arquitetura]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/blob/ab2d03c/docs/DOCUMENTO_ARQUITETURA_SOFTWARE.md
[mobile-front]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/compare/6c21ffe...b4d7670
[pr19]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/19
[pr20]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/20
[pr54]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/54
[pr55]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/55
[pr56]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/56
[pr60]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/60
[pr62]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/62
[pr63]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/63
[pr66]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/66
[pr67]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/67
[pr68]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/68
[pr69]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/69
[pr70]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/70
[pr71]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/71
[pr72]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/72
[pr73]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/73
[pr74]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/74
[pr75]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/75
[pr76]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/76
[pr77]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/77
[pr78]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/78
[pr79]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/pull/79
