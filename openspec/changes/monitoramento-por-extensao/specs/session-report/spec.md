# Spec Delta

## Purpose

Define o resumo numérico de uma sessão de monitoramento e as regras que transformam as medições em uma lista de problemas com evidências.

## ADDED Requirements

### Requirement: Relatório da sessão
O aplicativo SHALL produzir, para cada sessão, um relatório com identificação, situação, duração, contagem de eventos por tipo, resumo das métricas, problemas e notas; em sessão aberta, o relatório é calculado com o que já chegou e traz `partial: true`.

#### Scenario: Sessão encerrada
- **WHEN** uma sessão é encerrada
- **THEN** o relatório final tem `partial: false` e continua igual em consultas posteriores

#### Scenario: Sessão em andamento
- **WHEN** o relatório de uma sessão aberta é consultado
- **THEN** ele traz `partial: true` e os problemas já detectados

#### Scenario: Sessão sem amostras
- **WHEN** a sessão termina sem nenhuma amostra
- **THEN** o relatório é gerado com métricas nulas, sem problemas de métrica, e uma nota informa a falta de amostras

### Requirement: Resumo das métricas
O resumo SHALL trazer memória (mínimo, mediana, máximo), nós DOM (mediana), tarefas longas (total e maior), quadros (total, perdidos e maior intervalo), latência (p50, p95 e máximo) e ações (quantidade, mediana, p95 e sem resposta); métricas sem dados são nulas, não zero.

#### Scenario: Mediana da memória
- **WHEN** as amostras têm memória 60, 80 e 100 MB
- **THEN** o resumo traz mínimo 60, mediana 80 e máximo 100

#### Scenario: Latência agregada
- **WHEN** as amostras trazem percentis por segundo
- **THEN** p50 é a mediana dos p50, p95 é o percentil 95 dos p95 e o máximo é o maior dos máximos
- **AND** uma nota informa que os percentis da sessão são aproximados

### Requirement: Crescimento de memória e de nós
O relatório SHALL calcular a inclinação da memória e dos nós DOM por coleta forçada, por mínimos quadrados sobre os eventos `gc`, e apontar `heap-growth` (severidade alta) acima de 0,1 MB e `node-growth` (alta) acima de 50 nós por coleta.

#### Scenario: Memória crescendo
- **WHEN** três coletas forçadas medem 60, 61 e 62 MB
- **THEN** a inclinação é 1 e o problema `heap-growth` aparece com a inclinação e o número de pontos

#### Scenario: Memória estável
- **WHEN** três coletas forçadas medem 60, 60 e 60 MB
- **THEN** `heap-growth` não aparece

#### Scenario: Poucas coletas
- **WHEN** a sessão tem menos de 3 coletas forçadas
- **THEN** as duas regras não são avaliadas e uma nota explica o motivo

#### Scenario: Página recarregada entre coletas
- **WHEN** há navegação do documento entre as coletas
- **THEN** só são usadas as coletas do trecho sem navegação que tiver mais coletas, e uma nota informa isso

### Requirement: Problemas de fluidez
O relatório SHALL apontar `long-tasks` (média) quando mais de 10% das amostras têm tarefa longa acima de 200 ms e `frames-dropped` (média) quando mais de 5% dos quadros da sessão foram perdidos.

#### Scenario: Travamentos frequentes
- **WHEN** 11 de 100 amostras têm uma tarefa de 250 ms
- **THEN** `long-tasks` aparece com a porcentagem e a maior duração

#### Scenario: No limite
- **WHEN** exatamente 5% dos quadros foram perdidos
- **THEN** `frames-dropped` não aparece

### Requirement: Problemas de dados em tempo real
O relatório SHALL apontar `ws-closed` (alta) quando um WebSocket fecha sem navegação até 2 segundos antes ou depois e `price-latency` (média) quando o p95 de latência da sessão passa de 1000 ms.

#### Scenario: Conexão caiu
- **WHEN** uma amostra registra o fechamento de um WebSocket sem navegação próxima
- **THEN** `ws-closed` aparece com a quantidade de fechamentos

#### Scenario: Fechamento por navegação
- **WHEN** o fechamento ocorre 1 segundo antes de um evento `navigation`
- **THEN** `ws-closed` não aparece

### Requirement: Problemas de ação
O relatório SHALL apontar `action-slow` (média) quando uma ação passa de 1000 ms e `action-no-response` (alta) quando uma ação não tem duração, citando na evidência os rótulos e tempos das ações envolvidas.

#### Scenario: Ação lenta
- **WHEN** a ação "troca de ativo" durou 1500 ms
- **THEN** `action-slow` aparece uma vez e cita "troca de ativo" e 1500 ms

### Requirement: Problemas da coleta
O relatório SHALL apontar `session-expired` (alta) quando há evento de sessão expirada e `dropped-events` (baixa) quando há eventos descartados, com as quantidades.

#### Scenario: Eventos descartados
- **WHEN** a sessão tem eventos `dropped` que somam 8
- **THEN** `dropped-events` aparece com a quantidade 8

### Requirement: Apresentação dos problemas
Cada problema SHALL ter identificador, severidade, título e detalhe em português e evidências numéricas, e a lista SHALL vir ordenada da severidade mais alta para a mais baixa.

#### Scenario: Ordem
- **WHEN** a sessão tem `dropped-events` e `ws-closed`
- **THEN** `ws-closed` vem primeiro

### Requirement: Limites ajustáveis
O usuário SHALL poder trocar os limites das regras por um arquivo na pasta de dados do aplicativo, sem recompilar; o relatório registra os limites usados, e um arquivo inválido é ignorado com aviso na interface.

#### Scenario: Limite alterado
- **WHEN** o limite de ação lenta é mudado para 2000 ms e uma nova sessão tem uma ação de 1500 ms
- **THEN** `action-slow` não aparece e o relatório registra o limite 2000

#### Scenario: Arquivo inválido
- **WHEN** o arquivo de limites não é um JSON válido
- **THEN** os limites padrão são usados e a interface mostra um aviso

### Requirement: Alerta de seletor sem dados
O relatório SHALL incluir uma nota quando um seletor de preço foi configurado e nenhuma atualização de preço foi registrada na sessão.

#### Scenario: Seletor desatualizado
- **WHEN** a sessão tem seletor de preço e todas as amostras trazem zero atualizações
- **THEN** uma nota sugere conferir o seletor de preço nas opções da extensão
