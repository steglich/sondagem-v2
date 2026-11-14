# broker-observation-scenarios Specification

## Purpose

Define os cenários de home broker em que o Sondagem apenas observa a página, sem clicar em nada: inicialização, abertura com sessão salva, streaming de cotações e livro de ofertas e negócios — e o formato comum de seus resultados na API e na interface.

## Requirements

### Requirement: Formato comum dos resultados de home broker
Cada cenário de home broker SHALL gravar em `results["<id do cenário>"]` um objeto com `summary` (lista de itens com `key`, `label` em português, `value` numérico ou `null` e `unit`), e opcionalmente `table` (`columns` e `rows`) e `series` (lista de séries com `key`, `label`, `unit`, `xLabel` e `points` com `x` e `y`).

#### Scenario: Resultado de streaming
- **WHEN** `broker-streaming` termina
- **THEN** `results["broker-streaming"].summary` é uma lista não vazia e `series` contém as séries de heap e de nós DOM

### Requirement: Cenário de inicialização
O cenário `broker-startup` SHALL abrir a página `broker.repeats` vezes, cada vez em contexto novo, esperar a primeira cotação no elemento de preço e registrar por medição o tempo até a primeira cotação, o tempo até a primeira mensagem de WebSocket, TTFB, First Contentful Paint e DOMContentLoaded, com as medianas no resumo.

#### Scenario: Três medições
- **WHEN** `broker-startup` roda com `broker.repeats` igual a 3 numa página com cotações
- **THEN** a tabela do resultado tem 3 linhas e o resumo traz a mediana do tempo até a primeira cotação, maior que 0

#### Scenario: Sem cotações
- **WHEN** nenhuma atualização do elemento de preço acontece dentro de `firstQuoteTimeoutSeconds`
- **THEN** a execução termina em `failed` com mensagem que cita o seletor de preço e lembra que fora do pregão não há cotações

### Requirement: Cenário de sessão salva
O cenário `broker-saved-session` SHALL exigir uma sessão salva para o host, abrir a página já autenticada `broker.repeats` vezes e medir o tempo até o elemento `broker.readySelector` (ou o elemento de preço, se não informado) ficar visível, sem digitar senha em momento algum.

#### Scenario: Sessão existente
- **WHEN** há sessão válida salva e o cenário roda
- **THEN** o resumo traz a mediana do tempo até a tela ficar utilizável, maior que 0

#### Scenario: Sem sessão salva
- **WHEN** não há sessão salva para o host
- **THEN** a execução termina em `failed` com mensagem orientando a rodar antes uma execução com "exige login"

### Requirement: Cenário de streaming
O cenário `broker-streaming` SHALL abrir a página, esperar a primeira cotação e observar por `broker.observeSeconds`, registrando no resumo atualizações do preço e por segundo, mensagens de WebSocket, latência (mediana, percentil 95, máximo), tarefas longas, quadros perdidos, inclinação do heap em MB por minuto e variação de nós DOM, e nas séries o heap após coleta de lixo e os nós DOM a cada `sampleIntervalSeconds`.

#### Scenario: Observação de 10 segundos
- **WHEN** `broker-streaming` roda com `observeSeconds` 10 e `sampleIntervalSeconds` 2 numa página com feed ativo
- **THEN** o resumo mostra mais de 0 atualizações e mais de 0 mensagens, e a série de heap tem 5 pontos

#### Scenario: Progresso durante a observação
- **WHEN** o cliente consulta a execução no meio da observação
- **THEN** as séries já contêm os pontos coletados até então

#### Scenario: Feed parado durante a observação
- **WHEN** a primeira cotação chegou mas nenhuma outra atualização ocorre na janela
- **THEN** o cenário termina normalmente com 0 atualizações e um aviso no log

### Requirement: Cenário de livro de ofertas e negócios
O cenário `broker-book` SHALL exigir `broker.bookSelector`, aceitar `broker.tradesSelector` e `broker.rowSelector`, observar por `broker.observeSeconds` e registrar atualizações de cada área e por segundo, tarefas longas, quadros perdidos, número de linhas no início e no fim e variação de nós DOM, com séries de linhas e de nós DOM.

#### Scenario: Lista de negócios sem limite
- **WHEN** a lista de negócios da página só cresce durante a observação
- **THEN** o número de linhas no fim é maior que no início e a série de linhas é crescente

#### Scenario: Livro não encontrado
- **WHEN** o elemento de `bookSelector` não aparece dentro de `firstQuoteTimeoutSeconds`
- **THEN** a execução termina em `failed` com mensagem que cita o seletor

### Requirement: Cancelamento e sessão nos cenários de observação
Os cenários de home broker SHALL respeitar o cancelamento durante as esperas e a observação, marcando o resultado como parcial, e SHALL aplicar a detecção de sessão expirada após cada navegação.

#### Scenario: Cancelar durante a observação
- **WHEN** a execução é cancelada no meio da janela de `broker-streaming`
- **THEN** o status passa a `cancelled` em poucos segundos e o resultado tem `partial` igual a `true` com os pontos já coletados

### Requirement: Formulário de home broker
A interface SHALL oferecer uma seção "Home broker" com os quatro cenários, os campos de configuração correspondentes (visíveis quando algum cenário de home broker está marcado), a opção "Bloquear requisições de escrita" marcada por padrão e o campo de exceções.

#### Scenario: Campos condicionais
- **WHEN** a pessoa marca "Streaming de cotações"
- **THEN** aparecem os campos de seletor do preço, filtro de WebSocket e duração da observação

### Requirement: Painel de resultados de home broker
Para cada resultado de home broker, o painel SHALL mostrar o nome do cenário em português, a tabela de resumo com rótulo, valor e unidade, a tabela de medições quando houver e um gráfico de linha para cada série, além da quantidade e da lista de requisições de escrita bloqueadas quando houver.

#### Scenario: Resultado de streaming na tela
- **WHEN** uma execução com `broker-streaming` termina
- **THEN** o painel mostra o resumo do streaming e os gráficos de heap e de nós DOM

#### Scenario: Bloqueios exibidos
- **WHEN** a execução tem `blockedWrites.count` maior que 0
- **THEN** o painel mostra a quantidade e a lista de método e URL das requisições bloqueadas
