# Documento de Escopo do Projeto

## Sistema de Workspaces, Notas e Tarefas

**Versão:** 1.0\
**Data:** 27 de novembro de 2026\
**Status:** Escopo funcional consolidado para validação do Product
Owner\
**Público-alvo:** Product Owner, análise de sistemas e equipe de
desenvolvimento

------------------------------------------------------------------------

## 1. Visão geral

O projeto consiste em uma aplicação de produtividade organizada em
**Workspaces**, que permitem agrupar listas de notas e listas de
tarefas. Cada nota ou tarefa possui conteúdo em Markdown, armazenado em
arquivo `.md` separado, enquanto o MongoDB mantém os metadados e as
referências necessárias para localizar esse conteúdo.

O MVP será inicialmente utilizado por uma única identidade lógica
compartilhada, sem autenticação. Apesar dessa simplificação inicial, a
arquitetura deverá evitar decisões que impeçam a evolução futura para
múltiplos usuários, permissões e compartilhamento de Workspaces.

O objetivo deste documento é consolidar as decisões já tomadas e
registrar propostas técnicas e funcionais recomendadas para preencher
pontos ainda não detalhados. As propostas que não foram explicitamente
aprovadas estão identificadas como **propostas** e devem ser validadas
antes de serem tratadas como requisitos definitivos.

## 2. Objetivos do produto

-   Centralizar notas e tarefas em uma estrutura organizada por
    Workspaces.
-   Permitir a criação e organização de listas independentes de notas e
    de tarefas.
-   Manter o conteúdo textual em arquivos Markdown individuais.
-   Preservar a identidade de cada registro ao convertê-lo ou movê-lo
    entre listas e Workspaces.
-   Evitar perda, inconsistência ou exclusão acidental de dados.
-   Preparar a arquitetura para futura autenticação, colaboração e
    integrações.

## 3. Escopo do MVP

### 3.1 Funcionalidades incluídas

1.  Acesso à aplicação sem login, cadastro ou senha.
2.  Uma identidade lógica compartilhada para o MVP (`user_1`).
3.  Criação e gerenciamento de Workspaces.
4.  Existência de um Workspace inicial por padrão.
5.  Criação e gerenciamento de listas de notas.
6.  Criação e gerenciamento de listas de tarefas.
7.  Criação, leitura, edição, arquivamento, restauração e exclusão de
    notas e tarefas.
8.  Conteúdo de notas e tarefas armazenado em arquivos Markdown
    individuais.
9.  Conversão de nota em tarefa sem duplicar o registro ou o arquivo.
10. Movimentação de registros entre Workspaces, preservando sua
    identidade e conteúdo.
11. Validações de integridade entre Workspaces, listas, registros e
    arquivos.
12. Tratamento de falhas e recuperação de operações incompletas.

### 3.2 Fora do MVP

-   Cadastro, login, senha e autenticação.
-   Contas individuais e isolamento de dados por usuário.
-   Convites, compartilhamento e colaboração entre pessoas.
-   Edição simultânea por vários usuários.
-   Coleção ou módulo de integrações com serviços externos.
-   Armazenamento de anexos e imagens como funcionalidade completa.
-   Automações avançadas e regras configuráveis por usuário.

Esses itens poderão ser incorporados em versões futuras.

## 4. Conceitos e terminologia

  -----------------------------------------------------------------------
  Conceito                            Definição
  ----------------------------------- -----------------------------------
  User                                Identidade lógica proprietária dos
                                      Workspaces e criadora dos
                                      registros.

  Workspace                           Contêiner independente de
                                      organização. Possui listas e
                                      registros próprios.

  Note List                           Lista destinada à organização de
                                      notas.

  Task List                           Lista destinada à organização de
                                      tarefas.

  Note                                Registro de conteúdo textual em
                                      Markdown, sem estado de conclusão.

  Task                                Registro de conteúdo textual em
                                      Markdown que possui estado de
                                      conclusão.

  Arquivamento                        Retirada de um item do fluxo ativo,
                                      preservando seus dados para
                                      consulta ou restauração.

  Exclusão permanente                 Remoção definitiva do registro e de
                                      seu arquivo Markdown associado.
  -----------------------------------------------------------------------

Os nomes e títulos são atributos editáveis, não identificadores.
Portanto, poderão existir Workspaces, listas ou notas com nomes iguais.

## 5. Usuários e modelo de acesso

### 5.1 MVP

O MVP não terá autenticação. Todas as sessões utilizarão a mesma
identidade lógica, identificada internamente como `user_1`.

Essa identidade representa o usuário proprietário padrão do ambiente,
não uma conta individual autenticada. Portanto, o sistema não deverá
apresentar a ausência de login como se existisse isolamento de dados
entre pessoas.

