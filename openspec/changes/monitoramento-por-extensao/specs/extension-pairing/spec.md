# Spec Delta

## Purpose

Garante que só a extensão do Sondagem, autorizada pelo usuário com um código digitado uma vez, consiga falar com o aplicativo local.

## ADDED Requirements

### Requirement: Código de pareamento
O aplicativo SHALL gerar, no primeiro uso, um código aleatório de 8 caracteres no formato `XXXX-XXXX`, sem caracteres ambíguos (0, O, 1, I, L), e SHALL manter o mesmo código entre reinícios até que o usuário o regenere.

#### Scenario: Primeiro uso
- **WHEN** o aplicativo abre pela primeira vez
- **THEN** existe um código no formato `XXXX-XXXX` disponível na tela de pareamento

#### Scenario: Reinício
- **WHEN** o aplicativo é fechado e aberto de novo
- **THEN** o código é o mesmo

### Requirement: Conexão autorizada pelo código
O aplicativo SHALL aceitar mensagens de monitoramento somente depois de um `hello` com o código atual, e SHALL responder a um código errado com o erro `pairing_invalid` e fechar a conexão.

#### Scenario: Código correto
- **WHEN** a extensão envia `hello` com o código atual
- **THEN** recebe `welcome` com a versão do aplicativo e um `resumeToken`

#### Scenario: Código errado
- **WHEN** a extensão envia `hello` com outro código
- **THEN** recebe `error` com `code: "pairing_invalid"` após pelo menos 1 segundo e a conexão é fechada

#### Scenario: Mensagem antes do pareamento
- **WHEN** a primeira mensagem da conexão não é `hello`, ou nenhum `hello` chega em 10 segundos
- **THEN** a conexão é fechada e nenhuma sessão é criada

### Requirement: Regenerar o código
O usuário SHALL poder regenerar o código pela interface; a regeneração invalida o código anterior, encerra as sessões abertas com motivo `pairing_regenerated` e fecha as conexões existentes.

#### Scenario: Regenerar com sessão aberta
- **WHEN** há uma sessão aberta e o usuário regenera o código
- **THEN** a sessão é encerrada com relatório do que foi recebido
- **AND** a extensão só volta a conectar com o código novo

### Requirement: Origem da conexão
O aplicativo SHALL aceitar a conexão WebSocket somente quando o cabeçalho `Origin` for exatamente o da extensão do Sondagem, respondendo 403 a qualquer outra origem ou à falta do cabeçalho.

#### Scenario: Página web tenta conectar
- **WHEN** um site aberto no navegador tenta abrir o WebSocket do aplicativo
- **THEN** recebe 403 e nenhuma conexão é estabelecida

#### Scenario: Outra extensão
- **WHEN** a origem é `chrome-extension://` com outro ID
- **THEN** recebe 403

### Requirement: Escuta somente local
O aplicativo SHALL escutar apenas em `127.0.0.1`, na porta 47823 por padrão, e SHALL mostrar um erro claro na interface quando a porta estiver ocupada.

#### Scenario: Acesso por outra máquina
- **WHEN** outra máquina da rede tenta conectar na porta do aplicativo
- **THEN** a conexão não é estabelecida

#### Scenario: Porta ocupada
- **WHEN** outro programa já usa a porta
- **THEN** o aplicativo abre, informa a porta em conflito e diz como trocá-la
