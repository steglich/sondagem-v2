# load-measurement Specification

## Purpose

Define o teste de carregamento (`load`): como o Sondagem mede a abertura a frio de uma página e resume as medições em medianas.

## Requirements

### Requirement: Número de medições
O teste de carregamento SHALL abrir a página `loadRepeats` vezes, em que `loadRepeats` é um inteiro de 1 a 10 com padrão 3; valores fora dessa faixa ou não inteiros são recusados com status 400 e campo `error`.

#### Scenario: Repetições fora da faixa
- **WHEN** o cliente envia `scenarios: ["load"]` com `loadRepeats` igual a 0, 11 ou 2.5
- **THEN** a resposta é 400 com o campo `error` e nenhuma execução é criada

#### Scenario: Repetições válidas
- **WHEN** o cliente envia `loadRepeats` igual a 5
- **THEN** ao final `results.load.samples` tem exatamente 5 entradas

### Requirement: Medição a frio
Cada medição de carregamento SHALL usar um contexto de navegador novo, sem cache, de modo que uma medição não reaproveite arquivos baixados pela anterior.

#### Scenario: Cache não reaproveitado
- **WHEN** a mesma página é medida 3 vezes numa execução
- **THEN** em cada medição o navegador pede de novo ao servidor todos os arquivos da página

### Requirement: Métricas por medição
Cada entrada de `results.load.samples` SHALL conter `index` (a partir de 1), `ttfbMs`, `fcpMs`, `domContentLoadedMs`, `loadMs`, `heapMB` e `domNodes`, todos numéricos; `fcpMs` é `null` quando a página não pinta conteúdo.

#### Scenario: Página pública simples
- **WHEN** o teste mede uma página HTML com texto visível
- **THEN** a amostra tem `ttfbMs`, `fcpMs`, `domContentLoadedMs` e `loadMs` maiores que 0, com `ttfbMs` menor ou igual a `loadMs`
- **AND** `heapMB` e `domNodes` são maiores que 0

#### Scenario: Página sem conteúdo visível
- **WHEN** o teste mede uma página em branco
- **THEN** `fcpMs` da amostra é `null` e as outras métricas continuam preenchidas

### Requirement: Mediana das medições
O resultado SHALL trazer `results.load.median` com a mediana de cada métrica calculada sobre as amostras, ignorando valores `null`; com número par de amostras, a mediana é a média dos dois valores centrais.

#### Scenario: Número ímpar de amostras
- **WHEN** os valores de `loadMs` das amostras são 100, 300 e 200
- **THEN** `results.load.median.loadMs` é 200

#### Scenario: Número par de amostras
- **WHEN** os valores de `loadMs` das amostras são 100, 200, 300 e 400
- **THEN** `results.load.median.loadMs` é 250

### Requirement: Progresso do carregamento
Durante o teste, o sistema SHALL atualizar `results.load.samples` e o log após cada medição concluída, para que a consulta da execução mostre o progresso antes do fim.

#### Scenario: Consulta no meio do teste
- **WHEN** o cliente consulta a execução depois de 2 de 5 medições concluídas
- **THEN** `results.load.samples` tem 2 entradas e o status ainda é `running`