### 5.2 Preparação para evolução

A coleção `users` será mantida desde o início para preparar a evolução.
O modelo deverá permitir que, futuramente, cada usuário tenha seus
próprios Workspaces e participe de Workspaces compartilhados.

**Proposta:** manter `owner_user_id` no Workspace e `created_by` nos
registros e listas. O campo `created_by` representa o criador original e
não deve ser alterado quando um registro for movido para outro
Workspace.

### 5.3 Compartilhamento futuro

O compartilhamento não faz parte do MVP. A proposta futura é:

1.  Um Workspace começa privado e possui um proprietário.
2.  O proprietário gera um convite por link.
3.  A pessoa convidada acessa o sistema e aceita o convite.
4.  Após a aceitação, o Workspace aparece na lista de Workspaces dessa
    pessoa.
5.  A participação é representada por uma estrutura equivalente a
    `workspace_members`, contendo `workspace_id`, `user_id`, `role`,
    estado do convite e datas relevantes.

Os papéis iniciais previstos são `owner` e `viewer`. O campo `role` pode
existir desde que seja útil para preparar a estrutura, mas no MVP sua
atribuição será sempre `owner`, pois há apenas uma identidade lógica.
Permissões mais granulares deverão ser definidas antes da implementação
do compartilhamento.

## 6. Workspaces

### 6.1 Regras funcionais

-   O sistema deverá disponibilizar um Workspace inicial.
-   O usuário poderá criar mais de um Workspace; isso é opcional.
-   Cada Workspace é um contêiner independente para suas listas e
    registros.
-   Listas e registros pertencem a um único Workspace por vez.
-   Workspaces poderão ser arquivados para preservação e retirados do
    conjunto ativo.
-   Um Workspace poderá ser excluído permanentemente, observando as
    regras de preservação de conteúdo.
-   O sistema deverá manter pelo menos um Workspace ativo. Não será
    permitido arquivar ou excluir o último Workspace ativo.

### 6.2 Exclusão de Workspace

Antes de excluir um Workspace, o sistema deverá informar que seus
conteúdos serão afetados.

A regra definida é que os conteúdos do Workspace serão excluídos junto
com ele, exceto os itens que o usuário transferir previamente para outro
Workspace. A interface deverá oferecer a oportunidade de revisar e
transferir itens que devam ser preservados.

**Proposta:** exigir confirmação explícita, apresentar a quantidade e os
tipos de itens afetados e executar a exclusão como uma operação
controlada e recuperável. A exclusão não deverá começar se houver uma
operação crítica pendente envolvendo o Workspace.

### 6.3 Arquivamento e restauração

Arquivar não é excluir. Os dados arquivados permanecem armazenados e
poderão ser restaurados.

**Proposta:** um Workspace arquivado não deverá receber novas listas ou
registros enquanto permanecer arquivado. A restauração deverá reativar o
Workspace sem alterar IDs, conteúdo ou datas originais de criação.

## 7. Listas

### 7.1 Listas de notas

A coleção `note_lists` armazenará listas destinadas à organização de
notas. Cada lista pertence a um Workspace.

### 7.2 Listas de tarefas

A coleção `task_lists` armazenará listas destinadas à organização de
tarefas. Cada lista pertence a um Workspace.

### 7.3 Regras comuns

-   Cada lista possui ID próprio.
-   O nome da lista não é único; nomes duplicados são permitidos.
-   A lista pertence a um único Workspace.
-   A lista deverá possuir posição ou ordenação para permitir
    organização na interface.
-   Listas arquivadas não deverão receber novos registros.
-   O arquivamento preserva os dados e deve permitir restauração.

### 7.4 Conclusão de listas de tarefas

Quando todas as tarefas de uma lista estiverem concluídas, a lista
poderá assumir o estado de concluída. O usuário decide quando
arquivá-la; não haverá arquivamento automático ao iniciar uma sessão.

Uma automação opcional, configurável por usuário, poderá ser considerada
em versão futura.

**Proposta a validar:** ao reabrir uma lista de tarefas arquivada, as
tarefas concluídas deverão voltar ao estado ativo e seus campos
`completed_at` deverão ser limpos. Essa regra foi considerada
anteriormente, mas precisa de confirmação do Product Owner antes de ser
implementada.

### 7.5 Exclusão de listas

A exclusão de uma lista deverá apresentar um aviso explícito sobre os
registros associados.

A decisão discutida é que a exclusão da lista pode levar à exclusão
permanente das notas ou tarefas vinculadas. Antes de confirmar, a
aplicação deverá permitir que o usuário preserve os itens relevantes,
por exemplo, movendo-os para outra lista ou Workspace, ou arquivando-os
quando a regra de negócio permitir.

