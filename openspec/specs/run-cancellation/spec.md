# run-cancellation Specification

## Purpose

Define como uma execução ativa do Sondagem pode ser interrompida pela API ou pela interface, o que acontece com navegadores, sessão e resultados, e como o cancelamento aparece para o usuário.

## Requirements

### Requirement: Rota de cancelamento
A API SHALL oferecer `POST /api/runs/:id/cancel`, que responde 202 com a execução quando ela está em `queued`, `running` ou `waiting_login`, 409 com campo `error` quando ela já terminou e 404 com campo `error` quando o id não existe.

#### Scenario: Execução ativa
- **WHEN** o cliente chama `cancel` para uma execução em `running`
- **THEN** a resposta é 202

#### Scenario: Execução já terminada
- **WHEN** o cliente chama `cancel` para uma execução em `done`, `failed` ou `cancelled`
- **THEN** a resposta é 409 com o campo `error`

#### Scenario: Id desconhecido
- **WHEN** o cliente chama `POST /api/runs/nao-existe/cancel`
- **THEN** a resposta é 404 com o campo `error`

### Requirement: Status cancelado
Uma execução cancelada SHALL terminar com o status final `cancelled`, com `error` igual a `null` e uma entrada de log informando o cancelamento; depois disso seu status não muda mais.

#### Scenario: Cancelar durante os testes
- **WHEN** uma execução em `running` é cancelada
- **THEN** em poucos segundos seu status passa a `cancelled`
- **AND** o navegador dos testes é fechado

#### Scenario: Cancelar na fila
- **WHEN** uma execução em `queued` é cancelada
- **THEN** seu status passa a `cancelled` imediatamente e ela nunca chega a `running`
- **AND** a próxima execução da fila roda normalmente

### Requirement: Interrupção rápida
O cancelamento SHALL interromper a execução entre medições de carregamento, entre ações do vazamento, durante a espera de 800 ms após uma ação e durante uma navegação em andamento, sem esperar o teste terminar.

#### Scenario: Cancelar no meio do carregamento
- **WHEN** uma execução com 10 repetições é cancelada depois da 2ª medição
- **THEN** a execução termina como `cancelled` com menos de 10 amostras

### Requirement: Resultado parcial
As medições concluídas antes do cancelamento SHALL permanecer salvas, e o resultado do teste interrompido SHALL ser marcado com `partial` igual a `true`.

#### Scenario: Carregamento parcial
- **WHEN** uma execução é cancelada depois de 2 de 10 medições de carregamento
- **THEN** `results.load.samples` tem 2 entradas, `results.load.median` reflete essas 2 e `results.load.partial` é `true`

#### Scenario: Teste concluído antes do cancelamento
- **WHEN** o carregamento terminou e o cancelamento ocorre durante o vazamento
- **THEN** `results.load` não tem `partial` e `results.leak.partial` é `true` com `verdict` igual a `null`

### Requirement: Cancelar durante o login
Se o cancelamento ocorrer enquanto a execução está em `waiting_login`, o sistema SHALL fechar a janela de login, não salvar sessão nova e manter intacta a sessão anterior do host.

#### Scenario: Sessão anterior preservada
- **WHEN** existe sessão salva para o host e uma execução em `waiting_login` é cancelada
- **THEN** a janela de login fecha, o status passa a `cancelled` e o arquivo de sessão continua com o mesmo conteúdo

### Requirement: Botão de cancelar na interface
O painel SHALL mostrar o botão "Cancelar" enquanto a execução está em `queued`, `running` ou `waiting_login`, e SHALL mostrar o selo "Cancelada" e o aviso "Resultado parcial" nos testes interrompidos.

#### Scenario: Cancelar pela tela
- **WHEN** a pessoa clica em "Cancelar" numa execução em andamento
- **THEN** o selo muda para "Cancelada", o botão some e o acompanhamento periódico para

#### Scenario: Execução terminada
- **WHEN** a execução está em `done`, `failed` ou `cancelled`
- **THEN** o botão "Cancelar" não aparece
