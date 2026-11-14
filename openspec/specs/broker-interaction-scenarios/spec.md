# broker-interaction-scenarios Specification

## Purpose

Define os cenários de home broker em que o Sondagem interage com a página — cliques, digitação, rolagem, queda de rede e mudança de tamanho de janela — para medir tempo de resposta e crescimento de memória, sempre sem executar ações de conta.

## Requirements

### Requirement: Tempo de resposta de uma interação
O tempo de uma interação SHALL ser medido dentro da página, do evento de entrada (clique ou tecla) até a primeira mudança na área indicada — alteração no DOM ou desenho em `canvas` dentro dela — acrescida de dois quadros de animação; quando nenhuma mudança ocorre em até 10 segundos, o valor é `null`.

#### Scenario: Área muda 40 ms depois do clique
- **WHEN** um clique faz a área indicada mudar 40 ms depois
- **THEN** o tempo registrado é de pelo menos 40 ms e inferior a 200 ms

#### Scenario: Gráfico desenhado em canvas
- **WHEN** a área indicada contém um `canvas` redesenhado após o clique, sem nenhuma alteração no DOM
- **THEN** o redesenho é reconhecido como a mudança e o tempo é registrado

#### Scenario: Nada muda
- **WHEN** nenhuma mudança ocorre na área indicada após a ação
- **THEN** o valor da medição é `null` e o log recebe um aviso citando o seletor

### Requirement: Falha quando nenhuma interação responde
Se todas as medições de tempo de um cenário forem `null`, a execução SHALL terminar em `failed` com mensagem que cita o seletor da área observada.

#### Scenario: Seletor da área errado
- **WHEN** `broker-ticker-switch` roda com um `chartSelector` que não corresponde a nenhuma área que mude
- **THEN** a execução termina em `failed` e `error` cita o seletor

### Requirement: Clique seguro
Antes de clicar em um elemento, o sistema SHALL recusar o clique e encerrar a execução em `failed` quando o texto, rótulo ou título do elemento indicar ação de conta (comprar, vender, enviar ou confirmar ordem, transferir, sacar, resgatar, cadastrar, alterar ou trocar senha) ou quando o elemento pertencer a um formulário com campo de senha; o sistema SHALL NOT digitar em campos de senha.

#### Scenario: Seletor aponta para botão de ordem
- **WHEN** um cenário recebe como seletor um botão cujo texto é "Enviar ordem"
- **THEN** o botão não é clicado e a execução termina em `failed` com mensagem informando que o elemento parece ser uma ação de conta

#### Scenario: Elemento comum
- **WHEN** o seletor aponta para um item da lista de ativos
- **THEN** o clique acontece normalmente

#### Scenario: Campo de senha
- **WHEN** um cenário de digitação recebe como seletor um `input[type=password]`
- **THEN** nada é digitado e a execução termina em `failed`

### Requirement: Memória por repetição e veredito
Nos cenários repetitivos (`broker-ticker-switch`, `broker-chart-interval`, `broker-search`, `broker-favorites`, `broker-navigation`, `broker-details`, `broker-sort-filter`), o sistema SHALL registrar heap após coleta de lixo e nós DOM ao fim de cada repetição, calcular a inclinação do heap em MB por repetição e dar `verdict` igual a `suspect` quando ela passar de `broker.leakThresholdMB` (padrão 0,1) e `ok` caso contrário.

#### Scenario: Troca de ativo que retém memória
- **WHEN** cada troca de ativo retém cerca de 1 MB e o cenário roda 6 repetições
- **THEN** `verdict` é `suspect`

#### Scenario: Interação sem retenção
- **WHEN** as repetições não retêm memória
- **THEN** `verdict` é `ok` e as séries de heap e de nós DOM têm um ponto por repetição

### Requirement: Parâmetros dos cenários de interação
A API SHALL validar os campos de `broker` exigidos por cada cenário de interação escolhido — seletores obrigatórios, listas com quantidade mínima de itens, `iterations` de 3 a 50 (padrão 10), `offlineSeconds` de 2 a 30 (padrão 5), `scrollSteps` de 5 a 200 (padrão 30) e `viewports` no formato `LARGURAxALTURA` — recusando com status 400 e campo `error` o que estiver ausente ou inválido.