A operação deverá impedir referências quebradas e arquivos órfãos. A
política exata de preservação e exclusão de cada tipo de item deverá ser
definida na interface antes da implementação.

## 8. Notas e tarefas

### 8.1 Modelo unificado

Notas e tarefas serão armazenadas na mesma coleção `notes`. O campo
`type` diferencia os tipos:

-   `note`: nota.
-   `task`: tarefa.

Essa abordagem evita duplicação de estruturas e permite reaproveitar o
mesmo mecanismo de armazenamento de conteúdo.

### 8.2 Identidade e conversão

Cada registro possui um identificador único. O título não é
identificador e pode ser repetido.

A conversão de nota para tarefa deverá: - Atualizar o campo `type`. -
Atualizar a referência de lista para uma lista de tarefas válida. -
Preservar o mesmo `_id`. - Preservar o mesmo arquivo Markdown. -
Preservar o conteúdo e a data original de criação.

Não deverá ser criado um segundo documento nem uma cópia do arquivo para
realizar a conversão.

A conversão inversa deverá seguir o mesmo princípio, desde que permitida
pelas regras de negócio e realizada para uma lista de notas válida.

### 8.3 Movimentação entre Workspaces

Um registro poderá ser movido de um Workspace para outro. A movimentação
deverá atualizar `workspace_id` e `list_id`, mantendo:

-   `_id` original;
-   `created_at` original;
-   `created_by` original;
-   conteúdo Markdown e sua identidade de arquivo.

A lista de destino deverá ser compatível com o tipo do registro e
pertencer ao Workspace de destino. A operação deverá ser validada e
coordenada pelo backend.

### 8.4 Estados

Estados definidos para notas: - `active` - `archived`

Uma nota não poderá ter estado `completed`.

Estados definidos para tarefas: - `active` - `completed` - `archived`

A conclusão de uma tarefa deverá registrar `completed_at`. Ao reativar
uma tarefa, o campo deverá ser limpo.

**Proposta:** arquivamento deverá registrar `archived_at`; restauração
deverá limpar esse campo. Estados incompatíveis com o tipo deverão ser
rejeitados pela camada de domínio.

### 8.5 Exclusão de notas e tarefas

A exclusão permanente deverá exigir confirmação explícita. Arquivar
deverá ser a alternativa não destrutiva.

Foi discutida a possibilidade de, ao excluir uma tarefa, perguntar se a
nota relacionada também deve ser excluída. Entretanto, o relacionamento
entre uma tarefa e uma nota independente ainda não está completamente
especificado. Portanto, essa exclusão em cascata não deverá ser
implementada até que o vínculo, sua cardinalidade e seu comportamento
sejam definidos.

## 9. Persistência e armazenamento de conteúdo

### 9.1 MongoDB

O banco de dados será MongoDB. Ele armazenará metadados, estados,
relacionamentos e referências aos arquivos, mas não o corpo integral do
Markdown.

### 9.2 Arquivos Markdown

Cada nota ou tarefa terá seu próprio arquivo `.md`, inclusive conteúdos
pequenos. O Markdown será o formato canônico do conteúdo textual.

Estrutura inicial proposta:

``` text
backend/
├── src/
│   ├── controllers/
│   ├── models/
│   ├── routes/
│   ├── services/
│   └── ...
├── content/
│   ├── notes/
│   └── attachments/
├── .env
└── package.json
```

`content/notes/` armazenará os arquivos Markdown. `content/attachments/`
ficará reservado para anexos futuros, como imagens e outros arquivos. Os
binários não deverão ser incorporados ao corpo Markdown; o documento
deverá conter referências aos anexos.

### 9.3 Identificação dos arquivos

**Proposta técnica:** utilizar o `_id` MongoDB (`ObjectId`) convertido
para hexadecimal como nome do arquivo, com extensão `.md`.

Exemplo:

``` text
content/notes/65a1f2c8b93e4d7a12345678.md
```

O tipo `ObjectId` é uma recomendação técnica decorrente da escolha do
MongoDB; a confirmação definitiva do tipo de identificador fica para a
implementação.

Não utilizar títulos, nomes pessoais ou sequências simples como
`note1.md` nos nomes dos arquivos. O identificador não sequencial
facilita a associação técnica sem expor o título no caminho, mas **não é
mecanismo de segurança nem criptografia**.

### 9.4 Referência armazenada no MongoDB

Exemplo conceitual:

``` javascript
content_file: {
  storage_key: "notes/65a1f2c8b93e4d7a12345678.md",
  filename: "65a1f2c8b93e4d7a12345678.md",
  format: "md",
  size: 2048,
  checksum: "sha256:..."
}
```

