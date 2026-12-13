# Spec Delta

## ADDED Requirements

### Requirement: Extensão só observa
A extensão SHALL NOT clicar, digitar, navegar, recarregar, alterar o conteúdo da página, nem enviar, bloquear ou modificar requisições da página.

#### Scenario: Sessão completa
- **WHEN** uma sessão é iniciada, usada com ação marcada e coleta forçada e encerrada, sem gestos do usuário na página
- **THEN** a página não recebe nenhum evento de entrada, não navega e o servidor dela não recebe nenhuma requisição causada pela extensão

#### Scenario: Verificação do código
- **WHEN** a verificação do projeto encontra na extensão comandos de entrada ou de navegação, acesso a cookies ou permissão para todos os sites
- **THEN** ela falha e aponta o arquivo

### Requirement: Permissões mínimas da extensão
A extensão SHALL pedir apenas as permissões necessárias à coleta, sem acesso a cookies nem a todos os sites, e SHALL instalar a instrumentação somente na aba monitorada e durante a coleta.

#### Scenario: Outra aba no mesmo domínio
- **WHEN** uma aba é monitorada e outra do mesmo domínio está aberta
- **THEN** nada é instalado na outra aba

### Requirement: Coleta visível
A barra de depuração do Chrome SHALL permanecer visível durante toda a coleta, sem nenhuma tentativa de ocultá-la.

#### Scenario: Durante a coleta
- **WHEN** a coleta está ativa
- **THEN** o Chrome mostra o aviso de que a extensão está depurando o navegador

### Requirement: Nada sai da máquina
O Sondagem SHALL NOT enviar medições, configurações ou qualquer outro dado para fora da máquina do usuário.

#### Scenario: Sessão completa sem tráfego externo
- **WHEN** uma sessão é feita do início ao fim
- **THEN** o aplicativo não abre nenhuma conexão com endereço diferente do local

## MODIFIED Requirements

### Requirement: Apenas métricas são gravadas
Mensagens enviadas pela extensão, relatórios, logs e arquivos SHALL conter apenas números, rótulos fixos, os rótulos, seletores e padrões informados pelo usuário, e endereços reduzidos a host e caminho; o sistema SHALL NOT enviar nem gravar texto de elementos da página, conteúdo de mensagens de WebSocket, cookies, armazenamento local, corpos de requisições ou respostas, nem capturas de tela.

#### Scenario: Página com dados sensíveis
- **WHEN** a página medida exibe um saldo, recebe mensagens de WebSocket contendo um CPF e tem dados na query da URL
- **THEN** nenhum arquivo da sessão em disco contém o texto do saldo, o CPF ou a query

#### Scenario: Sem ações na conta
- **WHEN** qualquer sessão de monitoramento roda
- **THEN** o sistema não clica em botões de envio de ordem, transferência, saque, cadastro ou alteração de senha

## REMOVED Requirements

### Requirement: Bloqueio de escrita por padrão em home broker
**Reason**: O bloqueio protegia contra cliques automáticos do runner, que deixa de existir.
**Migration**: A garantia passa a ser "Extensão só observa". As ações que o usuário faz na página são dele e não são bloqueadas; use conta de teste.

### Requirement: Configuração do bloqueio
**Reason**: Não há mais bloqueio de escrita nem API para configurá-lo.
**Migration**: Nenhuma configuração é necessária.

### Requirement: Exceções explícitas
**Reason**: Não há mais bloqueio de escrita.
**Migration**: Nenhuma configuração é necessária.

### Requirement: Registro das requisições bloqueadas
**Reason**: Não há mais bloqueio de escrita.
**Migration**: Usar o painel Rede do DevTools para ver requisições.

### Requirement: Login não é afetado pelo bloqueio
**Reason**: A janela de login sob demanda e o bloqueio de escrita deixam de existir.
**Migration**: O usuário faz login normalmente no próprio Chrome.
