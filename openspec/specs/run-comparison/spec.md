# run-comparison Specification

## Purpose

Define a comparação entre duas execuções concluídas da mesma URL — por exemplo, antes e depois de uma mudança — com as diferenças calculadas e avisos quando as configurações não são equivalentes.

## Requirements

### Requirement: Rota de comparação
A API SHALL oferecer `GET /api/runs/compare?a=<id>&b=<id>`, respondendo 200 com um objeto contendo `a` e `b` (as duas execuções completas), `diff` e `warnings`.

#### Scenario: Comparação válida
- **WHEN** o cliente compara duas execuções `done` da mesma URL
- **THEN** a resposta é 200 e contém `a`, `b`, `diff` e `warnings`

### Requirement: Erros da comparação
A API SHALL responder 400 com campo `error` quando falta `a` ou `b`, quando os dois ids são iguais ou quando as execuções são de URLs diferentes; 404 quando algum id não existe; e 409 quando alguma das execuções não está em `done`.

#### Scenario: Parâmetro ausente
- **WHEN** o cliente chama `GET /api/runs/compare?a=<id>` sem `b`
- **THEN** a resposta é 400 com o campo `error`

#### Scenario: Mesma execução
- **WHEN** `a` e `b` são o mesmo id
- **THEN** a resposta é 400 com o campo `error`

#### Scenario: URLs diferentes
- **WHEN** as duas execuções são de URLs diferentes
- **THEN** a resposta é 400 com o campo `error`

#### Scenario: Execução inexistente
- **WHEN** um dos ids não existe
- **THEN** a resposta é 404 com o campo `error`

#### Scenario: Execução não concluída
- **WHEN** uma das execuções está em `running`, `failed` ou `cancelled`
- **THEN** a resposta é 409 com o campo `error`

### Requirement: Diferença de carregamento
Quando as duas execuções têm mediana de carregamento, `diff.load` SHALL trazer, para cada métrica, os valores de A e de B e a variação percentual de B em relação a A com uma casa decimal; a variação é `null` quando o valor de A é zero ou ausente. Caso contrário `diff.load` é `null`.

#### Scenario: Página ficou mais lenta
- **WHEN** a mediana de `loadMs` é 1000 em A e 1200 em B
- **THEN** `diff.load.loadMs` é `{ "a": 1000, "b": 1200, "deltaPct": 20 }`

#### Scenario: Página ficou mais rápida
- **WHEN** a mediana de `loadMs` é 1000 em A e 800 em B
- **THEN** `diff.load.loadMs.deltaPct` é -20

#### Scenario: Uma execução sem carregamento
- **WHEN** só uma das execuções tem resultado de carregamento
- **THEN** `diff.load` é `null`

### Requirement: Diferença de vazamento
Quando as duas execuções têm inclinação de vazamento, `diff.leak` SHALL trazer a inclinação de A, a de B, a diferença B menos A em MB por ação e os dois vereditos. Caso contrário `diff.leak` é `null`.

#### Scenario: Inclinação aumentou
- **WHEN** a inclinação é 0,02 em A e 0,35 em B
- **THEN** `diff.leak.slopeDeltaMBPerIteration` é 0,33

### Requirement: Aviso de configuração diferente
A comparação SHALL continuar mesmo quando as execuções diferem em testes escolhidos, repetições, número de ações, seletor ou limite, incluindo em `warnings` um texto para cada diferença; com configurações iguais, `warnings` é uma lista vazia.

#### Scenario: Mesma configuração
- **WHEN** as duas execuções têm os mesmos testes e os mesmos parâmetros
- **THEN** `warnings` é `[]`

#### Scenario: Limites diferentes
- **WHEN** as execuções usam `leakThresholdMB` diferentes
- **THEN** a resposta é 200 e `warnings` contém um texto citando o limite e os dois valores

### Requirement: Comparação na interface
No histórico, a interface SHALL permitir marcar até duas execuções concluídas e, com exatamente duas marcadas, habilitar o botão "Comparar", que mostra um painel com as medianas lado a lado e a variação, as inclinações e sua diferença, os dois gráficos de heap sobrepostos na mesma escala e os avisos.

#### Scenario: Selecionar duas execuções
- **WHEN** a pessoa marca duas execuções concluídas e clica em "Comparar"
- **THEN** o painel de comparação aparece com a execução mais antiga como A e a mais recente como B

#### Scenario: Seleção incompleta
- **WHEN** nenhuma ou apenas uma execução está marcada
- **THEN** o botão "Comparar" fica desabilitado

#### Scenario: Aviso exibido
- **WHEN** a comparação devolve avisos
- **THEN** cada aviso aparece em destaque no painel de comparação

#### Scenario: Sem aviso
- **WHEN** a comparação devolve `warnings` vazio
- **THEN** nenhum aviso é exibido