-   `storage_key`: caminho relativo à raiz de conteúdo.
-   `filename`: nome do arquivo.
-   `format`: formato do conteúdo.
-   `size`: tamanho em bytes, recomendado para controle operacional.
-   `checksum`: verificação de integridade, recomendada, mas não
    obrigatória no MVP.

Não armazenar caminhos absolutos do sistema operacional no banco. O
backend deverá resolver o caminho a partir de uma raiz de armazenamento
configurada.

### 9.5 Isolamento e segurança do armazenamento

-   A pasta `content/` deverá ficar fora dos diretórios públicos do
    frontend.
-   O frontend não deverá acessar diretamente os arquivos no sistema de
    arquivos.
-   Toda leitura, gravação, atualização e exclusão deverá passar pelo
    backend.
-   O backend deverá validar o `storage_key`, impedir path traversal e
    garantir que o caminho resolvido permaneça dentro da raiz
    autorizada.
-   A implementação deverá encapsular o armazenamento em um serviço,
    permitindo substituir o filesystem local por armazenamento em nuvem
    no futuro sem alterar as regras de negócio.

## 10. Consistência entre MongoDB e filesystem

MongoDB e filesystem são sistemas de persistência distintos; uma
operação comum não constitui uma transação ACID única entre ambos. Por
isso, o backend deverá coordenar as etapas, detectar falhas e recuperar
operações incompletas.

### 10.1 Princípio aprovado

Uma operação só deverá ser apresentada como concluída quando todas as
etapas obrigatórias tiverem sucesso e o resultado tiver sido verificado.

O sistema deverá: - tentar novamente em falhas recuperáveis; -
interromper e informar o erro quando não for possível concluir com
segurança; - manter registro durável de operações incompletas; - retomar
a recuperação após reinicialização do backend; - evitar duplicação de
registros ou arquivos em novas tentativas.

### 10.2 Criação de nota ou tarefa

Fluxo acordado:

1.  O backend gera o identificador do registro.
2.  Cria o arquivo Markdown correspondente.
3.  Verifica se o arquivo foi criado e está acessível.
4.  Registra os metadados no MongoDB.
5.  Só então informa sucesso à aplicação.

Se a criação do arquivo falhar, o documento não deverá ser apresentado
como criado. O backend deverá tentar novamente em caso de falha
recuperável. Se não conseguir concluir, deverá informar o erro e manter
o estado da operação para recuperação, sem deixar um registro normal
apontando para um arquivo inexistente.

**Proposta técnica de implementação:** gravar inicialmente em arquivo
temporário, fazer flush/fechamento e, quando aplicável, renomear
atomicamente para o nome definitivo. A operação deverá possuir uma
chave/idempotency key para que uma repetição não crie duplicatas. Se a
gravação do MongoDB falhar depois da criação do arquivo, o backend
deverá compensar removendo o arquivo ou manter a operação pendente para
recuperação controlada.

### 10.3 Exclusão de nota ou tarefa

Ordem expressamente definida:

1.  Localizar e validar o arquivo Markdown associado.
2.  Tentar excluir o arquivo.
3.  Verificar que o arquivo realmente não existe mais.
4.  Somente depois excluir o documento correspondente no MongoDB.
5.  Confirmar a conclusão ao usuário.

Se o arquivo não puder ser excluído, a operação deverá ser interrompida
e o registro deverá permanecer no MongoDB. O sistema deverá informar o
erro e tentar novamente conforme a política de recuperação.

Caso o arquivo seja excluído, mas a exclusão do documento no MongoDB
falhe, o registro deverá ficar em estado interno de exclusão pendente,
sem permitir edição normal. O backend deverá tentar concluir a exclusão
do documento posteriormente.

### 10.4 Atualização e movimentação

Atualizações que envolvam conteúdo Markdown deverão coordenar a gravação
do arquivo e a atualização dos metadados. A aplicação não deverá
informar sucesso se o conteúdo persistido e os metadados ficarem
divergentes.

Movimentações entre Workspaces deverão atualizar referências e metadados
de forma consistente, preservando o arquivo e o identificador. Uma falha
deverá deixar a operação recuperável, sem expor um estado parcialmente
movido como definitivo.

### 10.5 Registro e recuperação de operações

**Proposta técnica:** criar um mecanismo durável de operações pendentes,
por exemplo, uma coleção `file_operations`, ou uma estrutura equivalente
de fila/log persistente.

Campos conceituais: - identificador da operação; - tipo (`create`,
`update`, `delete`, `move`); - ID do registro afetado; - estado
(`pending`, `processing`, `completed`, `failed`); - número de
tentativas; - última mensagem de erro; - datas de criação, atualização e
próxima tentativa; - dados mínimos necessários para retomar a operação.

