# Sondagem — documentação de construção

Nov 14, 2026 · @Marlon

## Visão geral

O Sondagem mede a performance de páginas web e detecta vazamentos de memória. Você informa a URL, escolhe os testes e acompanha o progresso e os resultados numa interface.

O fluxo principal tem quatro etapas:

1. Você informa a URL e marca os testes desejados.
2. Se a página exige login, um navegador visível abre e você entra manualmente.
3. O sistema executa os testes com Playwright e mostra o progresso atualizado a cada segundo.
4. Os resultados ficam no painel e são salvos para consulta posterior.

## Pré-requisitos

Você precisa de Node.js 20 ou superior, com npm incluído. O monorepo usa workspaces do npm e o Turborepo, que o próprio npm instala. Confira com `node -v` antes de começar.

| Ferramenta | Para quê | Versão sugerida |
| --- | --- | --- |
| Node.js e npm | Rodar o backend e o build do Angular | 20 LTS |
| Angular CLI | Criar e servir o frontend | 18 |
| Playwright | Controlar o Chromium nos testes | 1.47 ou superior |
| Chromium do Playwright | Navegador usado nos testes | Instalado pelo próprio Playwright |

Conhecimentos úteis: TypeScript básico para o Angular, JavaScript assíncrono (async/await) e noções de HTTP.

Tenha também uma conta de teste para cada sistema que exija login. Não use contas pessoais ou de clientes.

## Arquitetura e estrutura de pastas

O projeto tem duas partes independentes que se comunicam por HTTP. O backend executa os testes e o frontend mostra os resultados.

```
sondagem/
├── backend/
│   ├── package.json
│   ├── server.js     rotas da API e transmissão de eventos
│   ├── runner.js     execução dos testes com Playwright
│   └── data/         execuções e sessões salvas (criada automaticamente)
└── frontend/
    └── src/app/
        ├── api.service.ts      chamadas HTTP e consulta periódica da execução
        ├── app.component.ts    formulário, painel e histórico
        ├── app.component.css   estilos
        └── app.config.ts       configuração do Angular
```

Responsabilidades:

- **server.js** recebe as requisições, valida a URL e repassa o trabalho ao runner.
- **runner.js** concentra toda a lógica de navegador, medição e persistência.
- **api.service.ts** é o único lugar do frontend que conhece o endereço da API.
- **app.component.ts** guarda o estado da tela e reage aos eventos recebidos.

## Monorepo com Turborepo

O Turborepo organiza backend e frontend em um único repositório. Ele roda as tarefas de cada pacote na ordem certa, em paralelo quando possível, e reaproveita resultados já calculados. Ele organiza o trabalho de desenvolvimento, mas não testa performance nem protege o sistema.

A raiz do projeto ganha três arquivos:

- `package.json`: declara os workspaces `backend` e `frontend` e os scripts `dev`, `build` e `check`, que chamam o Turbo.
- `turbo.json`: define as tarefas. `dev` não usa cache e fica ativa. `build` roda primeiro as dependências `^build` e guarda `dist/` e `.angular/cache/` em cache.
- `.gitignore`: ignora `node_modules`, `.turbo`, `.angular`, `dist` e `backend/data`.

Cada pacote tem seus próprios scripts:

| Pacote | `dev` | `check` | `build` |
| --- | --- | --- | --- |
| backend | `node --watch server.js` | Sintaxe de `server.js` e `runner.js` | Igual ao `check` |
| frontend | `ng serve` | `ng build` | `ng build` |

### Antes de começar

O frontend precisa da estrutura do Angular CLI: `angular.json`, `tsconfig.json`, `src/main.ts` e `src/index.html`. Gere o projeto com `ng new` em uma pasta temporária, copie esses arquivos para `frontend/` e mantenha o `package.json` do monorepo. Depois copie os arquivos de `frontend/src/app/`.

### Passo a passo

1. Na raiz, rode `npm install`. Isso instala o Turbo e as dependências dos dois pacotes.
2. Dentro de `backend/`, instale o navegador do Playwright: `npx playwright install --with-deps chromium`.
3. Na raiz, rode `npm run check` para validar tudo antes de subir.
4. Na raiz, rode `npm run dev`. O Turbo sobe a API e o Angular em paralelo.
5. Para gerar o build do frontend, rode `npm run build`.

