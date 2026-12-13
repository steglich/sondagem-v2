# Spec Delta

## Purpose

Define como a extensão do Chrome liga, executa e encerra a coleta de medições em uma aba escolhida pelo usuário, e o que ela oferece no popup e nas opções.

## ADDED Requirements

### Requirement: Início pelo usuário
A coleta SHALL começar somente quando o usuário clica em "Iniciar monitoramento" no popup, valer para a aba ativa naquele momento e existir no máximo uma por vez.

#### Scenario: Início normal
- **WHEN** a extensão está pareada, a aba é de um domínio configurado e o usuário clica em "Iniciar monitoramento"
- **THEN** a sessão é aberta no aplicativo e a coleta começa nessa aba

#### Scenario: Sem clique
- **WHEN** o usuário abre um domínio configurado e não clica em "Iniciar monitoramento"
- **THEN** nada é instalado na página e nada é enviado

### Requirement: Abas aceitas
A extensão SHALL recusar o início, com mensagem em português que diga o que fazer, em endereços que não sejam `http` ou `https` e em domínios fora da lista de domínios monitorados.

#### Scenario: Página interna do Chrome
- **WHEN** o usuário clica em "Iniciar monitoramento" em `chrome://settings`
- **THEN** o popup explica que essa página não pode ser monitorada e nenhuma sessão é criada

#### Scenario: Domínio não configurado
- **WHEN** a aba é de um domínio fora da lista
- **THEN** o popup pede para incluir o domínio nas opções

### Requirement: Falhas ao iniciar
Quando o início falha, a extensão SHALL desfazer o que já tiver feito, voltar ao estado parado e mostrar a causa.

#### Scenario: Aplicativo fechado
- **WHEN** o aplicativo não está aberto e o usuário inicia
- **THEN** o popup mostra "Não encontrei o Sondagem. Abra o aplicativo e tente de novo."

#### Scenario: Código inválido
- **WHEN** o aplicativo responde `pairing_invalid`
- **THEN** o popup mostra "Código de pareamento inválido. Confira o código no aplicativo."

#### Scenario: Depurador indisponível
- **WHEN** o Chrome recusa o acesso de depuração à aba
- **THEN** o popup mostra "Feche o DevTools desta aba para iniciar o monitoramento." e a sessão aberta é encerrada com motivo `error`

### Requirement: Aviso de recarga
Quando a coleta começa numa página já carregada, o popup SHALL informar que as conexões WebSocket já abertas só serão medidas depois que o usuário recarregar a página; a extensão SHALL NOT recarregar por conta própria.

#### Scenario: Início em página aberta
- **WHEN** a coleta começa e nenhum WebSocket foi observado ainda
- **THEN** o popup mostra "Recarregue a página (F5) para medir WebSocket e latência."

#### Scenario: Depois da recarga
- **WHEN** o usuário recarrega a página durante a coleta
- **THEN** os WebSockets abertos no carregamento são medidos e o aviso desaparece

### Requirement: Coleta periódica
Durante a coleta, a extensão SHALL produzir uma amostra por segundo com memória, nós DOM, layouts, tarefas longas, quadros, WebSocket, preço e latência referentes ao intervalo desde a amostra anterior, e SHALL enviar as amostras em lotes a cada 5 segundos ou 60 eventos.

#### Scenario: Dois minutos de coleta
- **WHEN** uma coleta dura 2 minutos com a aba visível
- **THEN** o aplicativo registra 120 amostras, com tolerância de 5%

#### Scenario: Amostra durante troca de página
- **WHEN** a página está navegando e a medição não pode ser lida
- **THEN** essa amostra é omitida e a coleta continua na página seguinte

### Requirement: Tempo da sessão
Todo evento SHALL trazer em `t` os milissegundos desde o início da sessão, sem recuar quando a página é recarregada ou trocada.

#### Scenario: Recarga no meio da sessão
- **WHEN** o usuário recarrega a página 60 segundos depois do início
- **THEN** os eventos seguintes têm `t` maior que 60000

### Requirement: Navegação registrada
A extensão SHALL registrar um evento `navigation` quando o documento principal da aba muda, com host e caminho, sem query e sem fragmento, e SHALL continuar coletando no novo documento.

#### Scenario: Troca de página com query
- **WHEN** a aba navega para `https://www.exemplo.com.br/conta?cpf=123#x`
- **THEN** o evento traz host `www.exemplo.com.br` e caminho `/conta`

#### Scenario: Saída do domínio monitorado
- **WHEN** a aba navega para um domínio fora da lista
- **THEN** a coleta é encerrada com motivo `left_domain` e o novo endereço não é enviado

### Requirement: Sessão expirada no site
Quando o usuário configura um trecho de URL de login para o domínio, a extensão SHALL enviar um evento `status` com valor `session_expired` sempre que a aba passar de outra página para uma cujo endereço contenha esse trecho.

#### Scenario: Redirecionamento ao login
- **WHEN** o trecho é `/login` e a aba vai de `/cotacoes` para `/login`
- **THEN** um evento `session_expired` é registrado

