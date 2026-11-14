# login-gate Specification

## Purpose

Define como o Sondagem mede páginas que exigem login: o usuário entra manualmente numa janela visível, confirma pela API, e a sessão fica salva por host para as próximas execuções. O sistema nunca digita senhas.

## Requirements

### Requirement: Janela de login sob demanda
Quando a execução tem `requireLogin` igual a `true`, o sistema SHALL abrir, antes de qualquer teste, uma janela de navegador visível na URL informada, separada do navegador usado nos testes, e mudar o status para `waiting_login`.

#### Scenario: Execução com login
- **WHEN** o cliente cria uma execução com `requireLogin: true`
- **THEN** uma janela visível do navegador abre na URL informada
- **AND** a consulta da execução mostra status `waiting_login` e uma entrada de log pedindo que o usuário faça login

#### Scenario: Execução sem login
- **WHEN** o cliente cria uma execução com `requireLogin: false`
- **THEN** nenhuma janela de login abre e o status nunca passa por `waiting_login`

### Requirement: Confirmação do login
A API SHALL oferecer `POST /api/runs/:id/continue`, que responde 204 e faz a execução prosseguir quando ela está em `waiting_login`, responde 409 com campo `error` quando ela não está aguardando login e 404 com campo `error` quando o id não existe.

#### Scenario: Confirmação aceita
- **WHEN** a execução está em `waiting_login` e o cliente chama `POST /api/runs/<id>/continue`
- **THEN** a resposta é 204
- **AND** a janela de login fecha, o status volta a `running` e os testes começam

#### Scenario: Execução que não aguarda login
- **WHEN** o cliente chama `continue` para uma execução em `running`, `done` ou `failed`
- **THEN** a resposta é 409 com o campo `error`

#### Scenario: Id desconhecido
- **WHEN** o cliente chama `POST /api/runs/nao-existe/continue`
- **THEN** a resposta é 404 com o campo `error`

### Requirement: Sessão salva por host
Ao receber a confirmação, o sistema SHALL salvar a sessão do navegador (cookies e armazenamento local) num arquivo por host, substituindo a sessão anterior desse host.

#### Scenario: Arquivo de sessão criado
- **WHEN** o login de uma execução para `https://app.exemplo.com/painel` é confirmado
- **THEN** existe o arquivo `backend/data/sessions/app.exemplo.com.json`

#### Scenario: Sessão anterior preservada em caso de falha
- **WHEN** já existe uma sessão salva para o host e uma nova tentativa de login falha (janela fechada ou tempo esgotado)
- **THEN** o arquivo de sessão anterior permanece inalterado

### Requirement: Reaproveitamento da sessão
Os testes SHALL usar automaticamente a sessão salva do host da URL, quando ela existe, mesmo que `requireLogin` seja `false`.

#### Scenario: Página protegida sem marcar login
- **WHEN** existe sessão válida salva para o host e o cliente cria uma execução com `requireLogin: false` para uma página protegida desse host
- **THEN** os testes medem a página protegida, e não a tela de login

#### Scenario: Host sem sessão
- **WHEN** não existe sessão salva para o host
- **THEN** os testes rodam com um navegador sem cookies

### Requirement: Limite de tempo do login
A espera pela confirmação SHALL ter limite de 10 minutos; esgotado o limite, a execução termina em `failed` com mensagem informando que o tempo de login esgotou.

#### Scenario: Usuário não confirma
- **WHEN** a execução fica em `waiting_login` por mais de 10 minutos sem confirmação
- **THEN** a janela de login fecha e a execução termina em `failed` com a mensagem de tempo esgotado

### Requirement: Janela fechada antes da confirmação
Se a janela de login for fechada antes da confirmação, a execução SHALL terminar em `failed` com mensagem informando que a janela foi fechada antes da confirmação.

#### Scenario: Usuário fecha a janela
- **WHEN** a execução está em `waiting_login` e o usuário fecha a janela de login
- **THEN** a execução termina em `failed` e `error` informa que a janela foi fechada antes da confirmação
- **AND** uma chamada posterior a `continue` responde 409

### Requirement: Senhas nunca são tratadas pelo sistema
O sistema SHALL NOT receber, digitar, registrar em log ou gravar em resultados qualquer credencial; o login é feito apenas pelo usuário na janela visível.

#### Scenario: Pedido de execução
- **WHEN** o cliente cria uma execução com `requireLogin: true`
- **THEN** o pedido não tem campo de usuário ou senha, e nem o log nem os resultados da execução contêm credenciais
