# Spec Delta

## Purpose

Define como as sessões de monitoramento são guardadas na máquina do usuário, o que acontece depois de uma queda e por quanto tempo os dados permanecem.

## ADDED Requirements

### Requirement: Gravação contínua
O aplicativo SHALL gravar os eventos de cada lote em disco antes de confirmá-lo, na pasta de dados do próprio aplicativo, com eventos, metadados e relatório em arquivos separados por sessão.

#### Scenario: Queda após confirmação
- **WHEN** o aplicativo é encerrado à força logo depois de confirmar um lote
- **THEN** os eventos desse lote estão presentes quando ele volta a abrir

### Requirement: Leitura tolerante a queda
O aplicativo SHALL ler uma sessão cuja última linha foi gravada pela metade, descartando só essa linha, e SHALL NOT deixar metadados ou relatório parcialmente gravados.

#### Scenario: Última linha cortada
- **WHEN** o arquivo de eventos tem 100 linhas válidas e uma última linha incompleta
- **THEN** a sessão abre com 100 eventos

### Requirement: Sessões interrompidas
Ao abrir, o aplicativo SHALL encerrar com relatório, e motivo `interrupted`, as sessões que ficaram abertas na execução anterior.

#### Scenario: Aplicativo caiu no meio da coleta
- **WHEN** o aplicativo volta a abrir depois de uma queda
- **THEN** a sessão aparece como encerrada, com relatório dos eventos recebidos

### Requirement: Retenção
Ao abrir, o aplicativo SHALL apagar as sessões encerradas há mais de 30 dias e informar esse prazo na tela de sessões.

#### Scenario: Sessão antiga
- **WHEN** existe uma sessão encerrada há 31 dias e o aplicativo é aberto
- **THEN** ela e seus arquivos são removidos

#### Scenario: Sessão recente
- **WHEN** uma sessão foi encerrada há 29 dias
- **THEN** ela permanece

### Requirement: Exclusão pelo usuário
O usuário SHALL poder excluir uma sessão encerrada, o que remove todos os seus arquivos; uma sessão aberta não pode ser excluída.

#### Scenario: Excluir sessão encerrada
- **WHEN** o usuário confirma a exclusão
- **THEN** a sessão some da lista e nenhum arquivo dela permanece

#### Scenario: Identificador malformado
- **WHEN** uma consulta ou exclusão recebe um identificador que não é de sessão, como `../x`
- **THEN** ela é recusada e nenhum arquivo é lido ou apagado
