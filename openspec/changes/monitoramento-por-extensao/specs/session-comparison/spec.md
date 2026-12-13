# Spec Delta

## Purpose

Define a comparação entre duas sessões de monitoramento encerradas, com a variação de cada métrica e avisos quando elas não são equivalentes.

## ADDED Requirements

### Requirement: Variação por métrica
A comparação SHALL trazer, para cada métrica numérica do resumo, o valor de A, o valor de B e a variação percentual de B em relação a A com uma casa decimal, nula quando algum valor falta ou A é zero; A é sempre a sessão mais antiga.

#### Scenario: Memória aumentou
- **WHEN** a mediana de memória é 80 em A e 100 em B
- **THEN** a variação é 25

#### Scenario: Valor ausente
- **WHEN** A não tem latência medida
- **THEN** a variação de latência é nula e a comparação é concluída

### Requirement: Problemas comparados
A comparação SHALL indicar quais problemas aparecem só em A, só em B e nas duas.

#### Scenario: Problema resolvido
- **WHEN** `heap-growth` aparece em A e não em B
- **THEN** ele é listado como presente só em A

### Requirement: Avisos de diferença
A comparação SHALL incluir um aviso para cada diferença de host, seletor de preço, filtro de WebSocket, intervalo de amostra ou limites das regras, sem impedir a comparação.

#### Scenario: Seletores diferentes
- **WHEN** as sessões usaram seletores de preço diferentes
- **THEN** a comparação é exibida com um aviso que cita os dois seletores

#### Scenario: Configuração igual
- **WHEN** as configurações são iguais
- **THEN** a lista de avisos é vazia

### Requirement: Sessões comparáveis
A comparação SHALL ser recusada, com mensagem em português, quando as duas sessões são a mesma, quando alguma não existe ou quando alguma ainda está aberta.

#### Scenario: Sessão aberta
- **WHEN** uma das sessões está em andamento
- **THEN** a comparação é recusada com a explicação