O mecanismo deverá ser idempotente, suportar retomada após
reinicialização e evitar que duas rotinas processem simultaneamente a
mesma operação.

**Política proposta:** utilizar novas tentativas com intervalo
progressivo (backoff), limite configurável e registro de falha
definitiva para intervenção. Não repetir indefinidamente operações sem
controle. O limite, os intervalos e a política de intervenção deverão
ser definidos na implementação.

### 10.6 Arquivos órfãos e registros sem arquivo

Deverão existir rotinas de diagnóstico para detectar: - arquivo sem
documento correspondente no MongoDB; - documento ativo apontando para
arquivo inexistente; - operação pendente há tempo excessivo; - arquivo
temporário abandonado.

A rotina de diagnóstico não deverá excluir automaticamente dados
potencialmente recuperáveis. A limpeza deverá ocorrer somente após
validação e aplicação de uma política segura de recuperação.

## 11. Concorrência e edição simultânea

A necessidade futura foi identificada: detectar quando outra sessão
estiver editando uma nota e impedir edição simultânea conflitante. A
experiência desejada é exibir um aviso de que o conteúdo está sendo
editado e, inicialmente, bloquear a segunda edição.

No MVP, como existe uma identidade lógica compartilhada e não há login,
ainda será necessário distinguir sessões, abas ou navegadores. Essa
identidade de sessão não deverá ser confundida com um usuário
autenticado.

**Proposta técnica:** implementar um bloqueio temporário (*editing
lock*) associado ao registro, com: - `session_id`; - `locked_at`; -
`expires_at`.

O bloqueio deverá ter prazo de expiração, renovação enquanto a sessão
estiver editando e liberação ao sair normalmente. Se o navegador fechar
ou a conexão cair, o bloqueio expirará automaticamente. O backend deverá
validar o bloqueio em toda operação de gravação, não apenas na
interface.

O formato definitivo, duração do bloqueio, intervalo de renovação e
política para retomada após expiração permanecem pendentes de
especificação.

## 12. Modelo de dados conceitual

Os campos abaixo constituem uma proposta de referência. Os campos
marcados como recomendados ou pendentes deverão ser confirmados durante
o desenho técnico.

### 12.1 `users`

  Campo          Finalidade
  -------------- -----------------------------
  `_id`          Identificador único.
  `name`         Nome de exibição.
  `created_at`   Data de criação.
  `updated_at`   Data da última atualização.

No MVP haverá uma identidade lógica padrão, `user_1`.

### 12.2 `workspaces`

  Campo             Finalidade
  ----------------- ---------------------------------------------
  `_id`             Identificador único.
  `owner_user_id`   Referência ao proprietário.
  `name`            Nome do Workspace.
  `status`          Estado, por exemplo `active` ou `archived`.
  `created_at`      Data de criação.
  `updated_at`      Data da última atualização.
  `archived_at`     Data de arquivamento, quando aplicável.

### 12.3 `note_lists`

  Campo            Finalidade
  ---------------- -----------------------------------------
  `_id`            Identificador único.
  `workspace_id`   Workspace proprietário da lista.
  `name`           Nome da lista.
  `status`         Estado da lista.
  `position`       Ordenação na interface.
  `created_by`     Criador original.
  `created_at`     Data de criação.
  `updated_at`     Data da última atualização.
  `archived_at`    Data de arquivamento, quando aplicável.

### 12.4 `task_lists`

  Campo            Finalidade
  ---------------- ---------------------------------------------------------
  `_id`            Identificador único.
  `workspace_id`   Workspace proprietário da lista.
  `name`           Nome da lista.
  `status`         Estado da lista, incluindo eventual estado `completed`.
  `position`       Ordenação na interface.
  `created_by`     Criador original.
  `created_at`     Data de criação.
  `updated_at`     Data da última atualização.
  `completed_at`   Data de conclusão, se esse estado for adotado.
  `archived_at`    Data de arquivamento, quando aplicável.

O uso de `completed_at` na lista é uma proposta a validar; a conclusão
das tarefas individuais é parte do modelo funcional.

### 12.5 `notes`

