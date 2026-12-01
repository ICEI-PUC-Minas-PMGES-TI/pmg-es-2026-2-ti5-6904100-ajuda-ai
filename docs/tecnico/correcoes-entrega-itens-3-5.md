# Correções da entrega — notificações, edição de candidaturas e lote

Implementação na branch `fix/correcoes-entrega`, em 01/12/2026. Este documento
registra o comportamento vigente e substitui referências anteriores à
imutabilidade absoluta das respostas de candidaturas ainda sem decisão.

## Notificações — F34

Web e app reconhecem destinos de candidatura, vínculo, encontro, missão e resgate.
Links são internos e pertencem a uma lista de rotas permitidas. O semestre é
preservado na navegação e na URL da web. Programa indisponível produz mensagem,
sem substituir o contexto pelo programa vigente. Avisos legados de candidatura
ou vínculo sem semestre abrem o histórico, pois não identificam com segurança
uma candidatura específica.

Os novos avisos de missão e encontro incluem ID e semestre. Os avisos de resgate
incluem o programa gravado na troca, quando identificado. Encontros e comprovantes
são consultados pelas rotas autenticadas que verificam o proprietário ou os
participantes; missões individuais são localizadas na lista autorizada do aluno.
Registro removido, inacessível, missão de outro semestre ou público incompatível
recebe indicação explícita de indisponibilidade. Nenhum detalhe alternativo é
mostrado no lugar do registro solicitado.
Avisos antigos de missão recuperam o ID a partir da chave interna já persistida;
se a missão não estiver mais autorizada, o destino informa indisponibilidade.

Na web, encontros e missões têm consulta própria e informam que responder ao
convite, confirmar presença e executar missões são ações do app. O app abre a
missão ou o comprovante individual; encontros passam pela validação de acesso e
programa antes de abrir os detalhes. Resgates legados sem programa identificado
continuam consultáveis pelo proprietário e são apresentados como tal.

## Edição de candidaturas

`GET /cadastro/candidatura?programa=AAAA/N` consulta a candidatura do usuário do
JWT. `PATCH /cadastro/candidatura` recebe `{programa, versaoBase, respostas}`.
Não aceita selecionar outra conta ou mudar a modalidade da candidatura.

Padrinhos e apadrinhados editam respostas com situação `pendente` ou `em_analise`,
durante a janela de inscrições, com programa e formulário abertos e sem vínculo
ativo. Candidaturas aprovadas, rejeitadas, concluídas, encerradas ou históricas
ficam disponíveis somente para consulta. Uma rejeição exige tratamento próprio
da coordenação; editar respostas não reabre uma decisão.

As perguntas e opções usadas na validação são as da versão respondida na inscrição.
Campos fixos, período/modalidade, preferência de gênero e requisitos do programa
são revalidados. A declaração de primeiro período também é preservada no cadastro.
Metadados enviados pelo cliente são descartados.

Cada alteração efetiva preserva as respostas anteriores, formulário, versão,
instante e autoria em `_servidor.edicoes`, incrementa `versaoRespostas` e volta a
candidatura para `pendente`. Conferências acadêmicas anteriores ficam no histórico
privado da coordenação; nenhuma nota interna é copiada para respostas do aluno.
A nova conferência deve indicar a versão atual das respostas. Uma tela de
coordenação desatualizada recebe conflito e não consegue validar as respostas
antigas. A aprovação também exige uma conferência da versão atual.

O aluno e a coordenação consultam o histórico na web e no app. Edições simultâneas
usam versão base e travas na ordem programa → participação: uma versão diferente
recebe 409. Repetir o mesmo conteúdo já salvo não cria revisão adicional.
O perfil geral da conta não é sobrescrito pela edição da fotografia da candidatura.

## Aprovação de matching em lote

Web e app permitem seleção explícita de até 50 sugestões pendentes, limpeza da
seleção, confirmação com programa e quantidade, e apresentação de resultados
individuais. `POST /coordenacao/matching/sugestoes/aprovar-lote` exige coordenação
e `{programa, ids, confirmar:true}`.

Cada sugestão reutiliza a aprovação individual em uma transação própria. Programa,
elegibilidade, dados da rodada, capacidade e conflitos são revalidados sob as
mesmas travas. Uma recusa não aborta os demais itens. Repetições reutilizam o
vínculo aprovado e não duplicam grupo, vínculo, decisão ou chat. Falha interna ou
resposta não confirmada é apresentada como indeterminada, permitindo atualizar e
repetir com segurança, sem anunciar uma recusa que não foi confirmada.

## Verificação e publicação

Há testes de API para propriedade, ciclo, formulário original, bloqueios, versões,
conferência desatualizada, repetição e recusas individuais. Testes de interface
cobrem confirmação, edição, histórico, destinos inacessíveis e programa divergente.
O teste `matching-lote.integration.spec.ts` usa PostgreSQL isolado para validar
duas instâncias aprovando o mesmo lote, autorização HTTP e edições simultâneas.

Estas três partes usam colunas JSON e estruturas existentes e não acrescentam
migration. A migration de sessões revogáveis da etapa anterior continua necessária
ao publicar a branch. Código validado localmente não atualiza o deploy nem o APK.
