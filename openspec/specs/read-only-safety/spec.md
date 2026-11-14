# read-only-safety Specification

## Purpose

Garante que o Sondagem apenas observa as páginas medidas: não deixa passar requisições que alterem dados sem autorização explícita e não guarda conteúdo da página — como saldo, posições ou CPF — em resultados, logs ou arquivos.

## Requirements

### Requirement: Bloqueio de escrita por padrão em home broker
Quando a execução inclui algum cenário de home broker e `blockWrites` não é informado, o sistema SHALL bloquear, no navegador dos testes, toda requisição HTTP cujo método não seja GET, HEAD ou OPTIONS.

#### Scenario: Página tenta enviar uma ordem
- **WHEN** a página medida dispara um `POST` durante um cenário de home broker
- **THEN** a requisição é abortada antes de sair do navegador e o servidor de destino não a recebe

#### Scenario: Leituras continuam passando
- **WHEN** a página faz requisições GET e abre conexões WebSocket
- **THEN** elas funcionam normalmente

### Requirement: Configuração do bloqueio
A API SHALL aceitar `blockWrites` (booleano) e `allowWriteUrlPatterns` (lista de até 20 textos de até 200 caracteres), recusando outros formatos com status 400 e campo `error`; sem cenário de home broker, o padrão de `blockWrites` é `false`.

#### Scenario: Só carregamento
- **WHEN** a execução tem apenas `load` e não informa `blockWrites`
- **THEN** `config.blockWrites` é `false` e nenhuma requisição é bloqueada

#### Scenario: Bloqueio pedido explicitamente
- **WHEN** a execução tem apenas `load` e envia `blockWrites: true`
- **THEN** requisições de escrita são bloqueadas durante o teste

#### Scenario: Formato inválido
- **WHEN** o cliente envia `allowWriteUrlPatterns` igual a `"/graphql"` (texto em vez de lista) ou `blockWrites` igual a `"sim"`
- **THEN** a resposta é 400 com o campo `error`

### Requirement: Exceções explícitas
Com o bloqueio ativo, uma requisição de escrita SHALL passar somente se sua URL contiver algum dos textos de `allowWriteUrlPatterns`.

#### Scenario: Consulta via POST liberada
- **WHEN** `allowWriteUrlPatterns` contém `/graphql` e a página faz `POST https://api.exemplo.com/graphql`
- **THEN** a requisição passa

#### Scenario: Demais escritas seguem bloqueadas
- **WHEN** `allowWriteUrlPatterns` contém `/graphql` e a página faz `POST https://api.exemplo.com/ordens`
- **THEN** a requisição é bloqueada

### Requirement: Registro das requisições bloqueadas
A execução SHALL expor `blockedWrites` com `count` (total bloqueado) e `requests` (até 50 itens com `method` e `url` reduzida a origem e caminho, sem parâmetros de consulta nem corpo), e SHALL registrar um aviso no log na primeira ocorrência.

#### Scenario: Requisição bloqueada registrada
- **WHEN** um `POST https://api.exemplo.com/ordens?conta=123` é bloqueado
- **THEN** `blockedWrites.count` aumenta em 1 e `requests` contém `{ "method": "POST", "url": "https://api.exemplo.com/ordens" }`
- **AND** o texto `conta=123` não aparece em nenhum lugar da execução

### Requirement: Login não é afetado pelo bloqueio
O bloqueio de escrita SHALL NOT ser aplicado à janela de login sob demanda, onde o próprio usuário envia suas credenciais.

#### Scenario: Login com bloqueio ativo
- **WHEN** uma execução de home broker com `requireLogin: true` abre a janela de login
- **THEN** o envio do formulário de login pelo usuário funciona normalmente

### Requirement: Apenas métricas são gravadas
Resultados, logs e arquivos gerados pelos cenários de home broker SHALL conter apenas números, rótulos fixos, os seletores e padrões informados pelo usuário e URLs reduzidas a origem e caminho; o sistema SHALL NOT gravar texto de elementos da página, conteúdo de mensagens de WebSocket, corpos de requisições ou respostas, nem capturas de tela.

#### Scenario: Página com dados sensíveis
- **WHEN** a página medida exibe um saldo e recebe mensagens de WebSocket contendo um CPF
- **THEN** o arquivo da execução em disco não contém o texto do saldo nem o CPF

#### Scenario: Sem ações na conta
- **WHEN** qualquer cenário de home broker roda
- **THEN** o sistema não clica em botões de envio de ordem, transferência, saque, cadastro ou alteração de senha
