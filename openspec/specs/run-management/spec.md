# run-management Specification

## Purpose

Define o ciclo de vida de uma execução (verificação de uma URL) na API do Sondagem: como é criada e validada, como avança de status, o que é registrado e como é consultada e guardada.

## Requirements

### Requirement: Criar execução
A API SHALL criar e iniciar uma execução em `POST /api/runs` a partir de um corpo JSON com `url` e `scenarios`, respondendo 201 com a execução completa em JSON.

#### Scenario: Pedido válido
- **WHEN** o cliente envia `POST /api/runs` com `{ "url": "https://example.com", "scenarios": ["load"] }`
- **THEN** a resposta tem status 201
- **AND** o corpo contém `id`, `createdAt`, `url`, `requireLogin`, `scenarios`, `config`, `status`, `error`, `logs` e `results`
- **AND** `status` é `queued` ou `running`

#### Scenario: Valores padrão
- **WHEN** o cliente não envia `loadRepeats` nem `requireLogin`
- **THEN** a execução é criada com `config.loadRepeats` igual a 3 e `requireLogin` igual a `false`

### Requirement: Validação da URL
A API SHALL recusar com status 400 e corpo `{ "error": "<texto>" }` qualquer pedido cuja `url` esteja ausente, não seja uma URL válida ou não use o protocolo `http` ou `https`.

#### Scenario: Protocolo não permitido
- **WHEN** o cliente envia `url` igual a `ftp://example.com` ou `file:///etc/passwd`
- **THEN** a resposta tem status 400 e o campo `error` é um texto não vazio
- **AND** nenhuma execução é criada

#### Scenario: URL ausente
- **WHEN** o cliente envia um corpo sem o campo `url`
- **THEN** a resposta tem status 400 com o campo `error`

### Requirement: Validação dos testes escolhidos
A API SHALL recusar com status 400 e campo `error` um pedido em que `scenarios` não seja uma lista com pelo menos um item, ou contenha um teste que o sistema não conhece.

#### Scenario: Nenhum teste escolhido
- **WHEN** o cliente envia `scenarios` igual a `[]` ou omite o campo
- **THEN** a resposta tem status 400 com o campo `error`

#### Scenario: Teste desconhecido
- **WHEN** o cliente envia `scenarios` igual a `["inexistente"]`
- **THEN** a resposta tem status 400 e o campo `error` cita o nome do teste desconhecido

### Requirement: Corpo inválido
A API SHALL responder 400 com campo `error` quando o corpo do pedido não for JSON válido ou não for um objeto.

#### Scenario: JSON quebrado
- **WHEN** o cliente envia `POST /api/runs` com o corpo `{url:`
- **THEN** a resposta tem status 400 com o campo `error`

### Requirement: Status da execução
Cada execução SHALL ter exatamente um status por vez: `queued` ao ser criada, `running` enquanto os testes rodam, `done` quando todos terminam com sucesso e `failed` quando ocorre um erro, caso em que o campo `error` traz a mensagem.

#### Scenario: Execução bem-sucedida
- **WHEN** todos os testes escolhidos terminam sem erro
- **THEN** o status da execução passa a `done` e `error` é `null`

#### Scenario: Página inacessível
- **WHEN** a URL informada não responde (por exemplo, porta fechada)
- **THEN** o status passa a `failed` e `error` contém uma mensagem em texto
- **AND** os resultados já obtidos antes do erro continuam na execução

### Requirement: Fila de execuções
O sistema SHALL executar no máximo uma execução por vez, na ordem de criação; as demais ficam em `queued` até chegar a vez delas.

#### Scenario: Duas execuções criadas em sequência
- **WHEN** o cliente cria uma segunda execução enquanto a primeira está em `running`
- **THEN** a segunda permanece em `queued` até a primeira chegar a `done` ou `failed`

### Requirement: Log da execução
Cada execução SHALL manter uma lista `logs` em ordem cronológica, em que cada entrada tem `at` (data e hora ISO 8601), `level` (`info`, `warn` ou `error`) e `message` (texto).

#### Scenario: Progresso visível
- **WHEN** o cliente consulta uma execução em andamento
- **THEN** `logs` contém uma entrada para o início da execução e uma para cada medição já concluída

### Requirement: Listar execuções
A API SHALL responder em `GET /api/runs` com status 200 e uma lista de resumos (`id`, `url`, `status`, `createdAt`, `scenarios`) ordenada da execução mais recente para a mais antiga.

#### Scenario: Nenhuma execução
- **WHEN** não existe nenhuma execução e o cliente chama `GET /api/runs`
- **THEN** a resposta é 200 com o corpo `[]`

#### Scenario: Ordem do histórico
- **WHEN** existem duas execuções
- **THEN** a criada por último aparece primeiro na lista

### Requirement: Consultar execução
A API SHALL responder em `GET /api/runs/:id` com status 200 e a execução completa, incluindo progresso e resultados parciais, ou com status 404 e campo `error` quando o id não existe.

#### Scenario: Execução existente
- **WHEN** o cliente chama `GET /api/runs/<id>` com um id criado antes
- **THEN** a resposta é 200 com a execução completa

#### Scenario: Id desconhecido
- **WHEN** o cliente chama `GET /api/runs/nao-existe`
- **THEN** a resposta é 404 com o campo `error`

### Requirement: Persistência das execuções
O sistema SHALL gravar cada execução em disco a cada mudança de status ou de resultado, e SHALL devolver no histórico as execuções gravadas depois de o servidor ser reiniciado.

#### Scenario: Reinício do servidor
- **WHEN** uma execução terminou em `done` e o servidor é reiniciado
- **THEN** `GET /api/runs` e `GET /api/runs/<id>` continuam devolvendo essa execução com os mesmos resultados

#### Scenario: Execução interrompida pelo reinício
- **WHEN** o servidor é reiniciado enquanto uma execução estava em `queued` ou `running`
- **THEN** depois do reinício essa execução aparece com status `failed` e uma mensagem de erro informando que o servidor foi reiniciado

### Requirement: Acesso do frontend local
A API SHALL permitir chamadas vindas da origem `http://localhost:4200` (CORS), inclusive pedidos com corpo JSON.

#### Scenario: Pré-verificação do navegador
- **WHEN** o navegador envia `OPTIONS /api/runs` com `Origin: http://localhost:4200`
- **THEN** a resposta inclui `Access-Control-Allow-Origin: http://localhost:4200`
