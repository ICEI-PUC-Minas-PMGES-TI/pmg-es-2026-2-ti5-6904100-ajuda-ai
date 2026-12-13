# Ajuda-aí

O **Ajuda-aí** conecta calouros e veteranos da PUC Minas em um programa de apadrinhamento acadêmico. Os estudantes podem conversar, acompanhar atividades e explorar o campus. A coordenação organiza os ciclos do programa, avalia candidaturas e acompanha os vínculos entre os participantes.

[Slides no Canva](https://canva.link/ph3owfj411gz2fr) · [Vídeos do projeto](./divulge/video/README.md) · [Documentação técnica](./docs/tecnico/README.md)

## Conheça o sistema

| Vídeo | Duração | O que você vai ver |
| --- | --- | --- |
| [Demonstração completa](./divulge/video/Demonstração/Ajuda-ai_Demonstracao_Completa_1080p.mp4) | 8min55s | Experiência do estudante a partir de 00:19 e área da coordenação a partir de 04:47. |
| [Pitch de vendas](./divulge/video/Pitch/Ajuda-ai_Pitch_Definitivo_1080p.mp4) | 5min33s | Desafios de integração dos calouros e proposta do Ajuda-aí. |
| [Trailer de lançamento](./divulge/video/Trailer/Ajuda-ai_Trailer_1080p.mp4) | 1min25s | Visão rápida do apadrinhamento, do mapa e das recompensas. |

### Funcionalidades

- **Estudantes** podem se candidatar ao programa, consultar seu histórico, conversar pelo chat e interagir no feed acadêmico.
- **Gamificação** inclui missões, níveis, conquistas, pontos de experiência (XP) e moedas para trocar por recompensas na lojinha.
- **Mapa do campus** permite buscar locais, traçar rotas, explorar prédios em 3D no Android e coletar XP em totens interativos.
- **Coordenação** gerencia programas, formulários, candidaturas, vínculos, publicações, locais do campus, totens e recompensas.

## Integrantes

* Arthur Gonçalves Vieira
* Arthur Henrique de Lima Santos
* Fernanda Soares Oliveira Cunha
* Gabriel Lacerda Lemos
* Luiz Arthur Costa e Costa
* Matheus Guilherme Viana Pereira

## Orientadores

* Leonardo Vilela Cardoso
* João Paulo Carneiro Aramuni
* Artur Martins Mol

## Estrutura do projeto

Os clientes web e Android acessam a mesma API NestJS. A API armazena os dados no PostgreSQL, usa o PostGIS para consultas geográficas e o RabbitMQ para distribuir eventos de chat e feed.

| Pasta | Conteúdo |
| --- | --- |
| [code/back/api](./code/back/api/) | API em TypeScript, migrations e scripts de carga de dados |
| [code/front](./code/front/) | Aplicação web em React e Vite |
| [code/mobile](./code/mobile/) | Aplicativo Flutter e pacote interno do mapa |
| [infra](./infra/) | Configurações de infraestrutura e ambientes |
| [assets](./assets/) | Artefatos do projeto e modelos 3D |
| [divulge](./divulge/) | Vídeos e apresentação |

## Como executar localmente

Para experimentar o sistema pelo navegador, siga as etapas **1 a 4**. Para usar o aplicativo Android, siga as etapas **1 a 3** e depois a **5**. Os dois clientes usam a mesma API. O login de demonstração local dispensa uma conta Microsoft.

### Pré-requisitos

| Componente | Ferramentas |
| --- | --- |
| Repositório | Git e Git LFS para baixar os vídeos |
| Banco e mensageria | Docker com Docker Compose v2 |
| API e aplicação web | Node.js 24 e npm, conforme a integração contínua do projeto |
| Aplicativo Android | Flutter 3.47 ou superior com Dart 3.13 compatível, Android SDK, JDK 21 e emulador ou aparelho com depuração USB |

Os comandos usam PowerShell. Se já tiver o repositório, abra a pasta do projeto e vá para a etapa 1. Para obter uma nova cópia, execute os comandos abaixo.

```powershell
git lfs install
git clone https://github.com/ICEI-PUC-Minas-PMGES-TI/pmg-es-2026-2-ti5-6904100-ajuda-ai.git
cd pmg-es-2026-2-ti5-6904100-ajuda-ai
```

### 1. Iniciar o PostgreSQL e o RabbitMQ

No primeiro terminal, a partir da raiz do repositório, inicie o Docker e execute os comandos abaixo. O Compose sobe o PostgreSQL 16 com PostGIS e o RabbitMQ. A API e os clientes são iniciados separadamente.

```powershell
cd code
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
docker compose up -d --wait
docker compose ps
```

Confira se os dois serviços estão saudáveis. Por padrão, o PostgreSQL usa a porta `5433` do computador e o RabbitMQ usa `5672`. O painel de gerenciamento do RabbitMQ fica em [localhost:15672](http://localhost:15672).

### 2. Configurar a API

Continue no mesmo terminal, dentro de `code/`. O Compose usa `code/.env`, criado a partir de [code/.env.example](./code/.env.example). A API usa outro arquivo, em `code/back/api/.env`.

```powershell
cd back/api
npm ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

O último comando gera um segredo local. Cole o resultado no campo `JWT_SECRET` do `.env` da API. Não compartilhe esse valor nem versione os arquivos `.env`.

No mesmo arquivo, ajuste as variáveis abaixo para usar os padrões do [Compose](./code/docker-compose.yml). Se personalizou as credenciais em `code/.env`, use os valores correspondentes.

```dotenv
APP_ENV=desenvolvimento
HOST=127.0.0.1
PORT=3000
AUTH_DEMO_ENABLED=true
DB_HOST=localhost
DB_PORT=5433
DB_USERNAME=ajudaai
DB_PASSWORD=ajudaai
DB_DATABASE=ajudaai
DB_SCHEMA=feed
DB_SSL=false
DB_SYNCHRONIZE=false
SEED_DEMO_DATA=false
RABBITMQ_URL=amqp://ajudaai:ajudaai-local@localhost:5672
```

### 3. Preparar o banco e iniciar a API

**Confira se o banco configurado é o local antes de prosseguir.** Os comandos abaixo criam a estrutura do banco e gravam dados de demonstração. Mantenha a sincronização automática desativada.

Na primeira execução, em `code/back/api/`, rode os comandos em sequência. Se algum falhar, corrija o erro antes de continuar.

```powershell
npm run migration:run
npm run seed:demo
npm run seed:demo-gamificacao
```

Para testar a busca e as rotas do campus, importe os dados geográficos no banco local. A opção `--ativar` torna essa versão ativa e arquiva a anterior. Os totens e outros conteúdos administrativos são cadastrados pela coordenação.

```powershell
npm run mapa:importar -- scripts/mapa/dados/pucmaps-12.json --ativar
```

Inicie a API NestJS e mantenha o terminal aberto.

```powershell
npm run start:dev
```

Abra [localhost:3000/health/ready](http://localhost:3000/health/ready). Uma resposta HTTP 200 indica que a API consegue consultar o banco. Se receber 503, confira o serviço PostgreSQL e os campos `DB_*` do `.env` da API.

### 4. Abrir a aplicação web

Em outro terminal, a partir da raiz, inicie o cliente React com Vite.

```powershell
cd code/front
npm ci
npm run dev
```

Abra a URL indicada pelo Vite, normalmente [localhost:5173](http://localhost:5173). O cliente usa `http://localhost:3000` por padrão. Para mudar esse endereço, defina `VITE_API_URL` em `code/front/.env.local` e reinicie o Vite.

### 5. Executar o aplicativo Android

Inicie um emulador Android ou conecte o aparelho. Em outro terminal, a partir da raiz, execute:

```powershell
cd code/mobile
flutter doctor
flutter pub get
flutter devices
flutter run -d emulator-5554
```

Substitua `emulator-5554` pelo identificador listado por `flutter devices`. O emulador Android acessa a API do computador por `http://10.0.2.2:3000`.

Em um aparelho físico conectado por USB, use o ADB para encaminhar a porta da API e substitua `ID_DO_APARELHO` pelo identificador do dispositivo.

```powershell
adb -s ID_DO_APARELHO reverse tcp:3000 tcp:3000
flutter run -d ID_DO_APARELHO --dart-define=API_BASE_URL=http://127.0.0.1:3000
```

## Primeiro acesso

Na tela de login, abra o seletor de usuários de teste. No Android, escolha **Entrar como usuário de teste**. Experimente estes perfis após preparar o banco local.

| Conta | Perfil | O que testar |
| --- | --- | --- |
| Camila Duarte | Apadrinhada | Consultar o padrinho, abrir o chat e acompanhar as missões. |
| Thiago Moreira | Padrinho | Consultar os apadrinhados e conversar com eles. |
| Renata Martins | Coordenadora | Abrir o painel, consultar candidaturas e gerenciar o programa. |

Se o seletor não aparecer, confirme que o Vite está em desenvolvimento ou que o Flutter está em modo debug. Se a API recusar o login, verifique `AUTH_DEMO_ENABLED`, o ambiente e a execução dos comandos de população do banco. O login demo fica desativado em produção.

## Integrações e mapa 3D

| Recurso | Configuração |
| --- | --- |
| Login institucional | Configure `MICROSOFT_CLIENT_ID` e `MICROSOFT_TENANT_ID` na API. Registre os redirecionamentos no Microsoft Entra ID e informe os mesmos IDs aos clientes conforme os guias [web](./code/front/README.md) e [mobile](./code/mobile/README.md). |
| Imagens e arquivos | Configure `AZURE_STORAGE_CONNECTION_STRING` somente na [API](./code/back/api/README.md). Sem essa conexão, as operações de arquivo ficam indisponíveis no ambiente local. |
| Mapa web | Defina `VITE_MAPBOX_ACCESS_TOKEN` em `code/front/.env.local` e reinicie o Vite. Use um token público do Mapbox. |
| Mapa Android | Passe o token público do Mapbox e a URL pública dos modelos ao Flutter. O aplicativo não lê o `.env` da API. |

Para testar o mapa 3D no emulador, substitua o token e o identificador no comando abaixo. Execute em `code/mobile/` com a API em funcionamento e acesso à internet.

```powershell
flutter run -d emulator-5554 --dart-define=MAPBOX_ACCESS_TOKEN=pk.SEU_TOKEN_PUBLICO --dart-define=MAP_ASSETS_BASE_URL=https://ajudaistoragepuc.blob.core.windows.net/map-assets
```

Os [29 modelos 3D](./assets/map-assets/README.md) da versão `2026-09-30-r3` estão no repositório para recuperação e republicação. O aplicativo baixa os modelos por HTTPS. Consulte os guias de [configuração do mapa](./docs/tecnico/mapa/setup-mobile.md), [dados geográficos](./docs/tecnico/mapa/dados-geo.md) e [publicação dos modelos](./docs/tecnico/mapa/assets-pipeline.md).

## Testes e encerramento

Execute cada verificação na pasta indicada, depois de instalar as dependências.

| Pasta | Comandos |
| --- | --- |
| `code/back/api` | `npm run lint`, `npm test` e `npm run build` |
| `code/front` | `node --test --test-concurrency=1 test/*.test.mjs` e `npm run build` |
| `code/mobile` | `flutter analyze` e `flutter test` |
| `code/mobile/packages/campus_map` | `flutter pub get` e `flutter test` |

Para encerrar, use `Ctrl+C` nos terminais da API e do Vite, e `q` no Flutter. Na pasta `code/`, execute `docker compose stop` para parar os serviços preservando os dados. Nas próximas execuções, use `docker compose up -d --wait`, reinicie a API e abra o cliente desejado. Aplique novas migrations quando houver alterações no banco.

## Documentação e créditos

- [Arquitetura do sistema](./docs/tecnico/arquitetura.md) e [migrations do banco](./docs/tecnico/banco/migrations.md)
- [Documentação do projeto](./docs/README.md) e [guia de contribuição](./CONTRIBUTING.md)
- [Apresentação](./divulge/presentation/README.md) e [roteiro dos vídeos](./divulge/video/README.md)
- [Licença CC BY 4.0](./LICENSE) e [créditos do PUCMaps e do OpenStreetMap](./docs/tecnico/origem-pucmaps.md)
