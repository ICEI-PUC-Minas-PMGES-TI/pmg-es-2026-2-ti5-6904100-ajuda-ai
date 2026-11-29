# Conquistas (F32)

A coordenação define as conquistas; o servidor confere o progresso real do
aluno e desbloqueia. O cliente nunca marca uma conquista como obtida.

## Migrations

`1796000000000-CriaConquistas` e `1796100000000-ConquistasAvisoNaTela`
(schema `gamificacao`). Eram `1795300000000` e `1795400000000`, números já
usados na Sprint-6 (`OperacaoExecucaoMatching` e `RevisaoRecibosChat`) e
anteriores às celebrações de nível (`1795500000000`, `1795600000000`): num
banco que já tinha a Sprint-6, rodariam fora de ordem. Agora rodam depois de
todas. Num banco que já rodou a versão antiga, o `up` **adota** as tabelas
se a estrutura for idêntica (conferida pelo catálogo, como em
`CelebracoesNivel`), sem refazer o backfill; qualquer divergência aborta sem
alterar nada. O `down` só remove o que a versão nova criou. As regras da DDL
(faixas de meta, teto de XP, tamanhos) ficam congeladas na migration, sem
importar as constantes do app: mudar `LIMITES.porConquista` ou uma faixa
exige migration nova (`src/migrations/conquistas.spec.ts` acusa).
`src/migrations/diretorio.spec.ts` recusa timestamp repetido daqui em diante.

`1796000000000-CriaConquistas`:

- `conquistas`: `nome` (até 80), `descricao` (até 500), `imagem_url`
  (opcional, `https://`; a API grava o protocolo em minúsculas, então
  `HTTPS://` também é aceito), `criterio`, `meta`, `publico` (`TODOS`,
  `PADRINHOS`, `APADRINHADOS`), `programa_codigo` (nulo = todos os ciclos;
  FK para `programas`, RESTRICT), `xp` (0 a 50), `ativa` e `publicada_em`.
  CHECKs repetem as regras da API: critério suportado, meta na faixa do
  critério, `APADRINHADOS` + `FEED_PUBLICACOES` recusado, XP no teto e
  `ck_conquistas_publicada` (ativa sempre tem `publicada_em`).
- `conquistas_desbloqueios`: só de inserção (gatilhos barram UPDATE, DELETE
  e TRUNCATE). UNIQUE (`conquista_id`, `usuario_id`, `contexto`): o mesmo
  aluno não desbloqueia duas vezes no mesmo contexto. Guarda a `meta`, o
  `progresso` e o XP da época (`xp_configurado`, `xp_creditado`,
  `movimentacao_id`); CHECK exige `progresso >= meta`.
- Ledger: tipo `CONQUISTA` no CHECK de `xp_movimentacoes`. A migration só
  troca o CHECK se ele tiver exatamente os tipos de antes; com tipos de
  outra migration no meio, recusa em vez de apagá-los.
- O rollback recusa se já houver desbloqueio ou XP de conquista no extrato.

## Critérios suportados

Fonte única: `src/gamificacao/conquistas/conquistas.ts`
(`DEFINICAO_CRITERIOS`). Critério fora da lista responde 400.

| Critério | Contexto | Meta | Como o servidor conta |
|---|---|---|---|
| `MISSOES_CONCLUIDAS` | ciclo | 1–50 | Conclusões em `missoes_conclusoes` no ciclo |
| `PUCSTOPS_COLETADOS` | ciclo | 1–50 | Coletas em `pucstop_coletas` no ciclo |
| `FEED_PUBLICACOES` | ciclo | 1–50 | Publicações do aluno no feed do ciclo com 10+ caracteres ou foto (só para quem pode publicar: padrinho com dupla) |
| `FEED_COMENTARIOS` | ciclo | 1–50 | Posts diferentes de colegas comentados no ciclo com 10+ caracteres |
| `NIVEL_ALCANCADO` | `GERAL` | 2–10 | Nível do XP acumulado |

- **Contexto**: nos critérios de ciclo, o desbloqueio vale para o semestre
  (outro semestre pode desbloquear de novo); no nível, vale para a carreira
  (`GERAL`, uma vez só).
- O progresso conta o semestre inteiro, com as mesmas regras de tamanho
  mínimo das missões. Uma conquista publicada no meio do semestre
  reconhece o que o aluno já fez no ciclo.

## Quando desbloqueia

`ConquistasService.sincronizar` confere as conquistas publicadas e
elegíveis (público do papel, programa nulo ou igual ao ciclo, critério ao
alcance) que o aluno ainda não tem no contexto, e desbloqueia as que têm a
meta cumprida. Roda:

- em `GET /me/conquistas` (a coleção);
- depois do commit de `POST /me/missoes/:id/concluir` e de
  `POST /mapa/pucstops/:id/claim`;
- depois do commit de `POST /publicacoes` e de
  `POST /publicacoes/:id/comentarios` (`aposAtividadeNoFeed`), **no ciclo da
  publicação**: quem cumpre a meta no fim do semestre e só volta no seguinte
  não perde a conquista nem o XP do semestre anterior. A elegibilidade
  (participação, papel, publicar) também vem desse ciclo
  (`PermissoesAlunoService.doUsuario(usuario, manager, ciclo)`): logo após a
  virada, quem ainda não participa do semestre novo recebe o que alcançou no
  anterior. O controller lê a elegibilidade **quando a ação é aceita**
  (`elegibilidadeNoFeed`, antes de publicar ou comentar) e a passa à
  conferência: um encerramento do ciclo entre o commit e a conferência não
  tira a conquista de uma atividade aceita. A conferência parte do que foi
  gravado: o serviço do feed chama `aoGravar` logo depois do commit, com o
  ciclo persistido, antes de reler a publicação para a resposta. Se a
  releitura falhar (ex.: o ciclo fechou no intervalo), a conquista já foi
  conferida;
- depois do commit de um crédito de XP pela coordenação
  (`POST /coordenacao/xp/:usuarioId/ajustes`, `aposAjusteDeXp`), com a
  elegibilidade do aluno ajustado: é a única fonte de XP sem gancho próprio,
  e o crédito pode subir o nível (`NIVEL_ALCANCADO`). Débito nunca libera e
  não confere.

`GET /me/xp` **não** confere (só leitura): Início e Perfil leem o XP a cada
abertura, e conferir ali gravava XP e notificação num GET, com várias
consultas por leitura. Cada fonte de progresso confere no próprio gancho;
o nível subido pelo XP de uma conquista sai na mesma conferência (passadas,
abaixo). Uma conquista publicada depois de o aluno já ter cumprido a meta é
liberada na próxima atividade dele ou ao abrir a coleção.

Uma falha na conferência só gera log: nunca derruba a missão, a coleta ou o
XP. Só quem participa do ciclo (`podeColetarTotens`) desbloqueia; quem não
participa vê só as já obtidas.

Cada desbloqueio roda numa transação com a carteira do aluno travada
(`travarCarteira`): consultas simultâneas do mesmo aluno se enfileiram, e o
UNIQUE do desbloqueio e o da chave do ledger barram o repetido. A conquista é
relida (`FOR SHARE`): arquivada no meio, não desbloqueia. Os avisos
(`CONQUISTA_DESBLOQUEADA` e, se for o caso, `NIVEL_SUBIU`) são gravados **na
mesma transação**: se a gravação falhar, desbloqueio e XP são desfeitos e a
próxima consulta tenta de novo, sem conquista sem aviso no sino.

O XP de uma conquista pode subir o nível e liberar uma conquista de nível,
cujo XP sobe o nível de novo. A conferência repete enquanto o nível sobe, até
`PASSADAS_MAX` = `NIVEIS.length` (10) passadas: o nível sobe no máximo 9
vezes, então a cadeia inteira sai na mesma consulta.

## XP

- Só por regra explícita: `xp` da definição (padrão 0, só a medalha; teto
  `LIMITES.porConquista` = 50). **O teto de 50 é proposta do F32 e depende
  do aval da equipe.** Para mudar: `LIMITES.porConquista` e uma migration
  nova trocando `ck_conquistas_xp` (a de criação fica como está).
- Crédito por `creditarGanho()` com fonte `CONQUISTA`, tipo `CONQUISTA` no
  ledger e chave `conquista:<id>:<usuario>:<contexto>`, separada da chave da
  missão (`missao:...`): concluir missões nunca credita a missão de novo, e
  a conquista é creditada uma vez por contexto.
- Entra no teto geral do ciclo (1.500 XP), como totens e missões; não usa o
  teto semanal de missões. Com o teto cheio, a conquista é desbloqueada com
  `xp_creditado = 0`.

## Rotas da coordenação: `/coordenacao/conquistas`

Perfil `coordenador` (aluno recebe 403). Tela "Conquistas" do painel web
(`ConquistasPage.jsx`).

- `GET /` (`?estado=rascunho|publicada|arquivada`), `GET /:id`: com
  `criterioTexto`, `estado`, `desbloqueios` (uso) e `podeExcluir`.
