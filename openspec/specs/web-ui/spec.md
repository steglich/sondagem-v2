# web-ui Specification

## Purpose

Define a interface web do Sondagem: como a pessoa cria uma execução, acompanha o progresso, confirma o login, lê os resultados e consulta execuções anteriores.

## Requirements

### Requirement: Formulário de nova execução
A interface SHALL oferecer um formulário com URL, opção "exige login", os testes "Carregamento" e "Vazamento de memória", repetições do carregamento, número de ações, seletor da ação e limite em MB por ação, e um botão que cria a execução na API.

#### Scenario: Criar execução de carregamento
- **WHEN** a pessoa informa uma URL, marca "Carregamento" e clica em "Executar"
- **THEN** a interface envia o pedido à API e passa a mostrar a nova execução no painel

#### Scenario: Campos do vazamento
- **WHEN** a pessoa marca "Vazamento de memória"
- **THEN** os campos de número de ações, seletor da ação e limite ficam visíveis
- **AND** ficam ocultos quando o teste é desmarcado

#### Scenario: Valores iniciais
- **WHEN** a página é aberta
- **THEN** o formulário mostra repetições 3, ações 10 e limite 0,1, com "Carregamento" marcado

### Requirement: Erros visíveis
A interface SHALL mostrar em texto a mensagem de erro devolvida pela API quando um pedido é recusado, e uma mensagem própria quando a API não responde.

#### Scenario: Pedido recusado
- **WHEN** a pessoa clica em "Executar" sem marcar nenhum teste
- **THEN** a mensagem de erro da API aparece na tela e nenhuma execução é aberta no painel

#### Scenario: API fora do ar
- **WHEN** a API não está respondendo e a pessoa clica em "Executar"
- **THEN** a tela mostra uma mensagem informando que não foi possível falar com a API

### Requirement: Acompanhamento a cada segundo
Depois de criar ou abrir uma execução não terminada, a interface SHALL consultar a API a cada segundo e atualizar o painel, parando as consultas quando o status for `done` ou `failed`.

#### Scenario: Progresso do carregamento
- **WHEN** uma execução de carregamento com 5 repetições está em andamento
- **THEN** as linhas da tabela de medições e o log aumentam sem a pessoa recarregar a página

#### Scenario: Fim do acompanhamento
- **WHEN** a execução chega a `done` ou `failed`
- **THEN** a interface para de consultar essa execução e atualiza o histórico

### Requirement: Selo de status
O painel SHALL mostrar o status da execução com um rótulo em português: "Na fila", "Executando", "Aguardando login", "Concluída" ou "Falhou", e a mensagem de erro quando o status é `failed`.

#### Scenario: Execução que falhou
- **WHEN** a execução termina em `failed`
- **THEN** o painel mostra o selo "Falhou" e o texto do erro

### Requirement: Confirmação de login pela interface
Quando o status é `waiting_login`, o painel SHALL mostrar o botão "Já fiz login, continuar", que confirma o login na API; o botão não aparece em nenhum outro status.

#### Scenario: Confirmar login
- **WHEN** a execução está em `waiting_login` e a pessoa clica em "Já fiz login, continuar"
- **THEN** a interface chama a confirmação na API e o painel passa a mostrar "Executando"

### Requirement: Resultados de carregamento
Quando há resultado de carregamento, o painel SHALL mostrar uma tabela com uma linha por medição (TTFB, First Contentful Paint, DOMContentLoaded, Load, heap e nós DOM) e uma linha de mediana; valores ausentes aparecem como "—".

#### Scenario: Três medições
- **WHEN** a execução terminou com 3 medições de carregamento
- **THEN** a tabela tem 3 linhas de medição e 1 linha "Mediana"

### Requirement: Resultados de vazamento
Quando há resultado de vazamento, o painel SHALL mostrar a tabela de amostras (ação e heap), um gráfico de linha do heap por ação, a inclinação em MB por ação, o limite usado e o veredito em texto: "Suspeita de vazamento" ou "Sem crescimento relevante".

#### Scenario: Veredito suspeito
- **WHEN** o resultado tem `verdict` igual a `suspect`
- **THEN** o painel mostra "Suspeita de vazamento" com destaque visual de alerta

#### Scenario: Gráfico do heap
- **WHEN** há pelo menos 2 amostras de heap
- **THEN** o gráfico mostra uma linha em que o menor valor de heap fica na base e o maior no topo

### Requirement: Log da execução
O painel SHALL mostrar as entradas de log da execução em ordem cronológica, com horário e mensagem, diferenciando visualmente as de nível `error`.

#### Scenario: Log visível
- **WHEN** a execução tem entradas de log
- **THEN** cada entrada aparece com seu horário e sua mensagem

### Requirement: Histórico
A interface SHALL mostrar a lista de execuções da API, mais recente primeiro, com URL, data, testes e status, e abrir no painel a execução clicada.

#### Scenario: Histórico ao abrir a página
- **WHEN** a página é aberta e existem execuções gravadas
- **THEN** elas aparecem na lista de histórico

#### Scenario: Abrir execução antiga
- **WHEN** a pessoa clica numa execução do histórico
- **THEN** o painel mostra os dados completos dessa execução

#### Scenario: Histórico vazio
- **WHEN** não existe nenhuma execução
- **THEN** a área de histórico mostra o texto "Nenhuma execução ainda."
