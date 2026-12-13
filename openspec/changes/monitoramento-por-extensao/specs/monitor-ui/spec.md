# Spec Delta

## Purpose

Define as telas do aplicativo desktop em que o usuário pareia a extensão, acompanha a coleta ao vivo, consulta relatórios e compara sessões.

## ADDED Requirements

### Requirement: Navegação do aplicativo
O aplicativo SHALL oferecer as telas Pareamento, Sessão ao vivo, Sessões, Relatório e Comparação, funcionar sem servidor web e sem internet e abrir em Pareamento enquanto nenhuma extensão tiver pareado, e em Sessões depois disso.

#### Scenario: Primeiro uso
- **WHEN** o aplicativo abre pela primeira vez
- **THEN** a tela de pareamento é exibida

#### Scenario: Sem internet
- **WHEN** a máquina está sem internet
- **THEN** todas as telas funcionam

### Requirement: Tela de pareamento
A tela SHALL mostrar o código, a porta em uso, o estado da conexão com a extensão e as instruções de instalação, e SHALL pedir confirmação antes de regenerar o código.

#### Scenario: Extensão conectada
- **WHEN** a extensão conecta com o código correto
- **THEN** o estado muda para conectado sem recarregar a tela

#### Scenario: Regenerar
- **WHEN** o usuário pede para regenerar e confirma
- **THEN** o novo código é exibido e o aviso informa que a extensão precisa dele

### Requirement: Sessão ao vivo
Durante a coleta, a tela SHALL mostrar tempo decorrido, gráficos de memória, nós DOM e latência, contadores de tarefas longas, quadros perdidos e WebSocket, lista de ações e problemas já detectados, atualizados a cada lote recebido sem ação do usuário.

#### Scenario: Atualização automática
- **WHEN** um lote é aceito
- **THEN** gráficos e contadores refletem o lote em até 1 segundo

#### Scenario: Abrir a tela no meio da sessão
- **WHEN** o usuário abre a tela 10 minutos depois do início
- **THEN** os gráficos mostram a sessão desde o começo

#### Scenario: Sessão longa
- **WHEN** a sessão tem 2 horas de amostras
- **THEN** cada gráfico desenha no máximo 600 pontos, preservando os picos

#### Scenario: Nenhuma sessão
- **WHEN** não há coleta em andamento
- **THEN** a tela explica como iniciar pela extensão

### Requirement: Lista de sessões
A tela SHALL listar as sessões da mais recente para a mais antiga com host, rótulo, início, duração, situação e número de problemas, e permitir abrir o relatório, encerrar uma sessão aberta e excluir uma encerrada mediante confirmação.

#### Scenario: Lista vazia
- **WHEN** não existe nenhuma sessão
- **THEN** a tela mostra "Nenhuma sessão ainda." e como iniciar uma

#### Scenario: Excluir
- **WHEN** o usuário confirma a exclusão de uma sessão encerrada
- **THEN** ela some da lista

### Requirement: Tela de relatório
A tela SHALL mostrar o resumo, os problemas com severidade em texto e evidências, os gráficos da sessão, as ações e as notas, com "—" para valores ausentes e indicação clara quando o relatório é parcial.

#### Scenario: Sem problemas
- **WHEN** o relatório não tem problemas
- **THEN** a tela mostra "Nenhum problema detectado." e as notas, se houver

#### Scenario: Relatório parcial
- **WHEN** a sessão ainda está aberta
- **THEN** a tela indica que os números são parciais

### Requirement: Tela de comparação
O usuário SHALL poder marcar exatamente duas sessões encerradas e ver as métricas lado a lado, com variação, problemas de cada uma e avisos.

#### Scenario: Seleção incompleta
- **WHEN** menos de duas sessões estão marcadas
- **THEN** o botão "Comparar" fica desabilitado

#### Scenario: Comparar
- **WHEN** o usuário marca duas sessões e clica em "Comparar"
- **THEN** a mais antiga aparece como A e a mais recente como B

### Requirement: Fechar a janela e sair
Fechar a janela SHALL manter o aplicativo na bandeja com a coleta em andamento; "Sair", disponível na bandeja e na interface, SHALL encerrar as sessões abertas com motivo `app_closed` e relatório antes de terminar.

#### Scenario: Fechar durante a coleta
- **WHEN** o usuário fecha a janela com uma sessão aberta
- **THEN** a coleta continua e a janela pode ser reaberta pela bandeja ou abrindo o aplicativo de novo

#### Scenario: Sair durante a coleta
- **WHEN** o usuário escolhe "Sair" com uma sessão aberta
- **THEN** a sessão é encerrada com relatório e a extensão para a coleta

#### Scenario: Sistema sem bandeja
- **WHEN** o sistema não oferece bandeja
- **THEN** o aplicativo abre normalmente e o usuário consegue reabrir a janela e sair

#### Scenario: Abrir duas vezes
- **WHEN** o aplicativo já está rodando e o usuário o abre de novo
- **THEN** a janela existente é mostrada e nenhuma segunda instância fica ativa

### Requirement: Erros visíveis
A interface SHALL mostrar em português a causa de qualquer consulta ou ação que falhe, sem perder os dados já exibidos.

#### Scenario: Relatório inexistente
- **WHEN** o usuário abre uma sessão que acabou de ser excluída
- **THEN** a tela informa que a sessão não existe mais
