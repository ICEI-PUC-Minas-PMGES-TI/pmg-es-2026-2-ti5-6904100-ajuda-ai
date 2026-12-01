# Sessões revogáveis e logout (F01)

## Comportamento

`POST /auth/logout`, com `Authorization: Bearer <token>`, retorna HTTP 200 e
`{"encerrada":true}` depois de persistir a revogação. Repetir o encerramento
da mesma sessão é seguro e preserva o primeiro instante de revogação. O corpo
da requisição não escolhe qual sessão será encerrada.

Cada login cria um identificador aleatório `sid` e uma linha em
`auth_sessoes`, no schema configurado pela API. A linha contém somente id,
e-mail, criação, expiração e revogação; não contém JWT, ID token Microsoft ou
chave de demonstração. Logins independentes, inclusive da mesma conta em
outros aparelhos, recebem identificadores diferentes.

O servidor verifica assinatura, escopo e expiração do JWT e consulta a sessão
no banco em cada requisição protegida. Sessão inexistente, encerrada ou vencida
recebe 401; indisponibilidade do banco recebe 503, sem conceder acesso. Não há
cache de sessão ativa que atrase a revogação entre réplicas.

O onboarding continua limitado a 15 minutos. Ele e os tokens devolvidos pelo
cadastro compartilham o `sid`; o prazo da família é de até uma hora a partir
do login. Atualizar perfil ou enviar cadastro não cria uma família independente
nem estende o prazo de um token de acesso. Encerrar qualquer um desses tokens
invalida também suas outras cópias e derivações. A validação se aplica às rotas
de cadastro e ao uso de uma sessão de operador para acessar o login demo.

O login demo protegido mantém suas regras de ambiente, chave/operador e contas
permitidas. Uma nova entrada autenticada cria uma sessão nova. O logout é do
Ajuda-aí; não encerra a conta Microsoft no provedor de identidade.

## Web e app

Os clientes aguardam a confirmação antes de remover a sessão e navegar para
o login. Se recebem 401, a credencial já não dá acesso e pode ser descartada.
Erro de rede, 5xx ou resposta sem confirmação mantém a sessão local e oferece
nova tentativa; não é anunciado um logout que o servidor não confirmou.

Na web, aluno e coordenação possuem sessões independentes; o botão encerra a
conta correspondente. Ao substituir uma conta na tela de login, as sessões
anteriores são encerradas antes de persistir a nova. Respostas atrasadas não
apagam uma conta que tenha sido substituída durante a requisição.

O app encerra os tokens locais que serão removidos, inclusive o onboarding e,
quando existirem juntos, o token explícito da coordenação e o token local do
aluno. Outros logins/aparelhos não são afetados. Toques repetidos compartilham
a mesma operação; uma resposta antiga não limpa uma conta nova.

## Conexões em tempo real

Feed e chat revalidam a sessão antes de entregar atualizações e periodicamente
a cada dois segundos, inclusive com RabbitMQ conectado. Uma sessão revogada
encerra o stream aberto com o evento de perda de acesso e libera os timers.
Os clientes também descartam os streams ao remover a tela após logout.

## Migration e implantação

A migration `1797900000000-SessoesRevogaveis` cria a tabela e o índice de
expiração. Aplicar as migrations antes de iniciar a API atualizada, e atualizar
também web e APK para que os botões chamem o novo endpoint.

JWTs emitidos antes desta versão não possuem sessão registrada e precisam de
novo login. Não há conversão automática que torne um JWT antigo uma sessão
nova. O rollback da migration remove o registro de sessões e exige novos
logins; não deve ser usado para reintroduzir autenticação sem revogação.

Linhas expiradas não autorizam acesso e podem ser removidas em uma manutenção
de retenção. Não há remoção de participantes, formulários ou histórico do
programa por logout.

## Verificação

- `test/auth-logout.e2e.spec.ts`: token copiado, outro login, tokens derivados,
  onboarding, operador demo revogado, falha de banco e SSE do feed.
- `test/auth-logout.integration.spec.ts`: PostgreSQL real em schema aleatório,
  duas conexões/APIs, reinicialização, expiração e subida/rollback da migration.
  Requer `AUTH_TEST_DB_URL` para banco local isolado; já consta na CI.
- `src/chat/chat.service.spec.ts`: stream de chat encerra após revogação,
  mesmo com broker conectado, sem emitir nova revisão.
- `code/front/test/logout.test.mjs` e `code/mobile/test/logout_test.dart`:
  confirmação, rede, erro, onboarding e troca de conta durante a saída.