#### Scenario: Sem trecho configurado
- **WHEN** o usuário não configurou o trecho
- **THEN** nenhum evento `session_expired` é enviado

### Requirement: Ação marcada
O usuário SHALL poder marcar uma ação informando rótulo e seletor da área de resultado; o tempo medido começa no primeiro clique ou tecla do usuário na página depois da marcação e termina na primeira mudança visível dessa área.

#### Scenario: Ação com resposta
- **WHEN** o usuário marca "troca de ativo", clica num ativo, a área muda 300 ms depois e ele conclui a ação
- **THEN** um evento `action` é enviado com `durationMs` de aproximadamente 300, sem incluir o tempo entre a marcação e o clique

#### Scenario: Ação sem resposta
- **WHEN** o usuário clica e a área não muda até 5 segundos depois de ele concluir a ação
- **THEN** o evento `action` é enviado com `durationMs` nulo

#### Scenario: Nenhum gesto na página
- **WHEN** o usuário conclui sem ter clicado nem digitado na página
- **THEN** nenhum evento é enviado e o popup avisa que nenhum clique ou tecla foi detectado

#### Scenario: Página trocada no meio da ação
- **WHEN** o documento principal muda entre a marcação e a conclusão
- **THEN** a ação é descartada e o popup avisa que a página mudou

### Requirement: Coleta de lixo forçada
O usuário SHALL poder forçar a coleta de lixo pelo popup, o que gera um evento `gc` numerado em sequência com memória e nós DOM medidos após a coleta, sem contar a pausa como travamento da página.

#### Scenario: Três coletas
- **WHEN** o usuário clica três vezes em "Forçar coleta"
- **THEN** três eventos `gc` são registrados com índices 1, 2 e 3

### Requirement: Encerramento
A extensão SHALL encerrar a coleta quando o usuário clica em "Parar", quando a aba é fechada ou quando a depuração é cancelada, enviando os lotes pendentes e o motivo, soltando a aba e fechando a conexão.

#### Scenario: Parar
- **WHEN** o usuário clica em "Parar"
- **THEN** a sessão termina com motivo `user`, a barra de depuração some e a conexão é fechada

#### Scenario: Aba fechada
- **WHEN** a aba monitorada é fechada
- **THEN** a sessão termina com motivo `tab_closed`

#### Scenario: Usuário cancela na barra do Chrome
- **WHEN** o usuário clica em "Cancelar" na barra de depuração do Chrome
- **THEN** a sessão termina com motivo `detached` e a extensão não tenta se anexar de novo

### Requirement: Continuidade da coleta
A coleta SHALL sobreviver à suspensão da extensão pelo Chrome e a quedas curtas de conexão, com até 5 tentativas de reconexão em intervalos de 1, 2, 4, 8 e 16 segundos, e SHALL encerrar com aviso se todas falharem.

#### Scenario: Extensão suspensa
- **WHEN** o processo de fundo da extensão é encerrado durante a coleta
- **THEN** em até 60 segundos ela retoma a mesma sessão e os lotes ainda não confirmados são reenviados

#### Scenario: Aplicativo não volta
- **WHEN** as 5 tentativas falham
- **THEN** a coleta para, a aba é solta e o popup informa que a conexão com o Sondagem foi perdida

### Requirement: Fila limitada
A extensão SHALL guardar no máximo 100 lotes não confirmados, descartar os mais antigos ao passar disso e informar ao aplicativo quantos eventos foram descartados.

#### Scenario: Fila cheia
- **WHEN** 5 eventos são descartados por excesso de fila
- **THEN** o lote seguinte contém um evento `dropped` com `count` 5

### Requirement: Popup
O popup SHALL mostrar o estado atual (sem pareamento, parado, conectando, coletando, ação marcada ou erro) e somente as ações válidas nele; durante a coleta, SHALL mostrar o tempo decorrido e os eventos enviados.

#### Scenario: Sem código
- **WHEN** nenhum código foi digitado nas opções
- **THEN** o popup mostra "Digite o código de pareamento nas opções da extensão." e o botão "Abrir opções"

#### Scenario: Reabrir durante a coleta
- **WHEN** o usuário fecha e reabre o popup durante a coleta
- **THEN** o estado, o tempo e a contagem continuam corretos

### Requirement: Opções
A página de opções SHALL permitir configurar código de pareamento, porta, domínios monitorados, intervalos de amostra e de envio e, por domínio, seletor do preço, filtro de WebSocket, seletor da lista e de suas linhas e trecho de URL de login, validando os valores antes de salvar.

#### Scenario: Domínio inválido
- **WHEN** o usuário informa `https://exemplo.com.br/pagina` como domínio
- **THEN** a página pede só o nome do host e não salva

#### Scenario: Subdomínio
- **WHEN** a lista contém `exemplo.com.br` e a aba está em `www.exemplo.com.br`
- **THEN** a aba é aceita com as configurações desse domínio