### Pontos de atenção

- Rode o `npm install` sempre na raiz. Rodá-lo dentro de `backend/` ou `frontend/` gera lockfiles separados.
- O `build` do backend não gera artefatos. Ele só valida a sintaxe, e o Turbo o trata como verificação.
- Se a API ou o Angular precisarem de outra porta, ajuste o script do pacote correspondente.

## Backend

A pasta `backend` tem três arquivos: `package.json` com o campo `type` definido como `module`, `server.js` e `runner.js`.

Instale e suba o servidor:

```bash
npm install
npx playwright install --with-deps chromium
npm start
```

No Linux, o `--with-deps` instala as bibliotecas do sistema que o Chromium precisa. Sem ele, o navegador pode não abrir.

O `server.js` faz três coisas:

1. Libera o frontend com CORS para `http://localhost:4200`.
2. Valida cada requisição antes de criar uma execução: URL http ou https, pelo menos um teste escolhido, seletor de ação obrigatório quando o vazamento está marcado, repetições do carregamento de 1 a 10 e ações do vazamento de 3 a 50.
3. Expõe as rotas descritas em Contrato da API.

O `runner.js` faz o restante. Ele guarda as execuções em memória e em `data/runs/`, controla o login, executa as medições e calcula as medianas e a inclinação do vazamento.

## Login sob demanda

Quando a execução marca “exige login”, a função `loginGate` abre um Chromium visível. Ele é separado do navegador que roda os testes. O fluxo tem cinco passos:

1. Abrir a URL com `waitUntil: 'domcontentloaded'`.
2. Mudar o status para `waiting_login` e pedir ao usuário que faça login.
3. Esperar a confirmação, que chega por `POST /api/runs/:id/continue`.
4. Salvar a sessão com `context.storageState({ path })` em `data/sessions/<host>.json`.
5. Fechar esse navegador. Os testes seguem em modo sem interface, usando o arquivo salvo.

A espera é uma promessa guardada em um mapa, indexada pelo id da execução. A rota de continuar apenas resolve essa promessa. A espera tem limite de 10 minutos e falha se a janela de login for fechada antes da confirmação.

Sessões expiram. Se uma execução medir a tela de login, marque “exige login” de novo.

## Métricas e teste de vazamento

### Carregamento

Cada medição usa um contexto novo, ou seja, cache vazio. O resultado mostrado é a mediana das medições.

| Métrica | Origem | O que indica |
| --- | --- | --- |
| TTFB | `navigation.responseStart` | Tempo até o primeiro byte do servidor |
| First Contentful Paint | entrada `first-contentful-paint` | Quando algo visível aparece na tela |
| DOMContentLoaded | `navigation.domContentLoadedEventEnd` | Quando o HTML foi processado |
| Load | `navigation.loadEventEnd` | Quando imagens e scripts terminaram |
| Heap JavaScript | CDP `JSHeapUsedSize` | Memória usada pelo JavaScript |
| Nós DOM | CDP `Nodes` | Tamanho da árvore de elementos |

### Vazamento de memória

O teste não recarrega a página entre as ações. Um recarregamento descarta todo o heap JavaScript e esconderia o vazamento. Por isso, o teste abre a página uma vez e repete a mesma ação na mesma página. Em cada repetição:

1. Clicar no seletor CSS informado.
2. Esperar 800 ms.
3. Chamar `HeapProfiler.collectGarbage` para deixar só a memória que continua retida.
4. Ler `JSHeapUsedSize`.

A ação precisa deixar a página no mesmo estado a cada vez, como abrir e fechar um modal. Ao final, uma regressão linear do heap em função do número da ação dá a inclinação em MB por ação.

Depois de N ações, calcule a regressão linear do heap em função do número da ação. Se a inclinação passar do limite, o resultado é marcado como suspeito. O limite inicial de 0,1 MB por ação é uma heurística e deve ser calibrado com a linha de base de cada aplicação.

## Contrato da API

