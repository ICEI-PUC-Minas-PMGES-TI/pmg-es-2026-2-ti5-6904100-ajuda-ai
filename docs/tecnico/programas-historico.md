# Encerramento e histórico de programas (F35, #53)

A coordenação escolhe o programa no seletor da administração. Participantes,
decisões, formulários, matching e grupos são consultados pelo código desse ciclo.
A tela de missões usa o mesmo seletor, inclusive para criar uma missão em um
ciclo aberto diferente do atual. Programas encerrados são identificados como
históricos e ficam disponíveis para consulta.

## Encerrar um programa

Em Programas, selecione a etapa Encerramento e salve. A API trava a linha do
programa e, na mesma transação:

- registra `encerrado_em`, o instante efetivo (diferente de `encerramento_em`,
  a data prevista no calendário);
- fecha inscrições e retira a pendência de matching;
- passa participações `em_andamento` para `concluido` e preenche o término
  quando ainda não existe;
- preserva papéis, grupos, contadores, respostas, versões respondidas e
  decisões. Rejeições conservam seu término original. Candidaturas sem
  decisão conservam essa situação, sem aprovação ou rejeição inventadas.

Repetir o encerramento conserva o instante original. Uma falha desfaz a
operação inteira. Decisões, conferências e alterações de candidatura travam
o mesmo programa antes da participação: uma operação que aguarda a trava
revalida o encerramento antes de escrever. Programa encerrado não reabre e
não permite editar calendário, vagas ou requisitos. Formulários, missões
e recompensas vinculadas a esse programa também ficam somente para consulta.
Matching e comunicação seguem as permissões do ciclo já existentes.

O histórico do aluno retorna `programaEncerrado`, `programaVigente`,
`programaHistorico`, `encerradoEm` e `terminoEm`. Web e app identificam o
histórico, mostram o término e apresentam uma inscrição pendente como
“Encerrada sem decisão”. Uma candidatura aprovada sem matching não é
apresentada como atuação de padrinho. Nova inscrição em outro semestre cria
um registro próprio e conserva os dados do semestre anterior.

## Versões das missões e formulários

Formulários respondidos mantêm sua versão e perguntas em
`respostas._servidor.formulario`, junto à inscrição do respectivo ciclo.
Duplicar para outro ciclo não altera o formulário respondido anteriormente.

A primeira publicação de uma missão grava uma versão imutável em
`gamificacao.missoes_versoes`. Alterações posteriores da definição, inclusive
texto, instruções, período e publicação/arquivamento, geram nova versão.
Atualização de horário técnico e abertura de código não criam versões. Os
códigos de comprovação não entram na consulta das versões.

`missoes_conclusoes_versoes` associa cada nova conclusão à versão utilizada.
As duas tabelas aceitam apenas inserção e possuem chaves estrangeiras que
protegem as referências. O banco grava as versões e as associações na mesma
transação da alteração/conclusão, inclusive quando há outros caminhos de
escrita além do painel. A coordenação consulta
`GET /coordenacao/missoes/:id/versoes` e o botão Versões na lista de missões.

## Recompensas, resgates e retenção

Resgates mantêm nome, descrição, custo, condições de retirada e versão da
recompensa do momento da troca. O encerramento preserva carteiras,
movimentações e comprovantes. O aluno autenticado consulta apenas o próprio
extrato e resgates, mesmo após o término. Novos resgates exigem participação
ativa no ciclo atual e se serializam com o encerramento.

Conforme DP-07, XP e moedas não expiram; os registros históricos não são
apagados por encerramento. Entrega ou cancelamento de um resgate anterior
continuam permitidos à coordenação, com o desfecho e o estorno registrados
pelas regras da lojinha. Relatórios estatísticos e exportações permanecem
fora do escopo da issue, cuja definição ainda não existe.

## Migrations e atualização do legado

Aplicar, antes de iniciar a API atualizada, as migrations pelo procedimento
normal do projeto (`npm run migration:run` na API):

- `1797700000000-EncerramentoHistoricoProgramas`: adiciona o instante de
  encerramento e finaliza participações de programas já encerrados. Como o
  legado não guardava o instante efetivo, usa `programas.atualizado_em` como
  referência de término nesses registros.
- `1797800000000-VersoesHistoricasMissoes`: cria o versionamento e associações.
  Definições importadas têm `origem = migracao`; conclusões preexistentes têm
  `reconstituida = true`. A versão importada contém a definição ainda
  disponível na atualização. Não é possível reconstruir textos antigos que
  tenham sido sobrescritos antes desse versionamento; o painel informa essa
  limitação. Novas conclusões são associadas sem a marca de reconstrução.

As migrations recusam rollback destrutivo do histórico. Uma correção deve
usar outra migration que preserve os registros. Não executar migrations em
banco compartilhado durante testes locais.

## Validação

`test/f35-encerramento.spec.ts` cobre encerramento, imutabilidade, rollback,
isolamento por semestre e propriedade da consulta. Com `F35_TEST_DB_URL`
apontando para PostgreSQL/PostGIS de testes, `test/f35-historico.integration.spec.ts`
cria um banco exclusivo e o remove ao fim: valida atualização do legado,
versões imutáveis, associação de conclusões, concorrência e extrato/resgates
após encerramento. Esse teste também roda no CI. A web tem
`test/f35-historico.test.mjs` e o app, `test/f35_historico_test.dart`.

Validação local em 01/12/2026: 1.350 testes da API sem banco, 251 cenários
de integração PostgreSQL (F35, matching, missões, recompensas e resgates),
269 testes web e 14 testes Flutter aprovados. Builds da API/web, TypeScript
e análise Flutter aprovados; lint da API sem erros, com dois avisos já
existentes fora dos arquivos alterados. As suítes de banco sem variável de
conexão são ignoradas pela execução geral e foram executadas separadamente.
O cenário de carga de 200 alunos simultâneos recebeu `ECONNREFUSED` no
Windows e foi excluído da execução final de regressão; não há aprovação
desse nível de carga nesta validação. Os testes não publicam a aplicação nem
alteram bancos compartilhados.