#### Scenario: Seletor obrigatório ausente
- **WHEN** o cliente escolhe `broker-ticker-switch` sem `broker.chartSelector`
- **THEN** a resposta é 400 e `error` cita o seletor do gráfico

#### Scenario: Lista curta demais
- **WHEN** o cliente escolhe `broker-chart-interval` com apenas um item em `broker.intervalSelectors`
- **THEN** a resposta é 400 com o campo `error`

#### Scenario: Viewport inválido
- **WHEN** o cliente envia `broker.viewports` igual a `["grande"]`
- **THEN** a resposta é 400 com o campo `error`

### Requirement: Cenário de troca de ativos
O cenário `broker-ticker-switch` SHALL clicar em sequência nos elementos de `broker.tickerSelector` (pelo menos 2), `iterations` vezes, medindo o tempo até a área de `broker.chartSelector` ser redesenhada; quando `broker.symbolSelector` é informado, só conta o redesenho posterior à mudança do texto desse elemento.

#### Scenario: Dez trocas
- **WHEN** o cenário roda com `iterations` 10
- **THEN** a tabela tem 10 linhas com tempo de troca e o resumo traz mediana, percentil 95 e máximo

#### Scenario: Só um ativo na lista
- **WHEN** `tickerSelector` corresponde a apenas 1 elemento
- **THEN** a execução termina em `failed` informando que são necessários pelo menos 2

### Requirement: Cenário de troca de intervalo do gráfico
O cenário `broker-chart-interval` SHALL alternar entre os seletores de `broker.intervalSelectors` (2 a 8), `iterations` vezes, medindo o tempo de redesenho da área de `broker.chartSelector`.

#### Scenario: Alternância entre três intervalos
- **WHEN** o cenário roda com 3 seletores e `iterations` 6
- **THEN** cada seletor é clicado 2 vezes e a tabela tem 6 linhas com tempo de redesenho

### Requirement: Cenário de busca de ativo
O cenário `broker-search` SHALL, a cada repetição, limpar o campo `broker.searchInputSelector`, digitar `broker.searchQuery` tecla por tecla medindo o atraso entre cada tecla e a atualização da área `broker.suggestionsSelector`, e, quando `broker.suggestionItemSelector` é informado, selecionar a primeira sugestão.

#### Scenario: Consulta de quatro letras
- **WHEN** o cenário roda com `searchQuery` igual a `PETR` e `iterations` 3
- **THEN** são feitas 12 medições de atraso por tecla e o resumo traz mediana, percentil 95 e máximo

### Requirement: Cenário de favoritos
O cenário `broker-favorites` SHALL, a cada repetição, clicar em `broker.favoriteAddSelector` e depois em `broker.favoriteRemoveSelector`, medindo o tempo de cada ação e o crescimento de heap e de nós DOM.

#### Scenario: Adicionar e remover
- **WHEN** o cenário roda com `iterations` 5
- **THEN** a tabela tem 5 linhas com tempo de adicionar e de remover, e o resumo traz a variação de nós DOM

### Requirement: Cenário de navegação entre telas
O cenário `broker-navigation` SHALL, a cada repetição, clicar em sequência em todos os seletores de `broker.screenSelectors` (2 a 8), medindo o tempo até a área `broker.contentSelector` mudar.

#### Scenario: Três telas
- **WHEN** o cenário roda com 3 seletores de tela e `iterations` 4
- **THEN** são feitas 12 medições de troca de tela e a tabela tem 4 linhas com a mediana e o máximo de cada volta

### Requirement: Cenário de abrir e fechar detalhes
O cenário `broker-details` SHALL, a cada repetição, clicar em `broker.detailsOpenSelector`, esperar `broker.detailsSelector` ficar visível, clicar em `broker.detailsCloseSelector` e esperar que deixe de estar visível, medindo os tempos de abrir e de fechar.

#### Scenario: Painel que não abre
- **WHEN** `detailsSelector` não fica visível em até 10 segundos após o clique de abrir
- **THEN** a execução termina em `failed` com mensagem que cita o seletor do painel