Todas as rotas ficam em `/api`. Esta versão não usa SSE: o frontend consulta a execução a cada segundo.

| Método e rota | Entrada | Resposta | Função |
| --- | --- | --- | --- |
| `POST /api/runs` | JSON com `url`, `requireLogin`, `scenarios` (`load` e/ou `leak`), `loadRepeats` (1 a 10), `leakIterations` (3 a 50), `actionSelector`, `leakThresholdMB` | 201 com a execução | Cria e inicia uma verificação |
| `GET /api/runs` | — | Lista de resumos: id, url, status, createdAt, scenarios | Histórico, mais recente primeiro |
| `GET /api/runs/:id` | — | Execução completa | Progresso e resultados |
| `POST /api/runs/:id/continue` | — | 204, ou 409 se não estiver aguardando login | Confirma o login feito pelo usuário |

Erros de validação retornam 400 com um campo `error` em texto.

A execução tem os campos `id`, `createdAt`, `url`, `requireLogin`, `scenarios`, `status`, `error`, `logs` (com `at`, `level` e `message`) e `results`.

Os status são `queued`, `running`, `waiting_login`, `done` e `failed`.

Em `results.load`, há `samples` (uma entrada por medição) e `median`. Em `results.leak`, há `actionSelector`, `samples` (com `iteration` e `heapMB`), `slopeMBPerIteration`, `thresholdMB` e `verdict`.

## Frontend Angular

Crie o projeto em modo standalone, sem roteamento:

```bash
npx @angular/cli@18 new sondagem-ui --standalone --routing=false --style=css --skip-git
```

Depois, implemente nesta ordem:

1. **api.service.ts:** interfaces dos dados e a classe `ApiService`, com `listRuns`, `getRun`, `createRun` e `continueRun`, usando `HttpClient`. É o único lugar que conhece o endereço da API.
2. **app.component.ts:** estado em signals (`history`, `current`, `error`) e o formulário em um objeto `form`, ligado por `ngModel`.
3. **Acompanhamento:** ao criar uma execução, use `timer(0, 1000)`, `switchMap` para chamar `getRun` e `takeWhile(..., true)` para parar quando o status for `done` ou `failed`. No fim, recarregue o histórico.
4. **Painel:** badge de status, log, tabelas das medições e um gráfico SVG com `polyline`. Os pontos são calculados a partir do menor e do maior valor de heap.
5. **Login:** quando o status for `waiting_login`, mostre o botão “Já fiz login, continuar”, que chama `continueRun`.

Use a sintaxe de controle `@if` e `@for` no template. Ela é a atual no Angular 18.

## Como testar

Valide cada parte antes de juntar tudo:

- [ ] Backend no ar, e `GET /api/runs` retorna `[]`.
- [ ] `POST /api/runs` sem testes escolhidos retorna 400.
- [ ] Carregamento em uma página pública: status `done` e mediana preenchida.
- [ ] Linha de base de vazamento: na própria aplicação, escolha uma ação que abre e fecha uma tela sem reter dados, como trocar de aba, e rode 10 ações. A inclinação medida é o ruído normal da aplicação.
- [ ] Limite: use 10 vezes a inclinação da linha de base, com piso de 0,1 MB por ação, e informe o valor em “Limite (MB por ação)”.
- [ ] Ferramenta: uma página local com um botão que retém cerca de 1 MB por clique, por exemplo `window.__leak.push(new Array(256*1024).fill(1))`, deve dar “suspeita de vazamento” em 6 ações. Uma página que descarta a memória deve dar “sem crescimento relevante”.
- [ ] Login: uma página que exige login abre a janela visível. Ao confirmar, a execução segue e `backend/data/sessions/` recebe um arquivo.
- [ ] Sessão salva: sem marcar login, a mesma página protegida é medida.
- [ ] Janela de login fechada antes da confirmação: a execução falha com a mensagem correspondente.
- [ ] Frontend: o histórico aparece e o progresso atualiza a cada segundo.

Para calibrar o limite, use a linha de base da própria aplicação e informe o valor em “Limite (MB por ação)” no formulário. O padrão é 0,1 MB por ação. Esse piso vem de uma medição com uma página simples, sem retenção: a inclinação ficou em 0,009 MB por ação em três rodadas, ou seja, 0,1 MB é mais de dez vezes esse ruído.

