# Sondagem

O Sondagem mede a performance de páginas web e detecta vazamentos de memória. Você informa a URL, escolhe os testes e acompanha o progresso e os resultados numa interface.

O fluxo principal tem quatro etapas:

1. Você informa a URL e marca os testes desejados.
2. Se a página exige login, um navegador visível abre e você entra manualmente.
3. O sistema executa os testes com Playwright e mostra o progresso atualizado a cada segundo.
4. Os resultados ficam no painel e são salvos para consulta posterior.

O foco é a experiência de quem acompanha cotações, gráficos e tabelas em um home broker. O Sondagem **só observa**: não envia ordens, transferências, saques ou cadastros, e não grava conteúdo da página (saldo, posições, CPF) em resultados, logs ou arquivos.

## Situação do projeto

**As seis fases estão implementadas**: monorepo, API de execuções (criação, validação, fila, persistência, listagem e consulta), teste de carregamento (`load`), teste de vazamento de memória (`leak`), login sob demanda com sessão salva por host, interface web em Angular, cancelamento, detecção de sessão expirada, comparação entre execuções e os 14 cenários de home broker — quatro que só observam a página e dez que interagem com ela —, com bloqueio de escrita, clique seguro e simulador local (veja [Como usar](#como-usar) e [Home broker](#home-broker)). A construção foi dividida em seis fases, cada uma descrita como uma change do [OpenSpec](https://github.com/Fission-AI/OpenSpec) em [`openspec/changes/`](openspec/changes/), com proposta, especificações, design e lista de tarefas.

| Fase | Change | O que entrega |
| --- | --- | --- |
| 1 | [`fase-1-fundacao-monorepo-api`](openspec/changes/fase-1-fundacao-monorepo-api/) | Monorepo com Turborepo, API de execuções (validação, fila, persistência) e teste de carregamento |
| 2 | [`fase-2-vazamento-e-login`](openspec/changes/fase-2-vazamento-e-login/) | Teste de vazamento de memória, login sob demanda e sessão salva por host |
| 3 | [`fase-3-frontend-angular`](openspec/changes/fase-3-frontend-angular/) | Interface Angular: formulário, acompanhamento, painel de resultados e histórico |
| 4 | [`fase-4-cancelamento-sessao-comparacao`](openspec/changes/fase-4-cancelamento-sessao-comparacao/) | Cancelamento de execução, detecção de sessão expirada e comparação entre execuções |
| 5 | [`fase-5-home-broker-observacao`](openspec/changes/fase-5-home-broker-observacao/) | Bloqueio de escrita, instrumentação da página e cenários de observação (inicialização, sessão salva, streaming, livro de ofertas) |
| 6 | [`fase-6-home-broker-interacao`](openspec/changes/fase-6-home-broker-interacao/) | Cenários de interação (troca de ativo, busca, favoritos, navegação, rede, redimensionamento e outros) |

As fases são implementadas e arquivadas uma por vez, nessa ordem. O documento que deu origem ao plano é [`openspec/Sondagem — documentação de construção.md`](openspec/Sondagem%20—%20documentação%20de%20construção.md).

## Aplicativo desktop (em construção)

A change [`monitoramento-por-extensao`](openspec/changes/monitoramento-por-extensao/) troca o Playwright por uma extensão do Chrome e um aplicativo Tauri. Até a etapa 10 dela, o aplicativo só abre a interface Angular e responde ao comando `get_status`.

Pré-requisitos (WSL2/Linux): Rust estável (`rustup`), WebKitGTK 4.1 (`libwebkit2gtk-4.1-dev`), e no WSL2 o WSLg para abrir a janela.

```bash
npm install          # sempre na raiz
npm run app          # abre a janela em modo de desenvolvimento (sobe o ng serve sozinho)
npx tauri build --no-bundle   # gera src-tauri/target/release/sondagem
npm run test:rust    # só os testes Rust; `npm test` roda JS e Rust
```

## Arquitetura

Duas partes independentes que se comunicam por HTTP, num monorepo com workspaces do npm e Turborepo:

```
sondagem/
├── backend/     API (Express) e execução dos testes com Playwright
└── frontend/    interface em Angular 18
```

- **backend**: recebe os pedidos em `/api`, valida, enfileira e executa os testes no Chromium do Playwright; guarda execuções e sessões em `backend/data/`.
- **frontend**: formulário, painel e histórico; consulta a execução a cada segundo.

## Pré-requisitos

| Ferramenta | Para quê | Versão |
| --- | --- | --- |
| Node.js e npm | Rodar o backend e o build do Angular | 20 ou superior |
| Angular CLI | Criar e servir o frontend | 18 |
| Playwright | Controlar o Chromium nos testes | 1.47 ou superior |

O login sob demanda abre uma janela de navegador, então exige ambiente gráfico (no WSL2, o WSLg).

Tenha uma conta de teste para cada sistema que exija login. **Não use contas pessoais ou de clientes.**

## Como usar

Rode sempre na raiz do repositório.

### Instalação

```bash
npm install
```

```bash
npx playwright install --with-deps chromium
```

O segundo comando baixa o Chromium do Playwright e instala as bibliotecas do sistema (no Linux, pede senha de administrador). Se as bibliotecas já estiverem instaladas, `npx playwright install chromium` basta.

Rode o `npm install` sempre na raiz; rodá-lo dentro de `backend/` ou `frontend/` gera arquivos de lock separados.

### Subir tudo

```bash
npm run dev
```

Sobe a API em `http://localhost:3000` e a interface em **http://localhost:4200**. Abra a interface no navegador, informe a URL, marque os testes e clique em "Executar"; o painel acompanha a execução a cada segundo e o histórico lista as anteriores. Quando a execução pede login, faça o login na janela que abrir e clique em "Já fiz login, continuar".

A interface fala com a API pelo endereço `API_URL` em `frontend/src/app/api.service.ts`; troque ali se a porta da API mudar.

### Comandos

| Comando | O que faz |
| --- | --- |
| `npm run dev` | Sobe a API (porta 3000, reinicia quando um arquivo do backend muda) e a interface (porta 4200) em paralelo |
| `npm run check` | Verifica a sintaxe de todos os `.js` do backend e compila o frontend (`ng build`) |
| `npm test` | Roda os testes automatizados do backend (abre o Chromium em modo sem interface) |
| `npm run build` | Gera o build do frontend em `frontend/dist/` (no backend, igual ao `check`) |

### Teste de fumaça da interface

Com `npm run dev` e o simulador (`npm run sim -w extension`) rodando em outros terminais:

```bash
node scripts/ui-smoke.mjs
```

O script abre a interface com o Playwright, confere a mensagem de erro sem testes marcados, cria uma execução de carregamento, cancela uma execução, compara duas execuções, roda o streaming de cotações e a troca de ativos contra o simulador, conferindo tabelas, gráficos, log e histórico. Imprime `OK` quando tudo passa.

O Angular CLI 18 avisa que o Node 24 não é oficialmente suportado; o aviso não impede o build. Se algum comando do Angular falhar por versão do Node, use o Node 22 LTS.

### Variáveis de ambiente

| Variável | Padrão | O que faz |
| --- | --- | --- |
| `PORT` | `3000` | Porta da API |
| `HOST` | `127.0.0.1` | Endereço em que a API escuta; mantenha local, pois a API abre o navegador em qualquer URL pedida |
| `SONDAGEM_HEADLESS` | (vazio) | Com `false`, o Chromium abre com janela visível |
| `SONDAGEM_DATA_DIR` | `backend/data` | Pasta onde as execuções são gravadas (`runs/<id>.json`) |

Exemplo: `SONDAGEM_HEADLESS=false npm run dev`.

### Exemplo pela API

Com `npm run dev` no ar, crie uma execução do teste de carregamento (o padrão são 3 medições; `loadRepeats` aceita de 1 a 10):

```bash
curl -s -X POST http://localhost:3000/api/runs -H "content-type: application/json" -d '{"url":"https://example.com","scenarios":["load"],"loadRepeats":3}'
```

A resposta traz o `id`. Consulte o progresso e os resultados (troque `<id>`):

```bash
curl -s http://localhost:3000/api/runs/<id>
```

Liste o histórico, da execução mais recente para a mais antiga:

```bash
curl -s http://localhost:3000/api/runs
```

A execução passa por `queued`, `running` (e `waiting_login`, quando pede login) e termina em `done`, `failed` (com a mensagem em `error`) ou `cancelled` (quando você cancela). O resultado fica em `results.load`: as medições em `samples` e a mediana em `median` (`ttfbMs`, `fcpMs`, `domContentLoadedMs`, `loadMs`, `heapMB`, `domNodes`).

### Campos do `POST /api/runs`

| Campo | Obrigatório | Padrão | Regra |
| --- | --- | --- | --- |
| `url` | sim | — | URL `http://` ou `https://` |
| `scenarios` | sim | — | Lista com `load` e/ou `leak` |
| `loadRepeats` | não | `3` | Inteiro de 1 a 10 (teste `load`) |
| `leakIterations` | não | `10` | Inteiro de 3 a 50: quantas vezes a ação é repetida (teste `leak`) |
| `actionSelector` | sim, com `leak` | — | Seletor CSS do elemento clicado a cada ação (teste `leak`) |
| `leakThresholdMB` | não | `0.1` | Número maior que 0 e até 1000: limite de MB retidos por ação (teste `leak`) |
| `requireLogin` | não | `false` | `true` abre uma janela para você fazer login antes dos testes |
| `loginUrlPattern` | não | — | Texto de até 200 caracteres que aparece na URL da tela de login (ex.: `/login`); ajuda a detectar sessão expirada |

### Teste de vazamento

O teste abre a página uma vez e clica em `actionSelector` repetidas vezes, sem recarregar. Depois de cada clique, força a coleta de lixo e lê o heap. O resultado fica em `results.leak`: `samples`, a inclinação `slopeMBPerIteration` (MB retidos por ação) e `verdict` (`suspect` quando a inclinação passa de `leakThresholdMB`, senão `ok`).

```bash
curl -s -X POST http://localhost:3000/api/runs -H "content-type: application/json" -d '{"url":"https://example.com","scenarios":["leak"],"actionSelector":"p","leakIterations":3}'
```

Escolha uma ação que devolva a página ao mesmo estado (abrir e fechar algo, alternar um estado); uma ação que só acumula conteúdo gera falso positivo.

**Como calibrar o limite:** rode o teste numa versão da aplicação considerada saudável (a linha de base), anote a `slopeMBPerIteration` e use 10 vezes esse valor como `leakThresholdMB`, com piso de 0,1.

### Login sob demanda

Com `"requireLogin": true`, antes dos testes abre uma janela do Chromium na URL e a execução fica em `waiting_login`. Faça o login nessa janela e confirme (troque `<id>`):

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/api/runs/<id>/continue
```

A rota responde `204` quando aceita, `409` se a execução não está aguardando login e `404` se o id não existe. A janela fecha, a sessão (cookies e armazenamento local) é salva em `backend/data/sessions/<host>.json` e passa a ser usada automaticamente nas próximas execuções do mesmo host, mesmo sem `requireLogin`. A espera tem limite de 10 minutos; fechar a janela antes de confirmar faz a execução falhar.

- O login **exige ambiente gráfico** (no WSL2, o WSLg).
- **`backend/data/sessions/` contém cookies de autenticação.** Não copie nem compartilhe esses arquivos e use **só contas de teste**. O Sondagem nunca recebe nem digita senhas: o login é sempre feito por você na janela.

### Sessão expirada

Em execuções que usam sessão (com `requireLogin` ou com sessão salva para o host), o Sondagem verifica depois de cada navegação e depois de cada ação do vazamento se caiu na tela de login. Há duas verificações: a URL contém `loginUrlPattern` (sem diferenciar maiúsculas) ou existe um campo de senha visível na página. Execuções sem sessão não são verificadas, para que uma página pública com campo de senha possa ser medida.

Ao detectar, a medição em curso é descartada, a execução volta a `waiting_login` e a janela de login abre de novo. Depois da confirmação, a sessão nova é salva e a medição é repetida; o teste de vazamento recomeça da primeira ação. São permitidas no máximo 2 reautenticações por execução. Se a página continuar pedindo login, ou se a janela for fechada ou o tempo esgotar, a execução termina em `failed` com um erro que começa com "Sessão expirada".

### Cancelar uma execução

Pela tela, use o botão "Cancelar" do painel (aparece enquanto a execução está na fila, executando ou aguardando login). Pela API (troque `<id>`):

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/api/runs/<id>/cancel
```

Responde `202` quando a execução estava ativa, `409` se ela já terminou e `404` se o id não existe. A execução termina em `cancelled`; as medições feitas antes ficam salvas e o teste interrompido recebe `partial: true` ("Resultado parcial" na tela). Cancelar durante o login fecha a janela e não mexe na sessão salva.

### Comparar duas execuções

Pela tela: no histórico, marque duas execuções concluídas da mesma URL e clique em "Comparar". A mais antiga é A (antes) e a mais recente é B (depois). O painel mostra as medianas lado a lado com a variação percentual, as inclinações do vazamento e sua diferença, os dois gráficos de heap sobrepostos na mesma escala e um aviso para cada diferença de configuração.

Pela API (troque `<idA>` e `<idB>`):

```bash
curl -s "http://localhost:3000/api/runs/compare?a=<idA>&b=<idB>"
```

Responde `200` com `a`, `b`, `diff` e `warnings`; `400` quando falta `a` ou `b`, quando os ids são iguais ou quando as URLs são diferentes; `404` se algum id não existe; e `409` se alguma das execuções não está em `done`.

## Home broker

### Todos os cenários

| Id | Nome | Tipo |
| --- | --- | --- |
| `load` | Carregamento | Página web |
| `leak` | Vazamento de memória | Página web |
| `broker-startup` | Inicialização | Home broker — observação |
| `broker-saved-session` | Sessão salva | Home broker — observação |
| `broker-streaming` | Streaming de cotações | Home broker — observação |
| `broker-book` | Livro de ofertas e negócios | Home broker — observação |
| `broker-ticker-switch` | Troca de ativos | Home broker — interação |
| `broker-chart-interval` | Troca de intervalo do gráfico | Home broker — interação |
| `broker-search` | Busca de ativo | Home broker — interação |
| `broker-favorites` | Lista de favoritos | Home broker — interação |
| `broker-navigation` | Navegação entre telas | Home broker — interação |
| `broker-details` | Abrir e fechar detalhes | Home broker — interação |
| `broker-big-list` | Lista grande | Home broker — interação |
| `broker-sort-filter` | Ordenação e filtro | Home broker — interação |
| `broker-network-drop` | Queda e volta da rede | Home broker — interação |
| `broker-resize` | Redimensionamento | Home broker — interação |

### Cenários de observação

Quatro cenários observam a página de um home broker **sem clicar em nada**:

| Cenário | Id | O que mede |
| --- | --- | --- |
| Inicialização | `broker-startup` | Tempo até a primeira cotação e até a primeira mensagem de WebSocket, TTFB, FCP e DOMContentLoaded, com `repeats` aberturas a frio (mediana) |
| Sessão salva | `broker-saved-session` | Tempo até a tela ficar utilizável já autenticado (exige sessão salva; nenhuma senha é digitada) |
| Streaming de cotações | `broker-streaming` | Atualizações do preço, latência entre a mensagem de WebSocket e a mudança na tela (mediana, p95, máxima), tarefas longas, quadros perdidos, crescimento do heap e variação de nós DOM |
| Livro de ofertas e negócios | `broker-book` | Ritmo de atualização do livro e dos negócios, tarefas longas, quadros perdidos e crescimento de linhas |

Na tela, marque os cenários na seção "Home broker" do formulário; os campos aparecem conforme os cenários marcados. Cada resultado mostra um resumo (métrica, valor e unidade), a tabela de medições quando houver e um gráfico por série.

### Campos do objeto `broker`

| Campo | Usado por | Padrão | Regra |
| --- | --- | --- | --- |
| `priceSelector` | startup, sessão salva, streaming (obrigatório) | — | Seletor CSS do elemento de preço |
| `wsUrlFilter` | startup, streaming | — | Só conta WebSockets cuja URL contém este texto |
| `readySelector` | sessão salva | `priceSelector` | Elemento que indica a tela pronta |
| `bookSelector` | livro (obrigatório) | — | Seletor do livro de ofertas |
| `tradesSelector` | livro | — | Seletor da lista de negócios |
| `rowSelector` | livro | `tr` | Seletor de linha dentro do livro e dos negócios |
| `observeSeconds` | streaming, livro | `120` | Inteiro de 10 a 300 (recomendado: 120 a 300) |
| `sampleIntervalSeconds` | streaming, livro | `10` | Inteiro de 2 a 60: intervalo entre amostras de memória |
| `firstQuoteTimeoutSeconds` | todos | `30` | Inteiro de 5 a 120: espera pela primeira cotação ou pelo elemento |
| `repeats` | startup, sessão salva | `3` | Inteiro de 1 a 10 |
| `captureTrace` | streaming | `false` | `true` detalha as tarefas longas por tipo (JavaScript, layout, pintura, coleta de lixo) com um trace de até 30 s, mantido só em memória |

Exemplo com o simulador no ar (observação de 10 s):

```bash
curl -s -X POST http://localhost:3000/api/runs -H "content-type: application/json" -d '{"url":"http://localhost:4300/","scenarios":["broker-streaming"],"broker":{"priceSelector":"#preco","observeSeconds":10,"sampleIntervalSeconds":2}}'
```

### Cenários de interação

Dez cenários interagem com a página — cliques, digitação, rolagem, rede e tamanho da janela. O tempo de uma interação é medido **dentro da página**, do evento de entrada (clique ou tecla) até a primeira mudança na área indicada (alteração no DOM ou desenho em `canvas`), mais dois quadros de animação; sem mudança em 10 s, o valor fica vazio e o log avisa. Se nenhuma interação responder, a execução falha citando o seletor.

Os sete cenários **repetitivos** (troca de ativos, intervalo, busca, favoritos, navegação, detalhes, ordenação e filtro) também medem heap e nós DOM a cada repetição e dão o veredito de vazamento ("Suspeita de vazamento" quando a inclinação do heap passa de `leakThresholdMB`, padrão 0,1 MB por repetição). Todos aceitam `iterations` (3 a 50, padrão 10) e `leakThresholdMB`.

| Cenário | O que mede | Campos (`*` = obrigatório) |
| --- | --- | --- |
| `broker-ticker-switch` | Tempo até o gráfico ser redesenhado ao trocar de ativo | `tickerSelector`* (pelo menos 2 elementos), `chartSelector`*, `symbolSelector` (só conta o redesenho depois que o código do ativo muda) |
| `broker-chart-interval` | Tempo de redesenho do gráfico ao trocar de intervalo | `intervalSelectors`* (2 a 8), `chartSelector`* |
| `broker-search` | Atraso entre cada tecla e a atualização das sugestões | `searchInputSelector`*, `searchQuery`* (até 20 caracteres), `suggestionsSelector`*, `suggestionItemSelector` (clica na primeira sugestão) |
| `broker-favorites` | Tempo para adicionar e remover um favorito | `favoriteAddSelector`*, `favoriteRemoveSelector`*, `favoritesListSelector` (padrão `body`) |
| `broker-navigation` | Tempo até a área de conteúdo mudar ao trocar de tela | `screenSelectors`* (2 a 8), `contentSelector`* |
| `broker-details` | Tempo para abrir e fechar um painel de detalhes | `detailsOpenSelector`*, `detailsCloseSelector`*, `detailsSelector`* |
| `broker-big-list` | Quadros perdidos, tarefas longas, linhas e memória ao rolar uma lista | `listSelector`*, `rowSelector` (padrão `tr`), `scrollSteps` (5 a 200, padrão 30), `scrollStepPx` (100 a 5000, padrão 600) |
| `broker-sort-filter` | Tempo até a tabela ser atualizada ao ordenar e filtrar | `sortSelectors`* (1 a 8), `tableSelector`*, `filterInputSelector`, `filterText` (até 50 caracteres) |
| `broker-network-drop` | Tempo de reconexão e tempo sem dados após derrubar a rede | `priceSelector`*, `wsUrlFilter`, `offlineSeconds` (2 a 30, padrão 5), `errorSelector`, `repeats` |
| `broker-resize` | Tempo de reflow e quadros perdidos ao mudar o tamanho da janela | `viewports` (2 a 6 no formato `1366x768`; padrão `1366x768` e `768x1024`) |

Listas (`intervalSelectors`, `screenSelectors`, `sortSelectors`, `viewports`) vão como lista JSON na API; na tela, **uma linha por item** (seletores podem conter vírgula). `broker-network-drop` não falha quando a aplicação não reconecta: isso é um achado, registrado em "Recuperações".

Exemplo com o simulador no ar (quatro trocas de ativo):

```bash
curl -s -X POST http://localhost:3000/api/runs -H "content-type: application/json" -d '{"url":"http://localhost:4300/","scenarios":["broker-ticker-switch"],"broker":{"tickerSelector":".ticker","chartSelector":"#grafico","symbolSelector":"#ativo","iterations":4}}'
```

#### Clique seguro

Antes de clicar, o Sondagem **recusa** o elemento (e a execução falha citando o seletor) quando o texto, o rótulo (`aria-label`) ou o título dele contém uma destas palavras: comprar, vender, enviar ordem, confirmar ordem, transferir, sacar, resgatar, cadastrar, alterar senha, trocar senha, buy, sell — ou quando o elemento está num formulário com campo de senha. O Sondagem também **nunca digita** em campo de senha. Não há opção para desligar essas travas; elas são uma segunda barreira, além do bloqueio de escrita.

**Favoritos:** se a aplicação grava favoritos no servidor (POST/PUT/DELETE), o bloqueio de escrita barra a chamada e a tela pode não refletir a mudança. Incluir o endereço em `allowWriteUrlPatterns` é decisão sua — e altera dados da conta de teste.

### Somente leitura

Com algum cenário de home broker, o navegador dos testes **bloqueia toda requisição HTTP que não seja GET, HEAD ou OPTIONS** (`blockWrites`, padrão `true` com home broker e `false` sem). A execução guarda em `blockedWrites` quantas foram bloqueadas e até 50 delas (método e URL sem parâmetros); o log avisa na primeira e o painel mostra a lista.

- `allowWriteUrlPatterns`: lista de até 20 textos; uma escrita passa se a URL contiver algum deles. Na tela, é o campo "Exceções", separado por vírgulas.
- **Aplicações que usam POST para ler dados** (GraphQL, renovação de token) ficam sem dados com o bloqueio ligado. Use a lista do painel para descobrir o que liberar e informe o padrão **mais específico possível** (ex.: `/graphql`, nunca `/api`).
- Com o bloqueio ligado o cache HTTP do contexto fica desligado; tempos de rede com e sem bloqueio não são comparáveis.
- A janela de login não passa pelo bloqueio: o login é feito normalmente.
- Resultados, logs e arquivos guardam só números, rótulos, seletores informados e URLs sem parâmetros. Nenhum texto da página (saldo, posições, CPF), conteúdo de mensagens, captura de tela ou trace é gravado.

### Simulador

Para testar fora do horário de pregão ou sem um home broker real:

```bash
npm run sim -w extension
```

Sobe em `http://localhost:4300` uma página fictícia com preço (`#preco`), livro (`#book`) e negócios (`#negocios`), alimentada por WebSocket em `/feed` (10 mensagens por segundo) e um canal `/chat`. Opções na URL: `?travar=1` (trava 80 ms a cada 2 s), `?atraso=50` (atrasa a atualização da tela em 50 ms), `?vazar=1` (retém memória a cada mensagem) e `?semLimite=1` (a lista de negócios cresce sem parar). `/privado` exige o login simulado em `/entrar`.

Para os cenários de interação, a página também tem lista de ativos (`.ticker`), código do ativo (`#ativo`), gráfico em canvas (`#grafico`), intervalos (`.intervalo`), busca (`#busca`, `#sugestoes`, `.sugestao`), favoritos (`#fav-add`, `#fav-rem`, `#favoritos`), menu (`.menu-item`, `#conteudo`), painel de detalhes (`#abrir-detalhe`, `#detalhe`, `#fechar-detalhe`), lista de 5000 linhas (`#lista-grande`), tabela ordenável (`.ordenar`, `#tabela`, `#filtro`) e aviso de conexão (`#erro-conexao`). Opções: `?vazarTroca=1` (retém ~1 MB por troca de ativo) e `?semReconexao=1` (o feed não reconecta depois de cair).

### Recomendações

- Para medir quadros perdidos com fidelidade, rode com o navegador visível: `SONDAGEM_HEADLESS=false npm run dev`. Sem interface, a taxa de quadros pode não refletir a tela real.
- Os números servem para comparar execuções entre si: a instrumentação acrescenta um custo pequeno e constante à página.

## Como implementar uma fase

Com o OpenSpec instalado e o Claude Code aberto na raiz do repositório:

```bash
/opsx:apply fase-1-fundacao-monorepo-api
```

Ao concluir todas as tarefas da fase, arquive-a com `/opsx:archive` antes de iniciar a próxima.

## Limitações conhecidas

1. O limite de vazamento é uma heurística e deve ser calibrado com a linha de base de cada aplicação.
2. O carregamento a frio não representa um usuário que volta à página.
3. Os seletores CSS dependem da interface medida; se ela mudar, precisam ser atualizados.
4. Fora do horário de pregão não há cotações; os cenários de home broker precisam do simulador ou de horário de mercado.
5. A latência de atualização só é medida quando as cotações chegam por WebSocket; com SSE ou consultas periódicas, só as atualizações da tela são contadas.
6. Mensagens enviadas pela página por WebSocket não são bloqueadas (a página precisa assinar as cotações); os cenários nunca clicam em ações da conta.
7. WebSockets abertos em Web Workers e páginas dentro de iframes não são instrumentados.
8. As listas internas da instrumentação guardam até 20 000 itens; acima de cerca de 66 atualizações por segundo durante 5 minutos, as contagens saturam.
9. Na troca de intervalo (e na troca de ativo sem `symbolSelector`), com streaming ativo o "redesenho após o clique" pode ser só mais um tick do gráfico; os tempos podem ficar subestimados.
10. Gráficos desenhados em `OffscreenCanvas` ou num Web Worker não são detectados; a medição fica vazia.
11. Na queda de rede, os WebSockets são fechados de forma limpa; aplicações que só reconectam após fechamento anormal aparecem com menos recuperações.
12. Cliques e teclas são sintéticos, mais rápidos e regulares que os de uma pessoa: os números servem para comparar execuções, não como experiência absoluta. `page.setViewportSize` muda o tamanho de uma vez, diferente de arrastar a borda da janela.

## Licença

Copyright (C) 2026 steglich

Este programa é software livre: você pode redistribuí-lo e/ou modificá-lo sob os termos da **GNU Affero General Public License, versão 3**, conforme publicada pela Free Software Foundation.

Este programa é distribuído na esperança de que seja útil, mas SEM NENHUMA GARANTIA; sem sequer a garantia implícita de COMERCIALIZAÇÃO ou ADEQUAÇÃO A UM PROPÓSITO ESPECÍFICO. Veja o arquivo [LICENSE](LICENSE) para o texto completo.

Pela AGPL, quem oferecer uma versão modificada deste programa como serviço em rede também precisa disponibilizar o código-fonte correspondente aos usuários desse serviço.
