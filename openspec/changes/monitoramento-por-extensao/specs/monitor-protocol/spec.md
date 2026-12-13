# Spec Delta

## Purpose

Define o contrato de mensagens entre a extensão e o aplicativo: abertura de sessão, envio e confirmação de lotes, limites, reconexão e encerramento.

## ADDED Requirements

### Requirement: Canal e versão
A extensão e o aplicativo SHALL trocar objetos JSON, um por mensagem, pelo WebSocket `/monitor`, cada um com o campo `type`; `hello` e `welcome` trazem a versão do protocolo em `v`, hoje `1`.

#### Scenario: Versão diferente
- **WHEN** a extensão envia `hello` com `v` igual a 2
- **THEN** recebe `error` com `code: "protocol_mismatch"` e a conexão é fechada

### Requirement: Abertura da sessão
Depois do `welcome`, o aplicativo SHALL criar uma sessão ao receber `session.start` com `host`, `urlPath`, `label` e `config`, respondendo `session.started` com `sessionId` e `startedAt`; cada conexão tem no máximo uma sessão.

#### Scenario: Sessão criada
- **WHEN** a extensão envia um `session.start` válido
- **THEN** recebe `session.started` e a sessão aparece como aberta no aplicativo

#### Scenario: Dados inválidos
- **WHEN** `host` não é um nome de host, `urlPath` contém `?` ou `#` ou passa de 200 caracteres, ou `label` passa de 80 caracteres ou contém `<` ou `>`
- **THEN** recebe `error` com `code: "invalid_message"` e nenhuma sessão é criada

### Requirement: Esquema estrito
O aplicativo SHALL recusar com `invalid_message` a mensagem inteira que tenha tipo desconhecido, campo não previsto, campo de tipo errado ou número não finito, sem gravar nada dela e sem repetir o conteúdo recusado em resposta, log ou arquivo.

#### Scenario: Campo extra
- **WHEN** um lote traz uma amostra com o campo `saldo`
- **THEN** o lote inteiro é recusado e o valor de `saldo` não aparece em nenhum arquivo do aplicativo

#### Scenario: Métrica ausente
- **WHEN** uma amostra traz `null` numa métrica que o navegador não informou
- **THEN** o lote é aceito

### Requirement: Tipos de evento
Um lote SHALL conter de 1 a 60 eventos dos tipos `sample`, `navigation`, `gc`, `action`, `status` e `dropped`; os únicos textos aceitos são o rótulo de `action`, o host e o caminho de `navigation` e o valor fixo `session_expired` de `status`.

#### Scenario: Lote misto
- **WHEN** um lote traz uma amostra, uma navegação e uma ação válidas
- **THEN** os três eventos são gravados na ordem recebida

#### Scenario: Status com outro valor
- **WHEN** um evento `status` traz um valor diferente de `session_expired`
- **THEN** o lote é recusado com `invalid_message`

### Requirement: Confirmação de lotes
Cada `batch` SHALL ter um `seq` crescente e receber um `ack` com o mesmo `seq` somente depois de gravado; um `seq` já aceito é confirmado com `duplicate: true` sem ser gravado de novo. Sem `ack` em 10 segundos, a extensão reenvia o mesmo lote.

#### Scenario: Reenvio
- **WHEN** o lote 12 é enviado duas vezes
- **THEN** seus eventos são gravados uma vez e a segunda resposta traz `duplicate: true`

### Requirement: Limites
O aplicativo SHALL recusar com `limit_exceeded` mensagens acima de 256 KB e lotes que levem a sessão a mais de 200.000 eventos; no segundo caso, a extensão encerra a coleta e avisa o usuário.

#### Scenario: Mensagem grande
- **WHEN** chega uma mensagem de 300 KB
- **THEN** ela não é gravada e a extensão recebe `limit_exceeded` ou o fechamento da conexão por tamanho

#### Scenario: Sessão cheia
- **WHEN** um lote faria a sessão passar de 200.000 eventos
- **THEN** ele é recusado, e a sessão pode ser encerrada normalmente com relatório

### Requirement: Retomada da sessão
Depois de uma queda, o aplicativo SHALL permitir continuar uma sessão aberta quando o `hello` traz o `sessionId` e o `resumeToken` recebido no `welcome` original; a nova conexão substitui a anterior.

#### Scenario: Retomada válida
- **WHEN** a extensão reconecta com o token certo em até 10 minutos
- **THEN** os lotes seguintes entram na mesma sessão

#### Scenario: Token errado ou sessão inexistente
- **WHEN** o token não confere ou o `sessionId` não existe
- **THEN** recebe `error` com `code: "session_not_found"`

#### Scenario: Sessão já encerrada
- **WHEN** a sessão já foi encerrada
- **THEN** recebe `error` com `code: "session_closed"`

### Requirement: Encerramento pela extensão
Ao receber `session.stop` com um motivo previsto (`user`, `tab_closed`, `detached`, `left_domain`, `connection_lost`, `error`), o aplicativo SHALL encerrar a sessão, gerar o relatório e responder `report.ready`.

#### Scenario: Fim normal
- **WHEN** a extensão envia `session.stop` com motivo `user`
- **THEN** recebe `report.ready` com `status: "done"` e o relatório já pode ser consultado

### Requirement: Encerramento pelo aplicativo
O aplicativo SHALL encerrar com relatório uma sessão sem conexão há 10 minutos, com motivo `timeout`, e uma sessão encerrada pelo usuário na interface, com motivo `app`, avisando a extensão conectada com `error` e `code: "session_closed"`.

#### Scenario: Extensão sumiu
- **WHEN** a conexão cai e ninguém a retoma em 10 minutos
- **THEN** a sessão é encerrada com motivo `timeout` e o relatório usa o que foi recebido

#### Scenario: Encerrar pela interface
- **WHEN** o usuário encerra uma sessão aberta na interface
- **THEN** a extensão para a coleta e o popup informa que a sessão foi encerrada no aplicativo
