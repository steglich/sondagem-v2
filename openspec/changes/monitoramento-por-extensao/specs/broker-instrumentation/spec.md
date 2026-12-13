# Spec Delta

## ADDED Requirements

### Requirement: Medição por intervalo
A instrumentação SHALL informar, para cada intervalo entre duas leituras, os valores ocorridos só nesse intervalo: mensagens, aberturas e fechamentos de WebSocket, atualizações de preço, latências, tarefas longas e quadros, inclusive o maior intervalo entre quadros.

#### Scenario: Travamento isolado
- **WHEN** um travamento de 400 ms ocorre no segundo 10 e a página fica fluida depois
- **THEN** só a leitura que cobre o segundo 10 mostra o intervalo de 400 ms

### Requirement: Sessões longas
A instrumentação SHALL continuar contando corretamente em sessões de horas, com uso de memória limitado na página.

#### Scenario: Muitas mensagens
- **WHEN** a página recebe mais de 20.000 mensagens de WebSocket sem recarregar
- **THEN** a leitura seguinte ainda conta as mensagens do seu intervalo

### Requirement: Aba oculta
O tempo em que a aba fica oculta SHALL NOT ser contado como quadro perdido.

#### Scenario: Troca de aba
- **WHEN** o usuário passa 30 segundos em outra aba e volta
- **THEN** nenhum quadro perdido é registrado por causa dessa ausência

## MODIFIED Requirements

### Requirement: Instrumentação antes da aplicação
Em todo documento carregado durante a coleta, a instrumentação SHALL ser instalada antes de qualquer script da página rodar, de modo que conexões WebSocket abertas durante o carregamento e a primeira atualização do preço sejam registradas. No documento que já estava aberto quando a coleta começou, ela SHALL ser instalada no início da coleta e medir a partir dali.

#### Scenario: WebSocket aberto no carregamento
- **WHEN** a página é carregada durante a coleta e a aplicação abre o WebSocket de cotações logo ao carregar
- **THEN** a primeira mensagem recebida por ele já é contada

#### Scenario: Página já aberta no início
- **WHEN** a coleta começa numa página carregada há 10 minutos
- **THEN** tarefas longas, quadros e atualizações de preço são medidos a partir do início
- **AND** os WebSockets já abertos não são medidos até a página ser recarregada

## REMOVED Requirements

### Requirement: Configuração de home broker
**Reason**: A configuração chegava pela API HTTP, que sai do projeto.
**Migration**: Configurar seletores, filtro de WebSocket e intervalos na página de opções da extensão (`extension-monitoring`).

### Requirement: Detalhamento opcional das tarefas longas
**Reason**: O trace dependia do navegador controlado pelo Playwright e não faz parte do monitoramento por extensão.
**Migration**: Usar o painel Performance do DevTools para detalhar tarefas longas.