### Requirement: Cenário de lista grande
O cenário `broker-big-list` SHALL rolar o elemento `broker.listSelector` em `scrollSteps` passos de `scrollStepPx` pixels, registrando quadros perdidos, tarefas longas, número de linhas no início e no fim e variação de nós DOM.

#### Scenario: Rolagem completa
- **WHEN** o cenário roda com `scrollSteps` 30
- **THEN** o resumo traz quadros observados, quadros perdidos, linhas no início e no fim e variação de nós DOM

### Requirement: Cenário de ordenação e filtro
O cenário `broker-sort-filter` SHALL, a cada repetição, clicar em cada seletor de `broker.sortSelectors` e, quando `broker.filterInputSelector` e `broker.filterText` são informados, aplicar e depois limpar o filtro, medindo o tempo até a área `broker.tableSelector` ser atualizada.

#### Scenario: Ordenar por duas colunas
- **WHEN** o cenário roda com 2 seletores de ordenação e `iterations` 3
- **THEN** são feitas 6 medições de ordenação

### Requirement: Cenário de queda e volta da rede
O cenário `broker-network-drop` SHALL, `broker.repeats` vezes na mesma página, derrubar a conexão por `broker.offlineSeconds`, restaurá-la e medir o tempo entre a restauração e a próxima atualização do elemento de preço, registrando também o tempo total sem dados e, quando `broker.errorSelector` é informado, se o elemento de erro ficou visível durante a queda.

#### Scenario: Aplicação reconecta
- **WHEN** a aplicação reconecta sozinha depois que a rede volta
- **THEN** o resumo traz a mediana do tempo de recuperação e o número de recuperações igual ao de repetições

#### Scenario: Aplicação não reconecta
- **WHEN** nenhuma atualização de preço ocorre dentro de `firstQuoteTimeoutSeconds` após a restauração
- **THEN** a medição fica `null`, as repetições restantes são puladas, o log recebe um aviso e a execução termina em `done` com o número de recuperações menor que o de repetições

#### Scenario: Aviso de erro na tela
- **WHEN** `errorSelector` é informado e o elemento fica visível durante a queda
- **THEN** o resultado registra que o erro foi exibido

### Requirement: Cenário de redimensionamento
O cenário `broker-resize` SHALL alternar o tamanho da janela entre os valores de `broker.viewports` (padrão `1366x768` e `768x1024`), `iterations` vezes, medindo o tempo de reflow de cada mudança e os quadros perdidos no segundo seguinte.

#### Scenario: Desktop para tablet
- **WHEN** o cenário roda com os tamanhos padrão e `iterations` 4
- **THEN** a tabela tem 4 linhas com o tamanho aplicado, o tempo de reflow e os quadros perdidos

### Requirement: Cancelamento, sessão e somente leitura nas interações
Os cenários de interação SHALL respeitar o cancelamento entre repetições e durante as esperas, aplicar a detecção de sessão expirada após a navegação e ao fim de cada repetição, e rodar com o bloqueio de escrita ativo por padrão.

#### Scenario: Cancelar no meio das repetições
- **WHEN** a execução é cancelada após a 3ª de 20 repetições
- **THEN** o status passa a `cancelled` e o resultado parcial mantém as linhas já medidas

#### Scenario: Clique que dispararia escrita
- **WHEN** um clique de um cenário faz a página enviar um `POST` não liberado
- **THEN** a requisição é bloqueada e aparece em `blockedWrites`

### Requirement: Interações na interface
A seção "Home broker" da interface SHALL listar os dez cenários de interação com seus campos (listas de seletores informadas uma por linha), e o painel SHALL mostrar o veredito de vazamento em texto quando o resultado o trouxer.

#### Scenario: Campos da troca de ativos
- **WHEN** a pessoa marca "Troca de ativos"
- **THEN** aparecem os campos de seletor dos ativos, seletor do gráfico, seletor do código do ativo, repetições e limite

#### Scenario: Veredito no painel
- **WHEN** o resultado de um cenário de interação tem `verdict` igual a `suspect`
- **THEN** o painel mostra "Suspeita de vazamento" no bloco desse cenário