## Foco: renderização de informações em home broker

O alvo é a experiência de quem acompanha cotações, gráficos e tabelas. Ordens e serviços de conta ficam fora do escopo, e o sistema não envia requisições de escrita. Saldo, posições, CPF e outros dados de cliente não são gravados nos resultados.

### O que medir

| Métrica | Como medir | Por que importa |
| --- | --- | --- |
| Tempo até a primeira cotação | Do início da navegação até a primeira atualização do elemento de preço | Mostra quanto o usuário espera para ver dados |
| Latência de atualização | Chegada da mensagem do WebSocket até a mudança no DOM do elemento de preço | Mostra o atraso entre o mercado e a tela |
| Tarefas longas | `PerformanceObserver` com tipo `longtask` (acima de 50 ms) | Tarefas longas travam a interface |
| Quadros perdidos | Amostragem com `requestAnimationFrame`, contando intervalos acima de 33 ms | Mostra travamento visual durante o streaming |
| Tempo de troca de ativo | Do clique no ticker até o gráfico ser pintado | Mostra a responsividade na navegação |
| Crescimento de memória | Heap após coleta de lixo em intervalos durante o streaming | Detecta vazamento em sessões longas |
| Crescimento do DOM | Número de nós e de linhas das tabelas ao longo do tempo | Listas que nunca são limitadas degradam a tela |
| Reconexão | Tempo entre a queda do WebSocket e a volta dos dados | Mostra se o usuário fica com dados desatualizados |

### Como instrumentar

- Antes de abrir a página, use `page.addInitScript` para envolver a classe `WebSocket` e registrar o horário de cada mensagem. Isso precisa acontecer antes do carregamento da aplicação.
- Use um `MutationObserver` no elemento de preço para registrar o horário de cada atualização visual. A diferença entre esse horário e o da mensagem é a latência de renderização.
- Use o `Tracing` do CDP para capturar um trace da janela de observação e analisar as tarefas longas em detalhe.

### Cenários

1. **Inicialização:** abre a página, espera a primeira cotação e registra os tempos.
2. **Sessão salva:** abre a página já autenticada e mede até a tela principal ficar utilizável. A senha não é digitada durante a medição.
3. **Streaming:** observa as cotações por 2 a 5 minutos e registra latência, tarefas longas, quadros perdidos e memória.
4. **Troca de ativos:** clica em N tickers em sequência e mede o tempo até o gráfico ser pintado. Esse cenário também serve para o teste de vazamento.
5. **Troca de intervalo do gráfico:** alterna entre intervalos, como 1 minuto, 5 minutos e diário, e mede o tempo de redesenho e o crescimento de memória.
6. **Busca de ativo:** digita um código no campo de busca, espera as sugestões e seleciona uma. Mede o atraso entre a tecla pressionada e a lista atualizada.
7. **Lista de favoritos:** adiciona e remove ativos N vezes, medindo o crescimento de memória e de nós do DOM.
8. **Livro de ofertas e negócios:** observa a atualização dos níveis de preço e dos negócios por 2 a 5 minutos, registrando tarefas longas e quadros perdidos.
9. **Navegação entre telas:** abre e fecha as telas de consulta do menu, como cotações, notícias e carteira em modo de visualização. Mede o tempo de troca e o vazamento.
10. **Abrir e fechar detalhes:** abre o painel de detalhes de um ativo ou um modal, fecha e repete N vezes. É o teste clássico de vazamento de interface.
11. **Lista grande:** rola uma tabela com muitas linhas e mede quadros perdidos e crescimento do DOM.
12. **Ordenação e filtro:** aplica ordenação por coluna e filtros e mede o tempo até a tabela ser atualizada.
13. **Queda e volta da rede:** simula a perda de conexão por alguns segundos com CDP, restaura a rede e mede o tempo até os dados voltarem. Registra também se aparece algum erro na tela.
14. **Redimensionamento:** troca o tamanho da janela, por exemplo de desktop para tablet, e mede o tempo de reflow e os quadros perdidos.