Apesar do nome da coleção, ela armazena notas e tarefas.

  -----------------------------------------------------------------------
  Campo                               Finalidade
  ----------------------------------- -----------------------------------
  `_id`                               Identificador único.

  `workspace_id`                      Workspace atual do registro.

  `list_id`                           Lista atual, compatível com o tipo.

  `type`                              `note` ou `task`.

  `title`                             Título do registro.

  `content_file`                      Referência ao arquivo Markdown.

  `status`                            Estado compatível com o tipo.

  `created_by`                        Criador original; não muda ao mover
                                      o registro.

  `created_at`                        Data original de criação.

  `updated_at`                        Data da última atualização.

  `completed_at`                      Data de conclusão, aplicável a
                                      tarefas.

  `archived_at`                       Data de arquivamento, quando
                                      aplicável.

  `editing_lock`                      Estrutura de bloqueio de edição,
                                      proposta para implementação.
  -----------------------------------------------------------------------

### 12.6 `file_operations` --- proposta

Coleção recomendada para registrar operações de filesystem pendentes e
permitir recuperação confiável. Sua inclusão definitiva deverá ser
confirmada no desenho técnico.

### 12.7 `workspace_members` e `modules` --- futuro

-   `workspace_members`: associação de usuários a Workspaces, com papel
    e estado de convite; fora do MVP.
-   `modules`: integrações com APIs e outros programas; adiada até que
    os casos de uso estejam mais claros.

## 13. Regras de integridade de dados

O backend deverá garantir, no mínimo, as seguintes regras:

1.  Todo Workspace referencia um usuário existente.
2.  Todo registro pertence a um Workspace existente.
3.  Toda lista pertence a um Workspace existente.
4.  O `list_id` de um registro deve apontar para uma lista compatível
    com seu `type`.
5.  A lista e o registro devem pertencer ao mesmo Workspace.
6.  Uma nota não pode assumir estado `completed`.
7.  Listas arquivadas não recebem novos registros.
8.  Listas de tarefas concluídas não recebem novas tarefas até serem
    reabertas, caso essa regra seja confirmada.
9.  Converter nota em tarefa preserva `_id` e arquivo.
10. Mover um registro preserva `_id`, `created_at` e `created_by`.
11. Arquivar não equivale a excluir.
12. Exclusão permanente exige confirmação explícita.
13. Exclusões em cascata não podem deixar referências quebradas ou
    arquivos órfãos sem tratamento.
14. Deve existir pelo menos um Workspace ativo.
15. Operações de conteúdo devem manter consistência entre MongoDB e
    filesystem.
16. Uma operação pendente não pode ser apresentada como concluída.
17. Operações repetidas devem ser idempotentes ou protegidas contra
    duplicação.
18. O backend deve validar todas as regras, mesmo que a interface também
    faça validações.

MongoDB não impõe automaticamente chaves estrangeiras relacionais.
Portanto, a integridade referencial deverá ser garantida pela lógica da
aplicação, com índices e validações apropriados.

## 14. Requisitos não funcionais

### 14.1 Segurança

-   Manter arquivos de conteúdo fora da área pública.
-   Não aceitar caminhos de arquivo arbitrários fornecidos pelo cliente.
-   Validar e normalizar caminhos no backend.
-   Utilizar variáveis de ambiente para configurações sensíveis.
-   Não registrar conteúdo privado integral em logs de erro.
-   Planejar autenticação e autorização antes de liberar acesso
    multiusuário.
-   Não considerar nomes de arquivo não sequenciais como proteção de
    acesso.

### 14.2 Confiabilidade

-   Operações de filesystem devem ser centralizadas em um serviço.
-   Falhas devem produzir mensagens compreensíveis e logs técnicos
    úteis.
-   Operações críticas devem poder ser retomadas.
-   Rotinas de recuperação devem ser idempotentes.
-   Deve haver monitoramento de operações pendentes e inconsistências.

### 14.3 Desempenho e escalabilidade

-   Manter o conteúdo Markdown fora dos documentos MongoDB para separar
    metadados e conteúdo.
-   Criar índices para referências frequentemente consultadas.
-   Evitar carregar o conteúdo completo quando a tela precisar apenas de
    metadados.
-   Projetar a camada de armazenamento para permitir migração para
    serviço externo.

Não foi estabelecida uma meta numérica de desempenho ou volume para o
MVP. Esses limites deverão ser definidos quando houver estimativa de
usuários, registros e ambiente de implantação.

### 14.4 Manutenibilidade

-   Separar controllers, rotas, modelos, validações e serviços.
-   Concentrar regras de negócio em serviços/domínio, evitando
    duplicá-las em controllers.
-   Manter a lógica de armazenamento independente do provedor.
-   Documentar contratos e erros das operações.
-   Cobrir regras críticas com testes automatizados.

## 15. Arquitetura lógica proposta

A arquitetura inicial deverá separar:

1.  **Frontend:** interface para Workspaces, listas, notas e tarefas.
2.  **API/backend:** recebe solicitações, valida entradas e aplica
    regras de negócio.
