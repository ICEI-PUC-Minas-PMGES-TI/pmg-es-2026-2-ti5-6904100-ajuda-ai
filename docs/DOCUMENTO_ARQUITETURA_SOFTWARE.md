# Documento de Arquitetura de Software — Ajuda-aí

**Versão 1.1 final · 01/12/2026**  
Engenharia de Software — PUC Minas, Campus Coração Eucarístico · TI5 · 2026/2

**Equipe** — Arthur Gonçalves Vieira, Arthur Henrique de Lima Santos, Fernanda Soares Oliveira Cunha, Gabriel Lacerda Lemos, Luiz Arthur Costa e Costa e Matheus Guilherme Viana Pereira.  
**Orientadores** — Leonardo Vilela Cardoso, João Paulo Carneiro Aramuni e Artur Martins Mol.

## Histórico e escopo

| Versão | Data | Escopo |
| --- | --- | --- |
| 0.x | Setembro a novembro de 2026 | Proposta acadêmica, capítulos iniciais e registros de decisões arquiteturais. |
| 1.0 | 24/11/2026 | Arquitetura e propostas de integração na época. [Documento de 24/11][das-anterior] |
| **1.1** | **01/12/2026** | Arquitetura consolidada após a integração da Sprint 6, com rastreabilidade dos requisitos e resultados verificados. |