Ficam fora de todos os cenários as ações que enviam dados ou mudam o estado da conta, como ordens, transferências, saques, cadastros e alteração de senha. Requisições de escrita são bloqueadas por padrão. Cada cenário registra apenas métricas, nunca conteúdo financeiro.

### Configuração necessária

- Seletor do elemento de preço, para medir a latência de atualização.
- Seletor do container do gráfico, para medir a troca de ativo.
- Seletor do ticker que será clicado nos cenários de troca.
- URL do WebSocket, se a aplicação usar um, para filtrar as mensagens de cotação.

### Limitações desse escopo

- Fora do horário de pregão não há mensagens de cotação. Os cenários de streaming precisam de um ambiente com feed simulado ou de horário de mercado.
- Se a aplicação usar outro canal, como SSE ou polling, a latência só é medida pelo DOM.
- A medição de latência depende do seletor. Se a interface mudar, o seletor precisa ser atualizado.

## Recursos planejados

Estes três recursos fazem parte da próxima versão. O sistema sempre roda com interface gráfica, então a janela visível do login também serve para a reautenticação.

### Cancelamento de execução

Uma execução pode ser cancelada enquanto estiver em `queued`, `running` ou `waiting_login`.

- Nova rota: `POST /api/runs/:id/cancel`. Responde 202 se a execução estiver ativa e 409 se já tiver terminado.
- Cada execução recebe um `AbortController`. O sinal é verificado entre as medições e entre as ações do vazamento, e também interrompe a espera de 800 ms e a espera pelo login.
- Se o cancelamento acontecer durante o login, a janela é fechada e a sessão anterior é mantida.
- O status final é `cancelled`. As medições já feitas são salvas como resultado parcial.
- No painel, o botão “Cancelar” aparece enquanto a execução está ativa.

### Detecção de sessão expirada

A sessão expira quando a página redireciona para a tela de login no meio da medição. Duas verificações são feitas após cada navegação:

1. A URL final casa com um padrão de login configurável, como `/login` ou `/signin`.
2. Existe um campo de senha visível na página (`input[type=password]`).

Se qualquer uma das verificações for positiva, a medição é descartada e o runner:

1. Muda o status para `waiting_login` e reaproveita o fluxo de login sob demanda.
2. Abre a janela visível e espera a confirmação.
3. Salva a nova sessão e repete a medição que falhou.

Se a reautenticação for cancelada ou esgotar o tempo, a execução termina com status `failed` e a mensagem “sessão expirada”.

Novo campo no formulário: “Padrão de URL de login”, opcional, como `/login`. Sem ele, vale apenas a verificação do campo de senha.

### Comparação entre execuções

Permite comparar duas execuções da mesma URL, por exemplo antes e depois de uma mudança.

- Nova rota: `GET /api/runs/compare?a=<id>&b=<id>`. Retorna as duas execuções lado a lado e as diferenças.
- Diferenças calculadas: variação percentual das medianas de carregamento e diferença da inclinação do vazamento, em MB por ação.
- Se a configuração for diferente, como número de repetições, ações, seletor ou limite, a comparação continua, mas o painel mostra um aviso.
- No histórico, o usuário marca duas execuções e clica em “Comparar”. O painel mostra as duas tabelas e os dois gráficos de heap sobrepostos.

### Como validar

- [ ] Cancelar uma execução em `running` encerra a medição e fecha o navegador.
- [ ] Cancelar durante o login fecha a janela e mantém a sessão anterior.
- [ ] Uma URL que redireciona para `/login` no meio do teste dispara a reautenticação.
- [ ] Comparar duas execuções com a mesma configuração não mostra aviso.
- [ ] Comparar duas execuções com limites diferentes mostra o aviso.

## Limitações e próximos passos

Limitações desta versão:

1. O limite de vazamento é uma heurística e deve ser calibrado com a linha de base de cada aplicação.
2. O carregamento a frio não representa um usuário que volta à página.
3. Os seletores CSS dependem da interface. Se ela mudar, precisam ser atualizados.

Próximos passos, nesta ordem:

- Os recursos planejados acima são a próxima etapa.