3.  **Camada de domínio/serviços:** implementa conversão, movimentação,
    arquivamento, exclusão e integridade.
4.  **Repositórios MongoDB:** persistem e consultam metadados.
5.  **Serviço de armazenamento:** cria, lê, atualiza e exclui arquivos
    Markdown.
6.  **Mecanismo de recuperação:** processa operações pendentes e
    verifica inconsistências.

O frontend não deverá manipular diretamente o MongoDB nem acessar
diretamente o filesystem.

## 16. Tratamento de erros e experiência do usuário

A aplicação deverá distinguir, sempre que possível: - erro de
validação; - registro ou lista não encontrado; - operação não permitida
pelo estado atual; - falha temporária de banco de dados; - falha de
leitura ou escrita de arquivo; - operação pendente de recuperação; -
falha definitiva que exige nova ação ou suporte.

As mensagens para o usuário deverão explicar o que aconteceu sem expor
detalhes internos sensíveis. Em operações pendentes, a interface deverá
deixar claro que a ação ainda não foi concluída.

**Proposta:** usar identificadores de erro estáveis na API e mensagens
de interface associadas a esses identificadores. Logs técnicos deverão
conter contexto suficiente para diagnóstico, sem armazenar segredos ou
conteúdo sensível desnecessário.

## 17. Backup e recuperação de desastre

O backup deverá contemplar tanto: - os dados do MongoDB; - a pasta
`content/`, incluindo notas e anexos.

Um backup de apenas um desses componentes não é suficiente para
restaurar o sistema integralmente.

**Proposta:** definir procedimento de backup consistente, retenção,
teste periódico de restauração e verificação de integridade. Como
operações podem estar em andamento, o procedimento deverá coordenar ou
registrar o estado das operações pendentes para evitar restaurar
metadados e arquivos de momentos incompatíveis.

## 18. Testes e critérios gerais de aceite

Antes de considerar o MVP pronto, deverão existir testes para os fluxos
principais e para falhas.

### 18.1 Workspaces e listas

-   Criar o Workspace inicial e novos Workspaces.
-   Impedir a remoção/arquivamento do último Workspace ativo.
-   Arquivar e restaurar Workspace sem perder seus dados.
-   Garantir que listas pertençam ao Workspace correto.
-   Impedir que listas arquivadas recebam novos registros.

### 18.2 Notas e tarefas

-   Criar, ler e atualizar notas e tarefas.
-   Impedir estado `completed` em notas.
-   Concluir e reativar tarefas com atualização correta de
    `completed_at`.
-   Converter nota em tarefa preservando ID e arquivo.
-   Mover registro preservando identidade, criador e data de criação.
-   Confirmar exclusão permanente antes de executá-la.

### 18.3 Persistência e recuperação

-   Falha na criação do arquivo não pode produzir nota normal no
    MongoDB.
-   Falha ao excluir arquivo deve manter o documento no MongoDB.
-   Falha no MongoDB após exclusão do arquivo deve gerar operação
    recuperável.
-   Reinicialização do backend não pode perder operações pendentes.
-   Repetição da mesma operação não pode criar duplicatas.
-   Arquivos órfãos e referências quebradas devem ser detectáveis.
-   O backend deve verificar o resultado real das operações, não apenas
    presumir sucesso a partir da ausência de exceção.

### 18.4 Segurança e integridade

-   Tentativas de path traversal devem ser bloqueadas.
-   O cliente não pode escolher livremente caminhos do filesystem.
-   Registros não podem apontar para listas de outro Workspace.
-   O frontend não pode contornar as validações do backend.

## 19. Funcionalidades futuras recomendadas

A lista abaixo é um roadmap sugerido, não um compromisso de
implementação:

### Fase futura A --- Contas e colaboração

-   Cadastro e autenticação.
-   Recuperação de conta e gestão de sessões.
-   Convites por link e aceitação de convite.
-   Papéis e permissões por Workspace.
-   Bloqueio de edição simultânea com identidade de sessão.
-   Histórico de alterações e auditoria.

### Fase futura B --- Conteúdo avançado

-   Anexos e imagens.
-   Pré-visualização de Markdown.
-   Busca textual em títulos e conteúdo.
-   Tags, filtros e ordenação avançada.
-   Histórico de versões e restauração de conteúdo.

### Fase futura C --- Automação e integrações

-   Coleção `modules` para integrações.
-   Integração com APIs e ferramentas externas.
-   Regras de automação configuráveis.
-   Arquivamento automático opcional de listas concluídas.
-   Notificações e lembretes.

### Fase futura D --- Armazenamento e operação

-   Migração do filesystem local para armazenamento em nuvem.
-   Backups automatizados e restauração assistida.
-   Monitoramento operacional e alertas.
-   Ferramentas administrativas para operações pendentes.

