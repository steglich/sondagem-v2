# broker-instrumentation Specification

## Purpose

Define as medições que o Sondagem faz por dentro da página de um home broker — chegada de mensagens de cotação, atualização do preço na tela, tarefas longas e quadros perdidos — e a configuração de que elas dependem.

## Requirements

### Requirement: Configuração de home broker
A API SHALL aceitar o objeto `broker` em `POST /api/runs` com seletores CSS, `wsUrlFilter`, `observeSeconds` (10 a 300, padrão 120), `sampleIntervalSeconds` (2 a 60, padrão 10), `firstQuoteTimeoutSeconds` (5 a 120, padrão 30) e `repeats` (1 a 10, padrão 3), recusando com status 400 e campo `error` valores inválidos ou a falta de um campo exigido por um cenário escolhido.

#### Scenario: Seletor de preço ausente
- **WHEN** o cliente escolhe `broker-streaming` sem `broker.priceSelector`
- **THEN** a resposta é 400 e o campo `error` cita o seletor do elemento de preço

#### Scenario: Janela de observação fora da faixa
- **WHEN** o cliente envia `broker.observeSeconds` igual a 5 ou 301
- **THEN** a resposta é 400 com o campo `error`

#### Scenario: Padrões aplicados
- **WHEN** o cliente escolhe `broker-streaming` informando só `broker.priceSelector`
- **THEN** a execução é criada com `config.broker.observeSeconds` 120 e `config.broker.sampleIntervalSeconds` 10

### Requirement: Instrumentação antes da aplicação
A instrumentação SHALL ser instalada antes de qualquer script da página rodar, de modo que conexões WebSocket abertas durante o carregamento e a primeira atualização do preço sejam registradas.

#### Scenario: WebSocket aberto no carregamento
- **WHEN** a aplicação abre o WebSocket de cotações logo ao carregar
- **THEN** a primeira mensagem recebida por ele já é contada

### Requirement: Horário das mensagens de WebSocket
A instrumentação SHALL registrar o horário de chegada de cada mensagem dos WebSockets cuja URL contém `wsUrlFilter` (ou de todos, quando o filtro não é informado), sem ler nem guardar o conteúdo das mensagens e sem alterar o comportamento do WebSocket para a aplicação.

#### Scenario: Filtro de URL
- **WHEN** `wsUrlFilter` é `/cotacoes` e a página abre um WebSocket em `/cotacoes` e outro em `/chat`
- **THEN** só as mensagens do primeiro são contadas

#### Scenario: Aplicação continua funcionando
- **WHEN** a instrumentação está ativa
- **THEN** a aplicação recebe as mesmas mensagens e a tela se atualiza como sem a instrumentação

### Requirement: Atualizações do elemento de preço
A instrumentação SHALL registrar o horário de cada mudança no DOM do elemento indicado por `priceSelector` (texto ou filhos) em que o elemento fica com texto não vazio, inclusive quando o elemento é criado depois do carregamento.

#### Scenario: Primeira cotação
- **WHEN** o elemento de preço recebe seu primeiro valor 1,8 s depois do início da navegação
- **THEN** o tempo até a primeira cotação registrado é de aproximadamente 1800 ms

#### Scenario: Elemento criado mais tarde
- **WHEN** o elemento de preço só é inserido no DOM depois que a aplicação termina de carregar
- **THEN** sua inserção com texto conta como a primeira atualização

### Requirement: Latência de atualização
A latência de atualização SHALL ser a diferença entre o horário de uma atualização do elemento de preço e o da mensagem de WebSocket mais recente anterior a ela, usando cada mensagem no máximo uma vez e descartando diferenças acima de 2 segundos; o resultado traz a quantidade de medidas, a mediana, o percentil 95 e o máximo.

#### Scenario: Atualização logo após a mensagem
- **WHEN** uma mensagem chega e o elemento de preço muda 15 ms depois
- **THEN** uma latência de aproximadamente 15 ms é registrada

#### Scenario: Sem WebSocket
- **WHEN** a aplicação recebe cotações por outro canal (SSE ou consultas periódicas)
- **THEN** as atualizações do preço são contadas, a quantidade de latências é 0 e mediana, percentil 95 e máximo são `null`

### Requirement: Tarefas longas
A instrumentação SHALL registrar as tarefas da página com duração acima de 50 ms e informar, para a janela observada, a quantidade, a soma das durações e a maior duração.

#### Scenario: Página que trava
- **WHEN** a página executa um bloco de 80 ms de JavaScript a cada 2 segundos durante 10 segundos de observação
- **THEN** pelo menos 3 tarefas longas são registradas e a maior duração é de pelo menos 50 ms

### Requirement: Quadros perdidos
Durante uma janela de observação, a instrumentação SHALL medir o intervalo entre quadros de animação consecutivos e informar o total de quadros, quantos intervalos passaram de 33 ms, o percentual correspondente e o maior intervalo.

#### Scenario: Animação fluida
- **WHEN** a página não tem travamentos durante a observação
- **THEN** o percentual de quadros perdidos fica próximo de 0

### Requirement: Medição de memória sem distorcer as demais
As coletas de lixo forçadas para medir o heap SHALL NOT ser contadas como tarefas longas nem como quadros perdidos da página.

#### Scenario: Amostra de heap durante o streaming
- **WHEN** o sistema força a coleta de lixo para ler o heap no meio da observação
- **THEN** a pausa causada pela coleta não aumenta a contagem de tarefas longas nem a de quadros perdidos

### Requirement: Detalhamento opcional das tarefas longas
Quando `broker.captureTrace` é `true`, o sistema SHALL capturar um trace do navegador por no máximo 30 segundos no início da observação e incluir no resultado o tempo de tarefas longas agrupado por tipo (script, layout, pintura, coleta de lixo, outros); o trace SHALL NOT ser gravado em disco.

#### Scenario: Trace ligado
- **WHEN** `broker-streaming` roda com `broker.captureTrace: true`
- **THEN** o resultado inclui a tabela de tarefas longas por tipo
- **AND** nenhum arquivo de trace existe na pasta de dados

#### Scenario: Trace desligado
- **WHEN** `broker.captureTrace` não é informado
- **THEN** nenhum trace é capturado e o resultado não tem a tabela por tipo