- `GET /criterios`: critérios suportados (rótulo, contexto, faixa da meta).
- `POST /`: `nome`, `descricao`, `imagemUrl`, `criterio`, `meta`, `publico`
  (padrão `TODOS`), `programaCodigo` (padrão todos), `xp` (padrão 0) e
  `publicar`. Regra inválida: 400 `regra-invalida`. A meta já é conferida
  no corpo (DTO), com a faixa do critério enviado e a mesma mensagem do
  serviço (ex.: `Para "Nível alcançado", a meta vai de 2 a 10.`); numa edição só da meta, o
  serviço confere com o critério salvo.
- `PATCH /:id`: com o `atualizadoEm` que a tela mostrava (409
  `conquista-alterada` se outra pessoa editou antes). Depois da primeira
  publicação só mudam nome, descrição e imagem; critério, meta, público,
  programa e XP respondem 409 `conquista-publicada` com a lista `campos`.
- `POST /:id/publicar` e `POST /:id/arquivar`: idempotentes;
  `publicada_em` guarda a primeira publicação. Rascunho não é arquivado (409
  `conquista-rascunho`).
- `DELETE /:id`: 204 só sem uso; com desbloqueios, 409 `conquista-em-uso`
  (arquive).

## Rota do aluno: `GET /me/conquistas`

JWT de aluno cadastrado. Resposta:

- `obtidas`: todas as do aluno (de qualquer ciclo, inclusive de definições
  arquivadas, com `arquivada: true`), com `criterioTexto` da meta da época,
  `contexto`, `xpCreditado` e `desbloqueadaEm`;
- `disponiveis`: publicadas e elegíveis ainda não obtidas, com
  `criterioTexto`, `xp` e `progresso { atual, meta }`;
- `novas`: desbloqueios que o aluno ainda não viu na coleção (o aviso da
  tela), como `{ id, contexto }`. Inclui os feitos por outras rotas (feed,
  missão, totem). **A leitura não marca nada**: se a resposta se perder ou a
  tela falhar, o aviso volta na próxima consulta.

## Rota do aluno: `POST /me/conquistas/vistas`

Corpo `{ "vistas": [{ "id", "contexto" }] }`, até `VISTAS_POR_LOTE` = 200
por pedido (acima disso, 400). Com mais avisos, web (`confirmarEmLotes`) e app
(`ConquistasApi.confirmarVistas`) mandam lotes de até 200, um depois do outro;
a falha de um lote não impede os demais. Todos os lotes vão pela conta que
carregou a coleção (web: o e-mail da sessão na carga; app: o token da
carga), e o envio para se a pessoa trocar de conta no meio: nunca se marcam
os avisos de uma conta com a sessão de outra. Web e app chamam
depois de exibir o aviso "Nova!". Grava em `conquistas_desbloqueios_vistos`
(migration `1796100000000`, só de inserção, PK no desbloqueio): idempotente,
e só marca desbloqueios do próprio aluno. Resposta `{ "marcadas": n }`.
Falha na confirmação não atrapalha a tela: o aviso só volta na próxima visita. A mesma conquista obtida em dois semestres aparece duas
  vezes em `obtidas`; web e app comparam id **e** contexto para marcar só a
  nova.

## Notificação

`CONQUISTA_DESBLOQUEADA`, chave `conquista:<id>:<contexto>` (um aviso por
desbloqueio), link `/conquistas` (web: `/aluno/conquistas`; app: tela de
conquistas). Subir de nível pelo XP da conquista também gera `NIVEL_SUBIU`.

## Telas

- Web (coordenação): `ConquistasPage.jsx`, com filtros por estado, criar e
  editar (campos congelados travados depois da publicação), publicar,
  arquivar e excluir só sem uso.
- Web (aluno): `ConquistasAlunoPage.jsx` no menu lateral: coleção, critério e
  barra de progresso; aviso quando há conquista nova.
- App (aluno): `tela_conquistas.dart`, aberta por "Minhas conquistas" nos
  acessos rápidos do Perfil e pela notificação.

## Testes

- `src/gamificacao/conquistas/conquistas.spec.ts`: regras puras.
- `src/gamificacao/conquistas/conquistas.dto.spec.ts`: meta no DTO com a
  faixa e a mensagem de cada critério.
- `src/gamificacao/conquistas/conquistas-ganchos.spec.ts`: conferência
  depois do ajuste de XP da coordenação.
- `src/migrations/conquistas.spec.ts`: cada caminho do `up`/`down` das duas
  migrations (criar, adotar, recusar) e as regras congeladas.
- `test/conquistas.integration.spec.ts`: banco real (todas as migrations,
  HTTP, ledger e notificações). Pulado sem `MAPA_TEST_DB_URL`.
- Web: `code/front/test/conquistas.test.mjs`. App:
  `code/mobile/test/conquistas_test.dart` e, para o link da notificação,
  `code/mobile/test/notificacoes_test.dart`.
