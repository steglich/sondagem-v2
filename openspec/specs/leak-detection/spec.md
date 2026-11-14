# leak-detection Specification

## Purpose

Define o teste de vazamento de memória (`leak`): repetir uma mesma ação na mesma página, medir a memória que continua retida depois de cada ação e dizer se há crescimento suspeito.

## Requirements

### Requirement: Parâmetros do teste de vazamento
Quando `scenarios` contém `leak`, a API SHALL exigir `actionSelector` (texto não vazio), aceitar `leakIterations` inteiro de 3 a 50 (padrão 10) e `leakThresholdMB` numérico maior que 0 (padrão 0,1), recusando valores inválidos com status 400 e campo `error`.

#### Scenario: Seletor ausente
- **WHEN** o cliente envia `scenarios: ["leak"]` sem `actionSelector` ou com `actionSelector` vazio
- **THEN** a resposta é 400 com o campo `error` e nenhuma execução é criada

#### Scenario: Número de ações fora da faixa
- **WHEN** o cliente envia `leakIterations` igual a 2, 51 ou 4.5
- **THEN** a resposta é 400 com o campo `error`

#### Scenario: Limite inválido
- **WHEN** o cliente envia `leakThresholdMB` igual a 0, a um número negativo ou a um texto
- **THEN** a resposta é 400 com o campo `error`

#### Scenario: Padrões aplicados
- **WHEN** o cliente envia `scenarios: ["leak"]` e `actionSelector: "#abrir"` sem os outros campos
- **THEN** a execução é criada com `config.leakIterations` igual a 10 e `config.leakThresholdMB` igual a 0.1

### Requirement: Seletor só é exigido com vazamento
A API SHALL aceitar pedidos sem `actionSelector` quando `leak` não está em `scenarios`.

#### Scenario: Só carregamento
- **WHEN** o cliente envia `scenarios: ["load"]` sem `actionSelector`
- **THEN** a execução é criada normalmente

### Requirement: Ações sem recarregar a página
O teste de vazamento SHALL abrir a página uma única vez e executar todas as ações nessa mesma página, sem recarregá-la nem navegar entre as ações.

#### Scenario: Uma única abertura
- **WHEN** o teste roda com `leakIterations` igual a 6
- **THEN** o servidor da página recebe exatamente um pedido do documento principal durante o teste

### Requirement: Medição após cada ação
Em cada ação o teste SHALL clicar no elemento indicado por `actionSelector`, esperar 800 ms, forçar a coleta de lixo e então registrar o heap JavaScript usado, de modo que só a memória ainda retida seja contada.

#### Scenario: Amostras registradas
- **WHEN** o teste termina com `leakIterations` igual a 6
- **THEN** `results.leak.samples` tem 6 entradas, cada uma com `iteration` (de 1 a 6) e `heapMB` numérico

#### Scenario: Progresso durante o teste
- **WHEN** o cliente consulta a execução depois de 3 de 6 ações
- **THEN** `results.leak.samples` tem 3 entradas e o status ainda é `running`

### Requirement: Inclinação do heap
O resultado SHALL trazer `results.leak.slopeMBPerIteration`, a inclinação da regressão linear (mínimos quadrados) de `heapMB` em função de `iteration`, em MB por ação.

#### Scenario: Crescimento constante
- **WHEN** as amostras de heap são 10, 11, 12, 13, 14 e 15 MB nas ações 1 a 6
- **THEN** `slopeMBPerIteration` é 1

#### Scenario: Heap estável
- **WHEN** todas as amostras têm o mesmo valor de heap
- **THEN** `slopeMBPerIteration` é 0

### Requirement: Veredito do vazamento
O resultado SHALL trazer `results.leak.verdict` igual a `suspect` quando a inclinação é maior que `thresholdMB` e `ok` caso contrário, junto com `actionSelector` e `thresholdMB` usados.

#### Scenario: Página que retém memória
- **WHEN** o teste roda 6 ações numa página cujo botão retém cerca de 1 MB por clique, com limite 0,1
- **THEN** `verdict` é `suspect`

#### Scenario: Página que descarta a memória
- **WHEN** o teste roda 6 ações numa página cujo botão aloca e descarta a memória, com limite 0,1
- **THEN** `verdict` é `ok`

### Requirement: Falha quando a ação não pode ser feita
Se o elemento de `actionSelector` não existir ou não puder ser clicado em até 10 segundos, a execução SHALL terminar em `failed` com uma mensagem que cita o seletor e o número da ação, mantendo as amostras já coletadas.

#### Scenario: Seletor inexistente
- **WHEN** o teste roda com `actionSelector` igual a `#nao-existe`
- **THEN** a execução termina em `failed` e `error` contém `#nao-existe`