## 20. Decisões pendentes de validação

Os itens abaixo não devem ser tratados como decisões finais até
confirmação do Product Owner:

1.  Tipo definitivo de identificador MongoDB (recomendação: `ObjectId`).
2.  Se a coleção `file_operations` será adotada ou se outro mecanismo
    persistente será utilizado.
3.  Limite e intervalos das tentativas automáticas, política de falha
    definitiva e intervenção manual.
4.  Política exata de exclusão e preservação ao excluir listas e
    Workspaces.
5.  Existência, cardinalidade e comportamento do vínculo entre uma
    tarefa e uma nota independente.
6.  Comportamento ao reabrir uma lista de tarefas arquivada e eventual
    limpeza de `completed_at`.
7.  Estados definitivos permitidos para listas e Workspaces.
8.  Duração, renovação e expiração do bloqueio de edição.
9.  Se listas de tarefas concluídas bloqueiam novas tarefas até serem
    reabertas.
10. Regras de ordenação e movimentação de listas.
11. Limites de tamanho, volume e desempenho, se necessários.
12. Stack tecnológica definitiva do frontend e backend, além de ambiente
    de implantação.

## 21. Riscos identificados e mitigação

  -----------------------------------------------------------------------
  Risco                   Impacto                 Mitigação proposta
  ----------------------- ----------------------- -----------------------
  MongoDB e filesystem    Conteúdo perdido ou     Operações coordenadas,
  divergirem              referência inválida     estados pendentes,
                                                  tentativas e
                                                  reconciliação.

  Backend encerrar        Estado parcial          Registro persistente da
  durante uma operação                            operação e recuperação
                                                  após reinício.

  Repetição de operação   Dados inconsistentes    Idempotência e
  criar duplicatas                                identificadores de
                                                  operação.

  Exclusão em cascata     Perda de conteúdo       Confirmação, revisão
  incorreta                                       dos itens afetados e
                                                  política explícita.

  Caminho de arquivo      Acesso indevido a       Validação de caminho e
  manipulado              arquivos                confinamento à raiz de
                                                  conteúdo.

  Edição concorrente      Sobrescrita de conteúdo Bloqueio temporário e
                                                  validação no backend.

  Backup incompleto       Restauração impossível  Backup conjunto do
                                                  MongoDB e diretório de
                                                  conteúdo.

  MVP sem autenticação    Acesso compartilhado    Limitar o ambiente e
                          sem isolamento          implementar
                                                  autenticação antes de
                                                  uso multiusuário real.
  -----------------------------------------------------------------------

## 22. Plano de implementação recomendado

A ordem abaixo reduz dependências e riscos:

1.  Confirmar as decisões pendentes que afetam o modelo de dados.
2.  Definir contratos da API e validações de domínio.
3.  Criar modelos e índices MongoDB.
4.  Implementar serviço de armazenamento Markdown e testes de
    filesystem.
5.  Implementar mecanismo de operações pendentes e recuperação.
6.  Implementar Workspaces e listas.
7.  Implementar notas e tarefas, incluindo conversão e movimentação.
8.  Implementar arquivamento, restauração e exclusão controlada.
9.  Implementar tratamento de erros, logs e diagnóstico de
    inconsistências.
10. Implementar frontend e integrar os fluxos.
11. Executar testes funcionais, de falha, integridade e segurança.
12. Definir backup, restauração e implantação do MVP.

------------------------------------------------------------------------

## 23. Resumo executivo para o Product Owner

O MVP será uma aplicação de organização pessoal baseada em Workspaces,
listas, notas e tarefas. Não haverá autenticação na primeira versão:
todas as sessões compartilharão a identidade lógica `user_1`. A
estrutura, entretanto, será preparada para suportar múltiplos usuários e
compartilhamento futuramente.

MongoDB armazenará os metadados e relacionamentos. Cada nota ou tarefa
terá um arquivo Markdown próprio, mantido em diretório privado do
backend. A conversão entre nota e tarefa e a movimentação entre
Workspaces preservarão o identificador e o arquivo original.

A principal diretriz técnica aprovada é a integridade entre banco e
filesystem. O sistema deverá verificar cada etapa, tentar novamente em
falhas recuperáveis, registrar operações incompletas e nunca informar
sucesso antes da confirmação do resultado. Na exclusão, o arquivo
Markdown deverá ser efetivamente removido antes da exclusão do documento
no MongoDB.

O escopo estabelece uma base funcional e técnica para iniciar o desenho
detalhado e a implementação. Os itens pendentes listados neste documento
deverão ser validados pelo Product Owner antes de se tornarem requisitos
definitivos.
