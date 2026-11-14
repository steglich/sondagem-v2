# session-expiry-detection Specification

## Purpose

Define como o Sondagem percebe, durante os testes, que a sessão salva expirou e a página caiu na tela de login, e como ele pede um novo login e repete a medição em vez de registrar números da tela de login.

## Requirements

### Requirement: Padrão de URL de login
A API SHALL aceitar o campo opcional `loginUrlPattern` (texto de até 200 caracteres) em `POST /api/runs`, guardando-o na configuração da execução; valores que não sejam texto são recusados com status 400 e campo `error`.

#### Scenario: Padrão informado
- **WHEN** o cliente envia `loginUrlPattern: "/login"`
- **THEN** a execução é criada com `config.loginUrlPattern` igual a `/login`

#### Scenario: Padrão ausente
- **WHEN** o cliente não envia `loginUrlPattern`
- **THEN** a execução é criada com `config.loginUrlPattern` igual a `null`

#### Scenario: Padrão inválido
- **WHEN** o cliente envia `loginUrlPattern` igual a `123` (número)
- **THEN** a resposta é 400 com o campo `error`

### Requirement: Verificação após navegar e após agir
Em execuções que usam sessão (com `requireLogin` verdadeiro ou com sessão salva para o host), o sistema SHALL considerar a sessão expirada quando, após uma navegação ou após uma ação do vazamento, a URL final contém `loginUrlPattern` (sem diferenciar maiúsculas) ou existe um campo de senha visível na página.

#### Scenario: Redirecionamento para a tela de login
- **WHEN** a página medida redireciona para uma URL que contém o padrão `/login`
- **THEN** a sessão é considerada expirada

#### Scenario: Campo de senha sem padrão configurado
- **WHEN** nenhum padrão foi informado e a página exibida tem um `input[type=password]` visível
- **THEN** a sessão é considerada expirada

#### Scenario: Página pública sem sessão
- **WHEN** a execução não usa sessão (sem `requireLogin` e sem sessão salva) e a página tem um campo de senha visível
- **THEN** nenhuma verificação é feita e a página é medida normalmente

### Requirement: Reautenticação e repetição
Ao detectar sessão expirada, o sistema SHALL descartar a medição em curso, mudar o status para `waiting_login`, abrir a janela de login e, após a confirmação, salvar a nova sessão e repetir a medição descartada; no teste de vazamento, o teste recomeça da primeira ação.

#### Scenario: Sessão expira no meio do carregamento
- **WHEN** a 2ª de 3 medições de carregamento cai na tela de login e o usuário refaz o login e confirma
- **THEN** a execução volta a `running` e termina em `done` com exatamente 3 amostras, nenhuma delas da tela de login

#### Scenario: Aviso no log
- **WHEN** a sessão expirada é detectada
- **THEN** o log recebe uma entrada de nível `warn` informando que a sessão expirou e que é preciso fazer login de novo

### Requirement: Falha da reautenticação
Se a janela de reautenticação for fechada antes da confirmação ou o tempo de login esgotar, a execução SHALL terminar em `failed` com uma mensagem que começa com "Sessão expirada".

#### Scenario: Usuário não refaz o login
- **WHEN** a sessão expira e o tempo de espera do login esgota
- **THEN** a execução termina em `failed` e `error` começa com `Sessão expirada`

### Requirement: Limite de reautenticações
O sistema SHALL permitir no máximo 2 reautenticações por execução; se a página continuar pedindo login depois disso, a execução termina em `failed` com uma mensagem que começa com "Sessão expirada".

#### Scenario: Login nunca é aceito
- **WHEN** a página continua na tela de login depois de 2 reautenticações confirmadas
- **THEN** a execução termina em `failed` com `error` começando com `Sessão expirada`

### Requirement: Campo no formulário
O formulário SHALL ter o campo opcional "Padrão de URL de login", enviado como `loginUrlPattern` quando preenchido.

#### Scenario: Campo preenchido
- **WHEN** a pessoa preenche "Padrão de URL de login" com `/signin` e executa
- **THEN** o pedido enviado à API contém `loginUrlPattern` igual a `/signin`