A base integrada é a `Sprint-6` em `6c21ffe`. A revisão também inspecionou `mobile-front` em `9a7c32f`, com alterações de interface e documentação. As verificações de código, Git e CI permitem afirmar o que foi integrado. O estado de implantação vem do registro de homologação, cuja revisão publicada em 21/11 é anterior ao fechamento da sprint. [Base integrada][sprint6] · [Revisão da branch de interface][mobile-front] · [Histórico de homologação](tecnico/infraestrutura/hospedagem.md#2-situação-atual)

## Sumário

1. [Introdução](#1-introdução)
2. [Visão geral](#2-visão-geral)
3. [Requisitos e evidências](#3-requisitos-e-evidências)
4. [Restrições e evolução](#4-restrições-e-evolução)
5. [Visão lógica](#5-visão-lógica)
6. [Visão de processos](#6-visão-de-processos)
7. [Visão de dados](#7-visão-de-dados)
8. [Implantação e operação](#8-implantação-e-operação)
9. [Segurança e controles transversais](#9-segurança-e-controles-transversais)
10. [Decisões arquiteturais](#10-decisões-arquiteturais)
11. [Estado de integração](#11-estado-de-integração)
12. [Avaliação da arquitetura](#12-avaliação-da-arquitetura)
13. [Verificação e testes](#13-verificação-e-testes)
14. [Riscos e validações pendentes](#14-riscos-e-validações-pendentes)
15. [Referências](#15-referências)

## 1. Introdução

O Ajuda-aí apoia o ingresso de alunos na universidade. A coordenação administra os ciclos e as candidaturas, forma grupos e acompanha os vínculos. Padrinhos e apadrinhados usam o feed, o chat e os encontros para se comunicar. O mapa do campus apoia a localização e o deslocamento. Missões, conquistas, XP e moedas registram a participação e alimentam a lojinha. [Visão do produto](2.nosso_produto.md) · [Solução](7.solucao.md)

As decisões arquiteturais priorizam a autorização por perfil e vínculo, a consistência de operações concorrentes, a atualização de feed e chat e uma implantação que a equipe consiga operar durante a disciplina.

## 2. Visão geral

O app Flutter e a web React consomem uma API NestJS sobre HTTPS. A API é um monólito modular e fornece REST com JSON e conexões autenticadas de Server-Sent Events (SSE). O PostgreSQL é a fonte dos dados transacionais, e o PostGIS dá suporte ao domínio geográfico. RabbitMQ distribui eventos de feed e chat entre instâncias da API. O Azure Blob Storage armazena arquivos, e o Mapbox fornece o mapa base à web e ao app. [Macroarquitetura e componentes](4.modelagem.md#visão-geral-da-solução)

Os manifestos usam NestJS 12 e TypeORM 1.1 na API, React 19 e Vite 7 na web e Dart 3.13 no app. O CI fixa Node.js 24 e Flutter 3.47.0. O Compose local fornece PostgreSQL 16 com PostGIS 3.5 e RabbitMQ 4. [Dependências da API](../code/back/api/package.json) · [Dependências web](../code/front/package.json) · [Dependências mobile](../code/mobile/pubspec.yaml) · [Compose](../code/docker-compose.yml)

```mermaid
flowchart LR
    Alunos["Padrinhos e apadrinhados"]
    Coord["Coordenação"]
    Web["Aplicação web React"]
    App["App Flutter"]
    API["API NestJS — monólito modular"]
    DB[("PostgreSQL com PostGIS")]
    Rabbit["RabbitMQ"]
    Blob["Azure Blob Storage"]
    Mapbox["Mapbox"]
    Entra["Microsoft Entra ID"]

    Alunos --> Web
    Alunos --> App
    Coord --> Web
    Coord --> App
    Web -->|HTTPS e JSON| API
    App -->|HTTPS e JSON| API
    API -->|SSE autenticado| Web
    API -->|SSE autenticado| App
    API --> DB
    API <-->|eventos de feed e chat| Rabbit
    API --> Blob
    App --> Mapbox
    Web --> Mapbox
    App -->|modelos 3D públicos| Blob
    Web -.->|login institucional quando configurado| Entra
    App -.->|login institucional quando configurado| Entra
    API -.->|chaves para validar o token Microsoft| Entra
```

## 3. Requisitos e evidências

### 3.1. Requisitos funcionais

| ID | Capacidade | Implementação e situação |
| --- | --- | --- |
| RF001 | Login e identificação de perfil | `/auth/login` integra o fluxo Microsoft Entra ID e emite JWT de aplicação. O login demo protegido é o fluxo documentado de homologação. A autenticação institucional com conta real permanece sem validação ponta a ponta. |
| RF002 | Perfil | Consulta e edição pelos endpoints de `/me`, com tratamento de foto no armazenamento privado. |
| RF003 | Elegibilidade e aprovação | Configuração de requisitos e formulários por ciclo. A coordenação analisa candidaturas e registra a decisão, preservando o contexto das respostas. |
| RF004 | Gerenciamento de vínculos | O matching confirma, encerra e transfere vínculos e mantém histórico de alterações. |
| RF005 | Critérios de compatibilidade | Catálogo e configuração de critérios usados pelo cálculo de compatibilidade. |
| RF006 | Sugestões de matching | Execução do cálculo em worker e apresentação das sugestões para revisão pela coordenação. |
| RF007 | Grupos e capacidade | Grupos vinculados ao padrinho no ciclo. A capacidade configurada orienta a formação e a manutenção dos vínculos. |
| RF008 | Chat privado e coletivo | Chat integrado com histórico por período autorizado, mídia, recibos por destinatário, outbox, RabbitMQ e SSE. A personalização de aparência consta em `mobile-front`. |
| RF009 | Comunicados | Feed por ciclo, com publicações de coordenação e permissões de edição e administração. |
| RF010 | Dicas e disciplinas | **Parcial.** O feed oferece publicações de dicas acadêmicas e interações. O requisito de consulta estruturada das disciplinas permanece sem evidência de um catálogo próprio. |
| RF011 | Gamificação | XP, níveis, moedas, celebrações, PUCStops, missões, conquistas, regras de ganho e resgates. |
| RF012 | Notificações | `/me/notificacoes` lista avisos do sino. Mensagens e comunicados têm atualização nos próprios fluxos de chat e feed. |
| RF013 | Mapa da PUC | Mapa do campus na web e no app, com visualização, busca e conteúdo. O app incorpora o pacote `campus_map`. |

[Requisitos do projeto](3.requisitos.md) · [Modelagem](4.modelagem.md) · [Solução](7.solucao.md)

### 3.2. Requisitos não funcionais

| ID | Atributo | Evidência e limite |
| --- | --- | --- |
| RNF001 | Autenticação e autorização | Políticas da API testadas por perfil, participação e vínculo. Login institucional real pendente. |
| RNF002 | Usabilidade | Avaliação heurística registra problemas de consistência e prevenção de erros. A validação com usuários nas jornadas críticas permanece pendente. |
| RNF003 | Adequação web e mobile | Testes do painel responsivo e de interfaces Flutter. A avaliação de teclado, leitor de tela e ampliação ainda é parcial. |
| RNF004 | 500 usuários simultâneos | **Pendente.** A distribuição entre instâncias passou nos casos de integração. Falta medir capacidade com carga representativa. |
| RNF005 | Tempo real | Chat e feed atualizam por SSE. A reconexão e a recuperação de mensagens são verificadas por testes. A latência ponta a ponta permanece sem medição representativa. |
| RNF006 | Proteção de dados privados | JWT, escopo por vínculo, HTTPS e URLs temporárias para mídias privadas. |
| RNF007 | Integridade dos dados | Transações, restrições e testes de vínculos, grupos, saldo, estoque e desfechos de resgate. |
| RNF008 | Tolerância a falhas | As outboxes preservam eventos e permitem reenvio. A operação sob interrupção prolongada em homologação ainda precisa de medição. |
| RNF009 | Capacidade de evolução | Domínios agrupados em módulos e esquemas. A expansão operacional depende de medições da API, do banco e do broker. |
| RNF010 | Concorrência | Testes em PostgreSQL cobrem transferências, resgates e processamento concorrente de eventos nos casos exercitados. |
| RNF011 | Testes automatizados | O CI executa verificações de API, web, Flutter e integrações. A suíte completa do Flutter registrou duas falhas na execução de referência. |

[Avaliação ATAM e evidências](8.avaliacao_arquitetura.md#avaliacao)

## 4. Restrições e evolução

| Decisão da proposta inicial | Arquitetura entregue | Efeito observado |
| --- | --- | --- |
| Microsserviços e API Gateway dedicado | API NestJS implantada como monólito modular, com um ponto de entrada HTTP. | Módulos compartilham o deploy e o banco. Operações que cruzam domínios podem usar transações locais. |
| Gateway SSE separado | Endpoints SSE executados pela API. | A mesma aplicação controla quem pode receber o stream e quem pode consultar os dados. |
| Aplicação web em Vercel e backend em Oracle Cloud | Homologação documentada com Azure Storage e Azure Container Apps. | Scripts e workflows tratam publicação e reversão. O estado da revisão publicada precisa ser verificado à parte. |
| PostgreSQL, REST, RabbitMQ e clientes em React e Flutter | Tecnologias mantidas. PostGIS acrescenta operações geográficas. Azure Blob Storage atende armazenamento de mídia e arquivos. | Os clientes usam o mesmo contrato da API. Mensageria é usada nos eventos de feed e chat. |

[Restrições da proposta original](3.requisitos.md#33-restrições-arquiteturais) · [Arquitetura técnica](tecnico/arquitetura.md)

## 5. Visão lógica

| Domínio | Responsabilidades e fronteiras |
| --- | --- |
| Autenticação, cadastro e usuários | Sessão, primeiro acesso, perfil, foto, papéis e cadastro. |
| Coordenação, programas, formulários e participações | Etapas do ciclo, elegibilidade, análise acadêmica, painel de participantes e permissões sobre o ciclo. |
| Matching | Critérios, cálculo, sugestões, decisões e manutenção de vínculos e grupos. O cálculo roda em worker para limitar o impacto na API. |
| Chat e feed | Mensagens, histórico autorizado, recibos e mídia; publicações, comentários, reações e comunicados. Cada domínio tem seus próprios serviços de eventos. |
| Encontros | Agendamento, convites, alterações, cancelamento e presença. A confirmação participa do cálculo de elegibilidade para XP e missões. |
| Gamificação | XP acumulado, saldo de moedas, níveis, regras, missões, conquistas, PUCStops, recompensas e desfechos de resgate. |
| Notificações | Avisos individuais no sino, estado de leitura e sincronização de missões e vínculos. |
| Mapa e campus | Dados geográficos, busca, rotas, locais, eventos, restaurantes e cardápios. O app injeta os serviços necessários no pacote `campus_map`. |
| Armazenamento | Integração da API com o Azure Blob Storage para URLs temporárias, leitura e manipulação de mídia conforme o recurso. |

[AppModule da API](../code/back/api/src/app.module.ts) · [Diagramas de classes](4.modelagem.md#diagrama-de-classes) · [Diagrama de componentes](4.modelagem.md#diagrama-de-componentes)

## 6. Visão de processos

### Identidade, participação e matching

O cliente envia o token institucional para `/auth/login` quando o fluxo Entra está configurado. A API valida o token do provedor e emite o JWT do Ajuda-aí ou encaminha o primeiro acesso ao cadastro. Em homologação, a demonstração usa `/auth/login-demo` conforme a configuração do ambiente.

A coordenação gerencia inscrições, formulários e critérios. A execução do matching gera sugestões. O vínculo confirmado passa a valer no ciclo após uma decisão autorizada. Operações de vínculo alteram, na mesma transação, grupos e períodos de acesso das conversas afetadas. [Autenticação](tecnico/infraestrutura/autenticacao.md) · [Matching](tecnico/matching/progresso.md) · [Atualização de vínculos](../code/back/api/src/matching/vinculos.service.ts)

### Feed e chat em tempo real

```mermaid
sequenceDiagram
    participant C as Cliente que envia
    participant A as API NestJS
    participant B as PostgreSQL
    participant R as RabbitMQ
    participant D as Cliente inscrito

    C->>A: Operação REST autenticada
    A->>B: Grava alteração e evento em uma transação
    A-->>C: Confirma a persistência
    A->>B: Consulta os eventos pendentes
    A->>R: Publica evento
    par Confirmação para o publicador
        R-->>A: Confirma publicação
        A->>B: Marca o evento como publicado
    and Distribuição para os consumidores
        R-->>A: Distribui evento às instâncias da API
        A-->>D: Sinaliza atualização por SSE
        D->>A: Consulta dados autorizados por REST
    end
```

O feed usa `/publicacoes/events` e o chat usa `/chats/:id/events`. A API consulta o perfil e o vínculo quando autoriza acesso ao conteúdo. A reconexão recupera o estado corrente por HTTP. No chat, cursores permitem recuperar mensagens que chegaram durante uma desconexão. O histórico visível respeita os períodos de acesso às conversas. [Feed e outbox](tecnico/feed.md) · [Chat](../code/back/api/src/chat/chat.controller.ts) · [Serviço de eventos do chat](../code/back/api/src/chat/chat-events.service.ts)

### XP, resgates, encontros e avisos

O servidor valida a ação de origem, aplica os limites da gamificação e registra o crédito de XP e moedas no histórico. O XP acumulado determina o nível, e o saldo em moedas é usado para resgates. A coordenação registra o desfecho de entrega ou cancelamento. No cancelamento, o estorno e a reposição de estoque acompanham o desfecho na transação.

Convites, alterações e cancelamentos de encontro geram avisos. A confirmação de presença pode concluir missões de encontro e aplicar a regra de XP do ciclo. Os clientes consultam `/me/notificacoes` para obter os avisos e marcar leitura. Missões e vínculos elegíveis são sincronizados na primeira página do sino. [XP](tecnico/gamificacao/xp.md) · [Lojinha](tecnico/gamificacao/lojinha.md) · [Missões e notificações](tecnico/gamificacao/missoes.md) · [Confirmação de presença](../code/back/api/src/encontros/encontros-presenca.service.ts)

## 7. Visão de dados

| Esquema | Dados principais e invariantes |
| --- | --- |
| `feed` por padrão | Usuários, ciclos, participações, matching, grupos, chats, mensagens, feed, notificações e encontros. Participações guardam referências lógicas ao usuário e ao ciclo. Vínculos e chats usam chaves estrangeiras. A visibilidade do chat depende dos períodos de acesso; os recibos são individuais. |
| `gamificacao` | Carteiras, movimentações, missões, conclusões, recompensas, versões, desfechos, conquistas e regras de XP. A carteira separa XP acumulado de saldo de moedas. Operações concorrentes são protegidas por transações, restrições e chaves de idempotência. |
| `mapa` | Dados geográficos, PUCStops e conteúdo do campus. PostGIS fornece tipos e operações geográficas. |

O feed usa `feed_outbox`. O chat usa `chat_event_outbox` e `chat_imagens_uploads`. O registro de upload e os eventos têm ciclos de vida próprios. O Blob Storage guarda os arquivos. A API gera as URLs temporárias conforme a autorização, e o PostgreSQL guarda as referências e o estado de negócio. [DER acadêmico](4.modelagem.md#43-modelo-de-dados-opcional) · [DER geoespacial](tecnico/mapa/dados-geo.md#banco-geográfico-schema-mapa) · [Migrations](tecnico/banco/migrations.md)

Mudanças estruturais são versionadas por migrations. O processo documentado prepara o esquema e aplica as mudanças em uma operação controlada. O workflow dedicado é manual. O teste do diretório de migrations impede novas colisões de timestamp e aceita as três repetições históricas já aplicadas. [Workflow de migrations](../.github/workflows/migracoes.yml) · [Teste do diretório de migrations](../code/back/api/src/migrations/diretorio.spec.ts)

## 8. Implantação e operação

| Ambiente ou recurso | Configuração documentada |
| --- | --- |
| Desenvolvimento e CI | A API tem Dockerfile, e o repositório oferece Compose para desenvolvimento. O CI usa serviços isolados de PostgreSQL/PostGIS e RabbitMQ nos testes de integração selecionados. |
| API de homologação | Azure Container Apps em consumo, com HTTPS e configuração original de 0 a 1 réplica. |
| Web de homologação | Build do React publicado como site estático no Azure Storage. |
| App de homologação | APK configura a URL da API e solicita a chave de demonstração ao usuário. |
| Serviços gerenciados | Supabase para PostgreSQL, CloudAMQP para RabbitMQ e Azure Blob Storage para arquivos, conforme o registro de homologação. |
| Saúde | `/health` indica que a API responde. `/health/ready` verifica se o banco está acessível. |
| CI/CD | O GitHub Actions executa o CI. Os jobs de publicação e monitoramento dependem de `DEPLOY_ATIVO`. A configuração efetiva da variável e a revisão no ar ficam fora da evidência de merge. |

O registro de 21/11 relata cerca de 45 s de partida a frio na configuração com escala a zero. Esse dado descreve a operação registrada em homologação. A referência de capacidade da aplicação requer um ensaio de carga separado. [Hospedagem e operação](tecnico/infraestrutura/hospedagem.md#2-situação-atual) · [CI](../.github/workflows/ci.yml) · [Deploy da API](../.github/workflows/deploy-api.yml) · [Build Android](../.github/workflows/android.yml)

## 9. Segurança e controles transversais

- A API identifica o usuário pelo JWT e aplica as regras de autorização conforme o recurso, o ciclo e o vínculo. As operações do chat verificam o acesso mesmo após mudanças de participação.
- HTTPS, CORS configurado por ambiente e endpoints autenticados separam o acesso público aos arquivos estáticos da web do acesso a dados privados da API.
- Mídias privadas usam URLs temporárias emitidas pela API. A validade de uma URL já emitida determina por quanto tempo ela pode continuar funcionando após uma alteração de acesso.
- O modo de demonstração tem restrições por ambiente, controle de tentativas e exigência de credencial conforme a configuração. A homologação documentada usa dados fictícios e chave digitada.
- Idempotência, transações e restrições de banco protegem lançamentos de moedas e XP, desfechos de resgate, histórico de matching e eventos de feed e chat nos fluxos cobertos.

[Autenticação](tecnico/infraestrutura/autenticacao.md) · [Decisão sobre identidade](tecnico/decisoes/ADR-0001-identidade-central.md) · [Evidências de segurança e concorrência](8.avaliacao_arquitetura.md#82-avaliação)

## 10. Decisões arquiteturais

| Decisão | Efeito e compromisso |
| --- | --- |
| Monólito modular | Um ponto de implantação e transações locais para operações de domínio. Os módulos compartilham o orçamento de recursos da mesma instância. |
| Outbox, RabbitMQ e SSE | Preserva a alteração persistida e permite reenvio. A frequência do processamento afeta a latência e a carga no banco. |
| Autorização e consultas na API | Os eventos sinalizam que há dados novos. A consulta aplica a autorização vigente, com custo adicional de leitura na reconexão. |
| XP e moedas centralizados | Regras comuns de ganho, limites e extrato. A transação da carteira precisa lidar com contenção em operações concorrentes. |
| Mapa como pacote Flutter e dados geográficos versionados | O app mantém a sessão e fornece os adaptadores ao mapa. A disponibilidade de modelos remotos depende da rede ou do cache. |
| Homologação com escala a zero | Reduz o consumo ocioso. A primeira solicitação após inatividade pode esperar a inicialização. |

[ADRs e arquitetura técnica](tecnico/README.md#arquitetura-e-decisões) · [Decisões sobre XP](tecnico/decisoes/ADR-0002-xp-central.md)

## 11. Estado de integração

| Entrega | Estado na data de corte |
| --- | --- |
| Feed por ciclo, mapa, níveis e moedas; gestão de resgates e ajustes de XP | Integrados à `Sprint-6` pelas PRs #69 e #70. |
| Infraestrutura de homologação e CI/CD | Integrados pela PR #71. |
| Matching com grupos e transferências; chat em tempo real | As PRs #73 e #72 foram integradas. A implementação combina o modelo de vínculos e períodos de acesso com distribuição de eventos por RabbitMQ e SSE. |
| Celebrações e QA; missões e notificações; conquistas | Integrados pelas PRs #74, #75 e #76. |
| Encontros, presença e regras de XP | Integrados pela PR #77. |
| Correções de interface, painel e formulários da coordenação | Integrados pelas PRs #78, #79 e #80. |
| Personalização e novo visual do chat, galeria e ajustes de interface | Publicados em `mobile-front`, que estava 18 commits à frente da `Sprint-6` na revisão analisada, incluindo atualizações de documentação. |

[Histórico de integrações][historico] · [Comparação das branches][comparacao]

## 12. Avaliação da arquitetura

A avaliação por cenários inspirada no ATAM cobre autorização, interoperabilidade e tempo real, recuperação de falhas, concorrência, acessibilidade, manutenção e capacidade. Os testes dão evidência de autorização por vínculo, consistência de resgates concorrentes e distribuição de eventos após falhas. A avaliação preserva a distinção entre os resultados observados e os critérios de aceitação ainda sem evidência.

O intervalo de processamento das outboxes, os limites de conexões e o tempo de vida de sessões e URLs são pontos de sensibilidade. A configuração de homologação privilegia o custo acadêmico e precisa ser considerada ao medir disponibilidade e tempos de resposta. [Cenários, resultados e parecer](8.avaliacao_arquitetura.md#avaliacao)

## 13. Verificação e testes

O CI de referência é o da PR #78. Ele usou a revisão `3ac140c`, incorporada à `Sprint-6` no merge `6c21ffe`. Os números da tabela descrevem essa execução. Na revisão desta versão do DAS, a checagem local do diretório de migrations passou com 56 testes. O capítulo 8 registra as demais verificações locais seletivas.

| Verificação | Resultado do CI |
| --- | --- |
| API | 1.366 testes aprovados e 501 ignorados na etapa geral. Lint, tipos, build e construção da imagem Docker concluídos. |
| Integração | 23 testes de resgates, XP e painel, e 21 testes de matching, migrações, contratos HTTP e chat aprovados. O job usou PostgreSQL/PostGIS e RabbitMQ. |
| Web | 283 testes aprovados e build concluído. |
| Flutter | Análise estática aprovada, 23 testes de chat e 319 testes do pacote do mapa aprovados. A suíte completa do app registrou 529 aprovações e 2 falhas, toleradas pela configuração do CI. |

[Execução do CI][ci] · [Job de integração][ci-integracao] · [Job Flutter][ci-mobile]

## 14. Riscos e validações pendentes

| Pendência | Evidência necessária |
| --- | --- |
| Capacidade para 500 usuários simultâneos | Ensaio no ambiente representativo com conexões REST e SSE, latência p95, taxa de erros, reconexões e saturação de API, banco e broker. |
| Latência de atualização de feed e chat | Medir do envio aceito pelo servidor até a atualização visível no outro cliente, em rede normal e após reconexão. O DAS de 24/11 registrava uma meta de até 2 s em operação normal. [Meta original][das-anterior] |
| Login institucional | Configurar o registro de aplicação no Entra para o ambiente e validar o fluxo ponta a ponta com conta institucional na web e no APK. |
| Acessibilidade | Avaliar teclado, leitor de tela, ampliação e contraste nas jornadas críticas. |
| Regressões mobile | Reproduzir as duas falhas da suíte completa do app e verificar a correção antes de tratar a suíte como bloqueante. |
| Operação e recuperação | Identificar a revisão implantada, verificar prontidão, observar a partida a frio e medir recuperação de filas, banco e serviço durante falhas controladas. |

A evidência disponível sustenta a entrega acadêmica e os cenários de integração executados. O aceite operacional dos itens acima permanece em aberto. [Parecer de arquitetura](8.avaliacao_arquitetura.md#parecer-final)

## 15. Referências

- [Sumário da documentação acadêmica](README.md) · [Requisitos](3.requisitos.md) · [Modelagem e diagramas](4.modelagem.md) · [Avaliação da arquitetura](8.avaliacao_arquitetura.md)
- [Documentação técnica e ADRs](tecnico/README.md) · [Procedimentos de migrations](tecnico/banco/migrations.md)
- [Documento de 24/11][das-anterior] · [Base de integração][sprint6] · [Verificação de referência][ci]

[das-anterior]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/blob/846cf6e7ce5f410b196e009d4400cc523980f288/docs/DOCUMENTO_ARQUITETURA_SOFTWARE.md
[sprint6]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/tree/6c21ffe
[mobile-front]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/tree/9a7c32f
[historico]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/commits/6c21ffe
[comparacao]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/compare/6c21ffe...9a7c32f
[ci]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/actions/runs/46572369668
[ci-integracao]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/actions/runs/46572369668/job/142386411811
[ci-mobile]: https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai/actions/runs/46572369668/job/142386411759
