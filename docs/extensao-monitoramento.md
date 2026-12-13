# Monitoramento por extensão do Chrome — documentação de implementação

Este documento descreve como implementar o monitoramento do Sondagem com:

- uma **extensão do Chrome**, que roda no navegador do usuário, liga a coleta, envia medições e desconecta;
- um **aplicativo desktop em Tauri (Rust)**, que recebe as medições, processa, grava, gera o relatório e mostra tudo na interface.

A interface é o **Angular** atual, carregado dentro do WebView do Tauri. O Node.js e o Express saem do projeto. O Playwright também sai.

O usuário faz todas as ações manualmente (cliques, login, navegação). O Sondagem não clica, não digita e não navega sozinho. Ele coleta, organiza e gera o relatório de problemas.

Este documento é o contrato de implementação. Onde houver decisão em aberto, ela aparece na [seção 14](#14-decisões-em-aberto), com um padrão sugerido.

---

## Índice

1. [Objetivo e escopo](#1-objetivo-e-escopo)
2. [Princípios](#2-princípios)
3. [Arquitetura](#3-arquitetura)
4. [Pré-requisitos e ambiente](#4-pré-requisitos-e-ambiente)
5. [Estrutura do repositório](#5-estrutura-do-repositório)
6. [Extensão: manifest e arquivos](#6-extensão-manifest-e-arquivos)
7. [Extensão: service worker e ciclo da conexão](#7-extensão-service-worker-e-ciclo-da-conexão)
8. [Extensão: instrumentação da página](#8-extensão-instrumentação-da-página)
9. [Extensão: popup e opções](#9-extensão-popup-e-opções)
10. [Protocolo entre extensão e aplicativo](#10-protocolo-entre-extensão-e-aplicativo)
11. [Aplicativo Rust: servidor, processamento e relatório](#11-aplicativo-rust-servidor-processamento-e-relatório)
12. [Interface Angular no Tauri](#12-interface-angular-no-tauri)
13. [Privacidade e segurança](#13-privacidade-e-segurança)
14. [Decisões em aberto](#14-decisões-em-aberto)
15. [Plano de implementação por etapas](#15-plano-de-implementação-por-etapas)
16. [Testes e critérios de aceite](#16-testes-e-critérios-de-aceite)
17. [Riscos](#17-riscos)
18. [Reaproveitamento do código atual](#18-reaproveitamento-do-código-atual)
19. [Glossário](#19-glossário)

---

## 1. Objetivo e escopo

### Objetivo

Medir a performance e detectar problemas de uma página de home broker enquanto o usuário navega nela no próprio Chrome, sem Playwright, sem Node e sem abrir o Chrome com porta de depuração. Os resultados aparecem num aplicativo desktop.

### Dentro do escopo

- **Extensão**: conectar ao aplicativo, anexar ao CDP da aba, coletar métricas, enviar lotes e desconectar.
- **Aplicativo Tauri (Rust)**:
  - receber as conexões da extensão em `127.0.0.1`;
  - validar, gravar e processar os eventos;
  - gerar o relatório de problemas e a comparação entre sessões;
  - expor os dados à interface por comandos do Tauri e eventos em tempo real.
- **Interface Angular**, carregada no WebView do Tauri, para:
  - acompanhar a sessão em andamento;
  - listar sessões;
  - ver o relatório;
  - comparar duas sessões.
- Reaproveitar a instrumentação de [backend/instrumentation/page-script.js](../backend/instrumentation/page-script.js) e as funções de estatística, portadas para Rust.

### Fora do escopo

- Qualquer clique, digitação ou navegação automática.
- Envio de ordens, saques, transferências ou cadastros. A regra "só observa" continua valendo.
- Gravação de texto da página, saldo, posições, CPF ou cookies.
- Publicação na Chrome Web Store.
- Outros navegadores. O projeto é Chromium-only.
- Manutenção do runner com Playwright, da API Express e dos cenários automatizados. Eles saem do projeto na etapa final ([seção 15](#15-plano-de-implementação-por-etapas)).

---

## 2. Princípios

1. **Só observa.** Nenhum código da extensão chama `Input.dispatch*`, `Page.navigate` ou equivalente.
2. **Só números saem do navegador.** A extensão envia números, booleanos, nulos, rótulos definidos pelo usuário e identificadores. Nenhum texto da página é enviado.
3. **Conectar, enviar, desconectar.** A extensão mantém uma conexão apenas durante uma sessão de monitoramento. Ela não guarda dados, não calcula nada e não mostra relatório.
4. **O aplicativo é o centro.** Recebimento, validação, processamento, armazenamento e visualização ficam no Tauri.
5. **Ligado pelo usuário.** A coleta começa quando o usuário clica em "Iniciar" e termina em "Parar", no fechamento da aba ou no fechamento do aplicativo.
6. **Visível.** A barra "esta extensão está depurando esta aba" do Chrome aparece durante a coleta. Não é para ser escondida.
7. **Local.** Tudo acontece na máquina do usuário. O aplicativo escuta só em `127.0.0.1`.

---

## 3. Arquitetura

```
┌────────────────────────── Chrome do usuário ───────────────────────────┐
│                                                                        │
│  Aba do home broker                                                    │
│  ┌──────────────────────────────────────────────┐                      │
│  │ Página                                       │                      │
│  │  ├─ monitor-main.js (mundo MAIN)             │◄── content script    │
│  │  │   cópia de page-script.js                 │    (document_start)  │
│  │  └─ window.__sondagem                        │                      │
│  └──────────────────────────────────────────────┘                      │
│        ▲ chrome.debugger (CDP)                                         │
│  Service worker (conectar, enviar, desconectar)                        │
│   ├─ anexa e solta o debugger                                          │
│   ├─ lê métricas a cada 1 s e monta lotes                              │
│   └─ WebSocket ws://127.0.0.1:<porta>/monitor ─────────┐               │
│  Popup e opções                                        │               │
└────────────────────────────────────────────────────────┼───────────────┘
                                                         │ WebSocket local
┌────────────────────────────────────────────────────────▼───────────────┐
│ Aplicativo Tauri (Rust)                                                 │
│                                                                         │
│  Núcleo Rust                                                            │
│   ├─ servidor (axum): WebSocket /monitor, valida origem e pareamento    │
│   ├─ ingest: valida o esquema dos eventos                               │
│   ├─ store: grava sessões em JSONL e relatórios em JSON                 │
│   ├─ stats, problems, report, compare: processamento                    │
│   └─ comandos Tauri e eventos para a interface                          │
│                                                                         │
│  WebView                                                                │
│   └─ Angular (frontend/): sessão ao vivo, sessões, relatório, comparação│
└─────────────────────────────────────────────────────────────────────────┘
```

### Fluxo típico

1. O usuário abre o aplicativo. Ele mostra o **código de pareamento** (ver [seção 13](#13-privacidade-e-segurança)).
2. Na página de opções da extensão, o usuário digita o código uma vez.
3. No home broker, o usuário clica em "Iniciar" no popup.
4. A extensão **conecta** ao WebSocket, faz o `hello` com o código e recebe um `welcome`.
5. A extensão envia `session.start` e recebe o `id` da sessão.
6. A extensão anexa o debugger, injeta a instrumentação e começa a enviar `batch` a cada 5 s.
7. O aplicativo confirma cada lote com `ack`, grava os eventos e atualiza a tela Angular por evento do Tauri, sem polling.
8. O usuário marca ações e força coletas pelo popup.
9. O usuário clica em "Parar". A extensão envia `session.stop`, recebe `report.ready`, solta o debugger e **fecha a conexão**.
10. O aplicativo fecha a sessão, calcula o relatório e o mostra na interface.

---

## 4. Pré-requisitos e ambiente

| Item | Requisito |
| --- | --- |
| Sistema | Windows 10/11 (recomendado) ou Linux com WebKitGTK |
| Chrome | 111 ou superior, no mesmo sistema do aplicativo |
| Rust | toolchain estável, via `rustup` |
| Tauri | v2, com a CLI (`cargo tauri`) |
| Windows | WebView2 Runtime (já vem no Windows 11) e Visual Studio Build Tools com "Desenvolvimento para desktop com C++" |
| Node.js | Só para o build do Angular e da extensão. O Node não roda como servidor. |
| Manifest da extensão | Manifest V3 |

### Por que Windows

Se o Chrome e o aplicativo rodam no mesmo sistema, `127.0.0.1` é a mesma máquina. Não há encaminhamento entre WSL2 e Windows, e o problema de alcance do localhost deixa de existir. Compilar o Tauri no WSL2 com WSLg é possível, mas é o caminho mais trabalhoso, e o Chrome continuaria no Windows.

### Teste de ambiente (etapa 0)

- Abrir o aplicativo de teste (etapa 1) e conferir se o WebSocket `ws://127.0.0.1:<porta>/monitor` responde a partir do Chrome.
- Abrir o Chrome com a extensão de teste e confirmar que `chrome.debugger.attach` funciona na aba do home broker, com o DevTools fechado.

---

## 5. Estrutura do repositório

```
sondagem/
├── extension/                 extensão do Chrome (JS puro, sem build de framework)
│   ├── manifest.json
│   ├── background.js          service worker: conecta, envia, desconecta
│   ├── monitor-main.js        cópia de page-script.js (gerada por script)
│   ├── monitor-isolated.js    ponte de mensagens
│   ├── popup.html / popup.js / popup.css
│   ├── options.html / options.js
│   ├── lib/
│   │   ├── connection.js      WebSocket, hello, retentativa, fila
│   │   ├── metrics.js         Performance.getMetrics e HeapProfiler
│   │   └── constants.js
│   └── icons/
├── src-tauri/                 aplicativo Tauri (Rust)
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── capabilities/default.json
│   ├── build.rs
│   └── src/
│       ├── main.rs            inicializa o Tauri e o servidor
│       ├── server.rs          axum: WebSocket /monitor
│       ├── pairing.rs         código de pareamento
│       ├── protocol.rs         mensagens do protocolo (serde)
│       ├── ingest.rs          validação dos eventos
│       ├── store.rs           JSONL e relatórios em disco
│       ├── state.rs           estado compartilhado das sessões
│       ├── stats.rs           median, percentile, linear_slope, round
│       ├── thresholds.rs      limites das regras
│       ├── problems.rs        regras que geram problemas
│       ├── report.rs          monta o relatório
│       ├── compare.rs         compara duas sessões
│       ├── commands.rs        comandos Tauri para a interface
│       └── events.rs          eventos enviados à interface
├── frontend/                  Angular (existente, adaptado)
│   └── src/app/
│       ├── services/monitor.service.ts   comandos e eventos do Tauri
│       ├── sessions/                     lista de sessões
│       ├── session-live/                 acompanhamento ao vivo
│       ├── report/                       relatório
│       └── compare/                      comparação
├── backend/                   REMOVIDO na migração (ver seção 15, etapa 7)
├── package.json               workspaces: frontend e extensão
└── docs/extensao-monitoramento.md
```

### Reaproveitamento no build

- `extension/monitor-main.js` é gerado a partir de `backend/instrumentation/page-script.js` antes da migração e, depois dela, a partir de uma cópia versionada em `extension/src/page-script.js`. Qualquer uma das duas opções precisa de um comando único, por exemplo `npm run build:extension`. Não manter duas cópias editadas à mão.
- A pasta de saída do Angular, configurada em `frontend/angular.json`, vira `frontendDist` do Tauri. Confirmar o caminho exato ao montar a etapa 1.

---

## 6. Extensão: manifest e arquivos

`extension/manifest.json`:

```json
{
  "manifest_version": 3,
  "name": "Sondagem — monitor",
  "version": "0.2.0",
  "description": "Envia medições de uma aba ao aplicativo Sondagem. Só observa; não age na página.",
  "permissions": ["debugger", "scripting", "activeTab", "storage", "alarms", "offscreen"],
  "host_permissions": ["ws://127.0.0.1/*"],
  "optional_host_permissions": ["https://*/*"],
  "background": {
    "service_worker": "background.js",
    "type": "module"
  },
  "content_scripts": [
    {
      "matches": ["https://*.exemplo-broker.com.br/*"],
      "js": ["monitor-main.js"],
      "run_at": "document_start",
      "world": "MAIN",
      "all_frames": false
    },
    {
      "matches": ["https://*.exemplo-broker.com.br/*"],
      "js": ["monitor-isolated.js"],
      "run_at": "document_start",
      "world": "ISOLATED",
      "all_frames": false
    }
  ],
  "action": {
    "default_popup": "popup.html",
    "default_icon": { "16": "icons/icon-16.png", "48": "icons/icon-48.png", "128": "icons/icon-128.png" }
  },
  "options_page": "options.html",
  "icons": { "16": "icons/icon-16.png", "48": "icons/icon-48.png", "128": "icons/icon-128.png" }
}
```

Notas:

- `exemplo-broker.com.br` é um placeholder. Os domínios reais ficam nas opções. Para trocá-los sem recarregar a extensão, use `chrome.scripting.registerContentScripts` ([seção 14](#14-decisões-em-aberto)).
- `ws://127.0.0.1/*` em `host_permissions` permite a conexão com o aplicativo. A porta não entra no padrão de host.
- `offscreen` e `alarms` servem para manter o service worker acordado durante a sessão ([seção 7.6](#76-manter-o-service-worker-acordado)).
- `world: "MAIN"` deixa a instrumentação enxergar `WebSocket`, `MutationObserver` e `requestAnimationFrame` da página.

### Arquivos e responsabilidades

| Arquivo | Responsabilidade |
| --- | --- |
| `background.js` | Estado da sessão, conexão, debugger, temporizadores, envio |
| `lib/connection.js` | Abre o WebSocket, faz `hello`, `session.start`, `batch`, `session.stop`, reconecta |
| `lib/metrics.js` | Lê `Performance.getMetrics` e executa `HeapProfiler.collectGarbage` |
| `monitor-main.js` | Instrumentação na página (cópia de `page-script.js`) |
| `monitor-isolated.js` | Ponte entre a página e o service worker |
| `popup.*` | Iniciar, marcar ação, concluir ação, forçar coleta, parar |
| `options.*` | Código de pareamento, domínios, porta, seletores, intervalos |

---

## 7. Extensão: service worker e ciclo da conexão

### 7.1 Estado

Guardado em `chrome.storage.session`, para sobreviver ao sono do service worker:

```js
{
  phase: 'idle' | 'connecting' | 'running' | 'stopping',
  sessionId: 'string | null',
  resumeToken: 'string | null',   // recebido no welcome; usado para reconectar
  tabId: 123,
  tabHost: 'www.exemplo-broker.com.br',
  startedAt: 1700000000000,
  seq: 0,                          // número do próximo lote
  pendingAck: { seq: 0 },          // lote enviado e ainda sem ack
  pendingMark: null,               // ação marcada e ainda não concluída
  forceGcCount: 0,
}
```

### 7.2 Ciclo da conexão

A conexão dura só a sessão. Três fases:

| Fase | O que acontece |
| --- | --- |
| **Conectar** | Abre `ws://127.0.0.1:<porta>/monitor`, envia `hello` com o código de pareamento, recebe `welcome`, envia `session.start` e recebe o `id` da sessão |
| **Enviar** | A cada 1 s coleta amostras; a cada 5 s envia um `batch`; espera o `ack` correspondente antes de liberar o `seq` |
| **Desconectar** | Envia `session.stop`, espera `report.ready` (ou erro), solta o debugger e fecha o WebSocket com código 1000 |

### 7.3 Eventos que mudam o ciclo

| Evento | Ação |
| --- | --- |
| Clique em "Iniciar" | Conectar, `session.start`, anexar o debugger, injetar a instrumentação, iniciar temporizadores |
| Clique em "Parar" | `session.stop` com `reason: "user"`, desconectar |
| `chrome.tabs.onRemoved` da aba | `session.stop` com `reason: "tab_closed"`, desconectar |
| `chrome.debugger.onDetach` | `reason: "detached"`; tenta reanexar uma vez; se falhar, encerra |
| WebSocket fecha sem `session.stop` | Reconecta com `hello` + `resume` até 5 tentativas (1, 2, 4, 8, 16 s); se falhar, encerra com `reason: "connection_lost"` |
| `chrome.tabs.onUpdated` com `status: "loading"` | Evento `navigation` |
| Navegação dentro da aba | O debugger continua anexado; a instrumentação é injetada de novo pelo `document_start` |

### 7.4 Anexar e soltar o debugger

```js
await chrome.debugger.attach({ tabId }, '1.3');
await chrome.debugger.sendCommand({ tabId }, 'Performance.enable');
await chrome.debugger.sendCommand({ tabId }, 'HeapProfiler.enable');
await chrome.debugger.sendCommand({ tabId }, 'Runtime.enable');
// ...
await chrome.debugger.detach({ tabId });
```

Regras:

- Só um cliente de depuração por aba. Com o DevTools aberto, `attach` falha. Mensagem: "Feche o DevTools desta aba para iniciar o monitoramento."
- Páginas `chrome://`, da Chrome Web Store e outras internas não aceitam `attach`. Validar a URL antes.
- O debugger não sobrevive ao fechamento da aba.

### 7.5 Coleta periódica

| Intervalo | O que faz |
| --- | --- |
| 1 s | Lê `window.__sondagem.snapshot(sinceMs)` e `Performance.getMetrics`, monta um evento `sample` e acrescenta ao lote |
| 5 s ou 60 eventos | Envia `batch` ao aplicativo |

Métricas de `Performance.getMetrics` usadas: `JSHeapUsedSize`, `JSHeapTotalSize`, `Nodes`, `LayoutCount`, `RecalcStyleCount`, `TaskDuration`, `ScriptDuration`.

Leitura do snapshot da página:

```js
const [{ result }] = await chrome.scripting.executeScript({
  target: { tabId },
  world: 'MAIN',
  func: (since) => window.__sondagem && window.__sondagem.snapshot(since),
  args: [lastSnapshotMs],
});
```

### 7.6 Manter o service worker acordado

O service worker do MV3 dorme após cerca de 30 s sem eventos. Durante uma sessão ativa:

- um documento `offscreen` envia uma mensagem a cada 20 s ao service worker;
- `chrome.alarms` com período de 30 s acorda o service worker se o documento falhar;
- todo o estado está em `chrome.storage.session`, e a conexão é refeita a partir dele.

### 7.7 Forçar coleta de lixo

Acionado pelo botão "Forçar coleta":

```js
await page('suspend');                                          // exclui a pausa dos quadros
await chrome.debugger.sendCommand({ tabId }, 'HeapProfiler.collectGarbage');
await sleep(300);
const { metrics } = await chrome.debugger.sendCommand({ tabId }, 'Performance.getMetrics');
await page('resume');
// envia evento gc com heapUsedMB, nodes e forceGcIndex
```

### 7.8 Marcar ação

1. O usuário clica em "Marcar ação" e informa o seletor do resultado. A extensão chama `__sondagem.arm({ selector, startNow: true })`.
2. O usuário executa a ação na página.
3. O usuário clica em "Concluir ação". A extensão chama `__sondagem.result(timeoutMs)`, obtém `{ durationMs }` ou `null` e envia um evento `action`.

Seletores são digitados uma vez por site e guardados em `chrome.storage.local`. Não saem da extensão, exceto como `label` do evento.

### 7.9 Envio, ack e reconexão

- Cada `batch` tem um `seq` crescente. O aplicativo responde `ack` com o mesmo `seq`.
- Sem `ack` em 10 s, a extensão reenvia o mesmo `seq`. O aplicativo ignora duplicatas e responde `ack` com `duplicate: true`.
- Fila em memória de até 100 lotes. Se estourar, descarta os mais antigos e envia um evento `dropped` com a contagem no próximo lote.

---

## 8. Extensão: instrumentação da página

### 8.1 O que já existe

[backend/instrumentation/page-script.js](../backend/instrumentation/page-script.js) expõe `window.__sondagem`:

| Método | Uso |
| --- | --- |
| `now()` | Relógio de referência, em ms desde o início da navegação |
| `watch(name, selector, rowSelector)` | Observa atualizações de uma área (ex.: livro de ofertas) |
| `snapshot(since)` | Números: WebSocket, preço, latência, tarefas longas, quadros, observadores |
| `startFrames()` / `stopFrames()` | Liga e desliga a contagem de quadros |
| `suspend()` / `resume()` | Exclui a pausa de GC da contagem de travamentos |
| `arm(opts)` / `result(timeoutMs)` | Mede o tempo entre ação e resposta visual |
| `priceUpdateAfter(t)` | Horário da próxima atualização de preço |

`closeSockets()` existe no script, mas não é usado no modo passivo.

### 8.2 Configuração

A configuração chega ao script MAIN pelo service worker, que a grava em `chrome.storage.session`, e pelo content script isolado, que a injeta como `window.__sondagemCfg` antes de `pageInstrumentation(cfg)` rodar:

```js
{
  wsUrlFilter: 'wss://stream.exemplo-broker.com.br',  // ou ''
  priceSelector: '.cotacao-atual',                     // ou null
}
```

### 8.3 Ponte de mensagens

- `monitor-main.js` (MAIN) não acessa `chrome.*`.
- `monitor-isolated.js` escuta `window.postMessage` com `source: "sondagem"` e repassa ao service worker com `chrome.runtime.sendMessage`.
- Mensagens sem `source: "sondagem"` são ignoradas. Assim, scripts da própria página não injetam dados.

---

## 9. Extensão: popup e opções

### 9.1 Popup

| Estado | Botões | Texto |
| --- | --- | --- |
| Sem pareamento | "Abrir opções" | "Digite o código de pareamento nas opções da extensão." |
| Parado | "Iniciar monitoramento" | "Abra o site que quer medir e clique em Iniciar." |
| Conectando | nenhum | "Conectando ao Sondagem…" |
| Coletando | "Marcar ação", "Forçar coleta", "Parar" | "Coletando há 03:12 · 1.940 eventos enviados" |
| Ação marcada | "Concluir ação", "Cancelar" | "Execute a ação na página e clique em Concluir." |
| Erro | "Tentar de novo", "Parar" | Mensagem clara, com o que fazer |

Erros típicos e textos:

- "Não encontrei o Sondagem. Abra o aplicativo e tente de novo."
- "Código de pareamento inválido. Confira o código no aplicativo."
- "Feche o DevTools desta aba para iniciar o monitoramento."

### 9.2 Opções

- Código de pareamento (uma vez; guardado em `chrome.storage.local`).
- Porta do aplicativo (padrão `47823`).
- Domínios monitorados, um por linha.
- Seletor do preço e filtro de WebSocket, por domínio.
- Intervalos de amostra e de envio.

---

## 10. Protocolo entre extensão e aplicativo

Canal: WebSocket em `ws://127.0.0.1:<porta>/monitor`. Cada mensagem é um objeto JSON com `type`, `v` (versão do protocolo, hoje `1`) e os campos do tipo.

### 10.1 Visão geral

```
extensão                                   aplicativo
   │── hello {pairingCode, resume?} ───────────►│  valida origem e código
   │◄──────────── welcome {resumeToken} ────────│
   │── session.start {host, label, config} ────►│  cria a sessão
   │◄──────────── session.started {sessionId} ──│
   │── batch {seq, events} ────────────────────►│  valida, grava
   │◄──────────── ack {seq} ────────────────────│
   │   ...                                       │
   │── session.stop {reason} ──────────────────►│  fecha e calcula
   │◄──────────── report.ready {sessionId} ─────│
   │── close 1000 ─────────────────────────────►│
```

### 10.2 `hello`

```json
{ "type": "hello", "v": 1, "pairingCode": "K7F2-9QXM", "extensionVersion": "0.2.0" }
```

Para reconectar a uma sessão em andamento:

```json
{ "type": "hello", "v": 1, "pairingCode": "K7F2-9QXM", "resume": { "sessionId": "3f2a…", "resumeToken": "b7c9…" } }
```

Resposta `welcome`:

```json
{ "type": "welcome", "v": 1, "appVersion": "0.2.0", "resumeToken": "b7c9…" }
```

Erros são enviados como `error` e a conexão é fechada:

```json
{ "type": "error", "code": "pairing_invalid", "message": "Código de pareamento inválido." }
```

Códigos de erro: `pairing_invalid`, `origin_not_allowed`, `protocol_mismatch`, `session_not_found`, `session_closed`, `limit_exceeded`, `invalid_message`.

### 10.3 `session.start`

```json
{
  "type": "session.start",
  "host": "www.exemplo-broker.com.br",
  "urlPath": "/cotacoes",
  "label": "Home broker — tarde",
  "config": { "priceSelector": ".cotacao-atual", "wsUrlFilter": "wss://stream.exemplo-broker.com.br" }
}
```

Validação:

- `host`: até 253 caracteres, formato de nome de host.
- `urlPath`: sem query e sem fragmento; até 200 caracteres.
- `label`: até 80 caracteres, sem HTML.
- `config.priceSelector` e `config.wsUrlFilter`: até 200 caracteres cada.

Resposta `session.started`:

```json
{ "type": "session.started", "sessionId": "3f2a…", "startedAt": "2026-12-13T14:00:00.000Z" }
```

### 10.4 `batch`

```json
{
  "type": "batch",
  "seq": 12,
  "events": [
    {
      "type": "sample",
      "t": 15230.5,
      "heapUsedMB": 84.2,
      "heapTotalMB": 120.0,
      "nodes": 4310,
      "layoutCount": 812,
      "recalcStyleCount": 790,
      "longTasks": { "count": 2, "totalMs": 140, "maxMs": 96 },
      "frames": { "total": 58, "dropped": 3, "maxGapMs": 74 },
      "ws": { "messages": 42, "opens": 1, "closes": 0 },
      "price": { "updates": 4 },
      "latency": { "count": 4, "p50": 38, "p95": 61, "max": 61 },
      "watchers": { "list": { "updates": 6, "rows": 120 } }
    },
    { "type": "navigation", "t": 15400.0, "urlHost": "www.exemplo-broker.com.br", "urlPath": "/cotacoes" },
    { "type": "gc", "t": 21000.0, "forceGcIndex": 1, "heapUsedMB": 61.3, "nodes": 4300 },
    { "type": "action", "t": 30500.0, "label": "troca de ativo", "durationMs": 312 },
    { "type": "dropped", "t": 40000.0, "count": 5 }
  ]
}
```

Resposta:

```json
{ "type": "ack", "seq": 12 }
```

Com duplicata: `{ "type": "ack", "seq": 12, "duplicate": true }`.

Limites:

- Tamanho máximo de uma mensagem: 256 KB. Acima disso, o aplicativo responde `error` com `limit_exceeded`.
- Máximo de 200.000 eventos por sessão. Ao passar, o aplicativo responde `error` e a extensão para a coleta com aviso.
- Tipo de evento desconhecido, ou campo fora do esquema, faz o lote ser rejeitado com `invalid_message`.

### 10.5 `session.stop`

```json
{ "type": "session.stop", "reason": "user" }
```

`reason` aceita: `user`, `tab_closed`, `detached`, `connection_lost`, `error`.

Resposta:

```json
{ "type": "report.ready", "sessionId": "3f2a…", "status": "done" }
```

Depois de `report.ready`, a extensão fecha o WebSocket com código 1000.

### 10.6 Interrupção sem `session.stop`

Se a extensão ou o Chrome cair, o aplicativo não recebe `session.stop`. Nesse caso:

- a sessão fica como `open` por até 10 minutos, aguardando reconexão com `resume`;
- depois desse prazo, o aplicativo a fecha com `reason: "timeout"` e calcula o relatório com o que recebeu.

---

## 11. Aplicativo Rust: servidor, processamento e relatório

### 11.1 Dependências

`src-tauri/Cargo.toml` (principais):

| Crate | Uso |
| --- | --- |
| `tauri` (v2) | Janela, WebView, comandos e eventos |
| `tokio` | Runtime assíncrono |
| `axum` com a feature `ws` | Servidor WebSocket em `127.0.0.1` |
| `serde`, `serde_json` | Protocolo e arquivos |
| `rand` | Código de pareamento, tokens de sessão |
| `subtle` | Comparação de tokens em tempo constante |
| `chrono` | Datas |
| `uuid` | Identificadores de sessão |

### 11.2 Módulos

**`server.rs`**: sobe o servidor axum na `setup` do Tauri, em uma tarefa do `tauri::async_runtime`. Rota única `GET /monitor` com upgrade para WebSocket. Antes do upgrade, valida o cabeçalho `Origin`: aceita só `chrome-extension://<id-da-extensão>`. Qualquer outra origem recebe `403`.

**`protocol.rs`**: as mensagens do [seção 10](#10-protocolo-entre-extensão-e-aplicativo) como enums serde com `#[serde(tag = "type")]` e `#[serde(deny_unknown_fields)]`. Campo desconhecido vira erro de validação, não é ignorado em silêncio.

**`pairing.rs`**: gera o código de pareamento no primeiro uso (ex.: 8 caracteres de um alfabeto sem caracteres ambíguos), guarda no diretório de dados do app e permite regenerá-lo pela interface. Comparação com `subtle::ConstantTimeEq`.

**`state.rs`**: `AppState` com as sessões ativas em `RwLock<HashMap<SessionId, SessionState>>`. Cada sessão guarda contadores, o `resumeToken` (apenas o hash), o último `seq` aceito e o instante do último evento.

**`ingest.rs`**: valida cada evento, aplica os limites da seção 10 e converte para o tipo interno. Não aceita texto livre fora de `label`, `urlPath` e `host`.

**`store.rs`**: grava em `app_data_dir()/monitor/`:

- `<id>.jsonl`: uma linha por evento, acrescentada a cada lote. Em caso de queda no meio de uma linha, a última linha inválida é descartada na leitura.
- `<id>.report.json`: relatório final, escrito em `.tmp` e renomeado.
- `<id>.meta.json`: metadados (host, label, status, horários), escrito de forma atômica.

Essa separação substitui o arquivo único por sessão da versão anterior. Ele evita reescrever tudo a cada lote.

**`stats.rs`**: portado de [backend/lib/stats.js](../backend/lib/stats.js):

| Função JS | Função Rust | Observação |
| --- | --- | --- |
| `median(values)` | `median(&[f64]) -> Option<f64>` | Ignora valores não finitos |
| `round(value, decimals)` | `round(f64, u32) -> Option<f64>` | Mesmo arredondamento `Math.round` |
| `linearSlope(points)` | `linear_slope(&[(f64, f64)]) -> Option<f64>` | `None` com menos de 2 pontos ou x constante |
| `percentile(values, p)` | `percentile(&[f64], f64) -> Option<f64>` | Mesmo método de índice mais próximo |

Testes de `stats.rs` devem usar os mesmos vetores de entrada dos testes JS atuais, para garantir que os números não mudem.

**`thresholds.rs`**: os limites da tabela da seção 11.4, em uma `struct` com valores padrão. Carregável de um arquivo `thresholds.json` no diretório de dados, para ajustar sem recompilar.

**`problems.rs`**: as regras da seção 11.4. Cada regra é uma função pura: recebe eventos e `Thresholds`, devolve `Option<Problem>`.

**`report.rs`**: monta o relatório a partir dos eventos (resumo, contagens, problemas, notas).

**`compare.rs`**: compara duas sessões. Substitui `compareRuns`, que espera o formato de execução antigo, por um formato próprio de sessão de monitoramento.

**`commands.rs`**: comandos Tauri consumidos pela interface ([seção 12](#12-interface-angular-no-tauri)).

**`events.rs`**: envia eventos à interface quando algo muda.

### 11.3 Processamento durante e depois da sessão

- **Durante**: cada `batch` aceito atualiza os contadores da sessão e emite `monitor://session-updated`. A interface ao vivo se atualiza por esse evento, sem consultar o aplicativo a cada segundo.
- **Ao `session.stop`**: o aplicativo fecha o `.jsonl`, calcula `report.rs` a partir do arquivo, grava `report.json` e emite `monitor://session-closed`.
- **Relatório parcial**: o comando `get_report` aceita sessões abertas e devolve o cálculo com `partial: true`. Assim a interface mostra problemas já detectados durante a coleta.

### 11.4 Problemas detectados

Mesmas regras da versão anterior, agora em `problems.rs`:

| Id | Condição (padrão inicial) | Severidade |
| --- | --- | --- |
| `heap-growth` | Inclinação de `heapUsedMB` por ação forçada maior que `0,1 MB` (usar `linear_slope` sobre os pontos de `gc`) | alta |
| `node-growth` | Inclinação de `nodes` por ação forçada maior que `50` | alta |
| `long-tasks` | Mais de 10% dos segundos com `longTasks.maxMs > 200` | média |
| `frames-dropped` | Mais de 5% dos quadros perdidos durante uma ação ou em regime | média |
| `ws-closed` | `ws.closes > 0` sem `navigation` correspondente | alta |
| `price-latency` | `latency.p95 > 1000 ms` | média |
| `action-slow` | `action.durationMs > 1000 ms` | média |
| `action-no-response` | `action.durationMs` é `null` | alta |
| `session-expired` | Evento `status` com `value: "session_expired"` | alta |
| `dropped-events` | Algum evento `dropped` | baixa |

Se houver menos de 3 pontos de `gc`, `heap-growth` e `node-growth` não são avaliados, e o relatório registra isso em `notes`.

### 11.5 Formato do relatório

```json
{
  "sessionId": "3f2a…",
  "host": "www.exemplo-broker.com.br",
  "label": "Home broker — tarde",
  "status": "done",
  "partial": false,
  "startedAt": "2026-12-13T14:00:00.000Z",
  "durationSec": 1800,
  "eventCounts": { "sample": 1800, "action": 12, "gc": 3, "navigation": 4 },
  "summary": {
    "heapMB": { "min": 60.1, "median": 80.4, "max": 96.0, "slopePerAction": 0.04 },
    "nodes": { "median": 4300, "slopePerAction": 6 },
    "longTasks": { "totalCount": 52, "maxMs": 310 },
    "frames": { "dropped": 130, "total": 104000, "maxGapMs": 410 },
    "latency": { "p50": 38, "p95": 61, "max": 92 },
    "actions": { "count": 12, "medianMs": 240, "p95Ms": 610, "noResponse": 0 }
  },
  "problems": [
    {
      "id": "heap-growth",
      "severity": "high",
      "title": "Memória cresce a cada ação",
      "detail": "Após 12 ações forçadas, o heap subiu 4,8 MB.",
      "evidence": { "slopePerAction": 0.4, "points": 3 }
    }
  ],
  "notes": []
}
```

### 11.6 Comparação

`compare.rs` recebe dois relatórios e devolve, para cada métrica do `summary`, os valores de A e B e a variação percentual, além de avisos quando as configurações de coleta forem diferentes (por exemplo, `priceSelector` diferente).

---

## 12. Interface Angular no Tauri

### 12.1 Como o Angular entra no Tauri

- O build do Angular gera a pasta estática em `frontend/dist/...`. O `tauri.conf.json` aponta `build.frontendDist` para ela, e `build.beforeBuildCommand` roda o build do Angular.
- A rota do Angular deve funcionar sem servidor. Usar `withHashLocation()` no `provideRouter`, ou manter o app de uma rota só com estado interno.
- Durante o desenvolvimento, `build.devUrl` aponta para `ng serve` (porta 4200).

### 12.2 Comunicação com o núcleo

O `api.service.ts` atual faz HTTP para `localhost:3000`. Ele é substituído por `monitor.service.ts`, que usa dois mecanismos do Tauri v2:

- **Comandos** (`invoke`), para consultas e ações:

| Comando | Retorno |
| --- | --- |
| `get_pairing_code` | Código atual |
| `regenerate_pairing_code` | Novo código (invalida o anterior) |
| `list_sessions` | Lista resumida, mais recente primeiro |
| `get_session(id)` | Metadados e contagens |
| `get_report(id)` | Relatório (parcial se a sessão estiver aberta) |
| `compare_sessions(a, b)` | Comparação |
| `close_session(id)` | Encerra uma sessão aberta pelo aplicativo |
| `delete_session(id)` | Remove uma sessão fechada |

- **Eventos** (`listen`), para atualizações em tempo real:

| Evento | Quando |
| --- | --- |
| `monitor://session-opened` | Nova sessão aceita |
| `monitor://session-updated` | Lote aceito (contadores e última amostra) |
| `monitor://session-closed` | Sessão fechada, relatório pronto |
| `monitor://extension-status` | Conectada, desconectada ou erro |

### 12.3 Telas

| Tela | Conteúdo | Fonte |
| --- | --- | --- |
| **Pareamento** | Código, botão de regenerar, instruções para a extensão | `get_pairing_code` |
| **Sessão ao vivo** | Gráficos de heap e nós, contadores de longtask, quadros e latência, lista de ações | `session-updated` |
| **Sessões** | Histórico com host, rótulo, duração e número de problemas | `list_sessions` |
| **Relatório** | Resumo, problemas com evidências, lista de ações, notas | `get_report` |
| **Comparação** | Duas sessões lado a lado, com variação por métrica | `compare_sessions` |

### 12.4 O que do Angular atual é reaproveitado

- Layout e componentes de painel de resultados (`app.component.html`, `app.component.css`), a verificar contra as telas novas.
- `chart.ts`, para os gráficos de série temporal, se a API de desenho dele servir aos dados de sessão.
- `labels.ts`, para os rótulos em português.
- Descartado: o formulário de execução (URL, testes, login), porque a execução agora começa na extensão.

### 12.5 Gráficos

Os dados de série temporal (heap, nós, latência) podem ter milhares de pontos. A tela ao vivo deve decimar a série antes de desenhar (por exemplo, manter no máximo 600 pontos por gráfico), e o relatório usa os valores já calculados pelo núcleo, sem recalcular no navegador.

---

## 13. Privacidade e segurança

### 13.1 Privacidade

1. **Só números e rótulos.** O `serde` com `deny_unknown_fields` recusa campos fora do protocolo. Teste obrigatório: enviar um texto proibido (CPF, saldo, query da URL) e confirmar que ele não aparece em nenhum arquivo de `monitor/`.
2. **Sem texto da página.** A instrumentação devolve tamanhos (`el.textContent.trim().length`). O `priceSelector` é lido localmente.
3. **Sem cookies, sem `localStorage`, sem query da URL.** A extensão não pede a permissão `cookies`, e `urlPath` é enviado sem query e sem fragmento.
4. **Permissões mínimas.** Só os domínios configurados recebem o content script. Não usar `<all_urls>`.
5. **Dados locais.** `app_data_dir()/monitor/` fica na máquina do usuário. O aplicativo não envia nada pela rede.
6. **Contas de teste.** A extensão roda no perfil real do usuário. Recomende um perfil do Chrome separado para testes.

### 13.2 Pareamento

O aplicativo escuta em `127.0.0.1`, mas qualquer processo local pode tentar se conectar. Por isso:

- O código de pareamento é gerado pelo aplicativo e exibido na tela de pareamento. A extensão só conecta depois que o usuário digita o código nas opções.
- O código é comparado em tempo constante.
- Ele pode ser regenerado a qualquer momento, e a regeneração invalida o anterior e encerra sessões abertas com a conexão antiga.

### 13.3 Origem e sessões

- Upgrade do WebSocket aceito só com `Origin: chrome-extension://<id>`. O ID é fixo, definido pela chave `key` no manifest (ver [seção 14](#14-decisões-em-aberto)).
- Cada sessão recebe um `resumeToken` aleatório (32 bytes) no `welcome`. O aplicativo guarda só o hash SHA-256. O token permite reconectar à mesma sessão e nada mais.
- Limites: mensagem de 256 KB, 200.000 eventos por sessão, fila de 100 lotes.

### 13.4 Tauri

- **Capabilities mínimas** em `capabilities/default.json`: só os comandos e eventos listados na [seção 12.2](#122-comunicação-com-o-núcleo). Nada de acesso amplo ao sistema de arquivos.
- **CSP** no `tauri.conf.json`, sem `unsafe-eval` e sem origens remotas.
- **Sem conteúdo remoto na janela**: a interface é só o build local do Angular.

---

## 14. Decisões em aberto

| Decisão | Padrão sugerido | Motivo |
| --- | --- | --- |
| Plataforma de build | Windows (MSVC + WebView2) | Mesmo sistema do Chrome; sem problema de localhost |
| Porta do aplicativo | `47823`, configurável nas opções | Evita conflito com a porta 3000 usada hoje |
| Armazenamento | JSONL + JSON (arquivos) | Coerente com o projeto atual; SQLite (`rusqlite`) só se as consultas crescerem |
| Chave fixa da extensão | Sim, com `key` no manifest | ID estável para a validação de origem |
| Domínios do home broker | Lista nas opções, com `chrome.scripting.registerContentScripts` | Trocar de corretora sem recarregar a extensão |
| Leitura do estado da página | `chrome.scripting.executeScript` com `world: "MAIN"` | Mais simples que `Runtime.evaluate` via debugger |
| Frontend | Angular atual no WebView, com `withHashLocation` | Reaproveita o trabalho de interface |
| Distribuição da extensão | Pasta `extension/` em modo de desenvolvedor | Uso pessoal; sem revisão da loja |
| Aplicativo em segundo plano | Janela fecha para a bandeja e a coleta continua | Evita perder a conexão ao fechar a janela; a definir |
| Limites de problemas | Valores iniciais da [seção 11.4](#114-problemas-detectados) | Ajustar com medições reais |
| Retenção | 30 dias, limpeza manual ou automática | Dados de sessão ficam no disco |
| Idioma do relatório | Português | Consistente com a interface |
| Destino de `backend/` | Removido na etapa 7, depois de validada a versão Tauri | Não perder cobertura antes da troca |

---

## 15. Plano de implementação por etapas

Cada etapa tem critério de aceite. Não avançar sem cumpri-lo.

### Etapa 0 — Ambiente (meio dia)

- Instalar o Rust, o WebView2 e o Visual Studio Build Tools no Windows.
- Criar um projeto Tauri v2 vazio e rodar `cargo tauri dev`.
- **Aceite:** a janela do Tauri abre no Windows.

### Etapa 1 — Angular dentro do Tauri (1 dia)

- Configurar `frontendDist` e `devUrl`, e `withHashLocation`.
- Trocar uma chamada qualquer por `invoke` de um comando de teste.
- **Aceite:** o Angular carrega dentro da janela e um comando Rust responde com um valor.

### Etapa 2 — Servidor e pareamento (2 dias)

- `server.rs` com WebSocket em `/monitor`, `pairing.rs`, validação de `Origin`.
- Fluxo `hello` → `welcome` com erro para código inválido.
- Tela de pareamento no Angular.
- **Aceite:** um cliente de teste conecta com o código correto, recebe `welcome`, e é recusado com código errado e com origem diferente de `chrome-extension://`.

### Etapa 3 — Sessão e ingestão (2 dias)

- `session.start`, `batch`, `ack`, `session.stop`, `store.rs` com JSONL.
- Testes em Rust: esquema, limites, duplicata, última linha corrompida.
- **Aceite:** um cliente de teste envia 120 `sample` em lotes, recebe 120 eventos gravados, e o `session.stop` fecha a sessão com `report.json`.

### Etapa 4 — Extensão: conectar, enviar, desconectar (2 dias)

- `manifest.json`, `background.js`, `lib/connection.js`, `lib/metrics.js`, popup e opções.
- `Performance.getMetrics` a cada 1 s, `batch` a cada 5 s.
- **Aceite:** uma sessão de 2 minutos no Chrome gera 120 eventos `sample` no `.jsonl`, e "Parar" fecha a conexão.

### Etapa 5 — Instrumentação (1 dia)

- `monitor-main.js` gerado a partir de `page-script.js`, ponte isolada, `snapshot()`.
- **Aceite:** o evento `sample` traz `longTasks`, `frames`, `ws` e `latency` preenchidos em um site real.

### Etapa 6 — Ações e forçar coleta (1 dia)

- "Marcar ação", "Concluir ação", "Forçar coleta"; eventos `action` e `gc`.
- **Aceite:** 5 ações geram 5 eventos `action` com `durationMs` não nulo, e 3 "Forçar coleta" geram 3 eventos `gc`.

### Etapa 7 — Processamento e relatório em Rust (3 dias)

- `stats.rs` (com os mesmos vetores de teste de `stats.js`), `thresholds.rs`, `problems.rs`, `report.rs`, `compare.rs`.
- Comandos `get_report` (parcial e final) e `compare_sessions`.
- **Aceite:** o relatório de uma sessão real bate com os números calculados à mão para pelo menos duas regras, e os testes de `stats.rs` produzem os mesmos resultados do JS.

### Etapa 8 — Interface de sessões e relatório (2 a 3 dias)

- Telas de sessão ao vivo, sessões, relatório e comparação, em `frontend/`.
- Eventos `monitor://…` no lugar de polling.
- **Aceite:** a sessão ao vivo se atualiza sem recarregar a janela, e o relatório e a comparação mostram os valores do núcleo.

### Etapa 9 — Reconexão, interrupções e segurança (2 dias)

- `resume`, timeout de 10 minutos, `connection_lost`, fila com `dropped`, regeneração do código.
- Testes de privacidade e de origem.
- **Aceite:** matar a extensão no meio de uma sessão e reconectar com `resume` mantém a sessão; sem reconexão, a sessão fecha após 10 minutos.

### Etapa 10 — Remoção do Node e do Playwright (1 dia)

- Remover `backend/`, `scripts/ui-smoke.mjs` e as dependências do Playwright e do Express de `package.json`.
- Atualizar `README.md` e as especificações do OpenSpec.
- **Aceite:** `npm run check` e `cargo test` passam, e `grep -r "playwright" .` não encontra nada fora do histórico do Git.

---

## 16. Testes e critérios de aceite

### 16.1 Testes do aplicativo (Rust)

Rodam com `cargo test`, sem Chrome.

| Módulo | O que verifica |
| --- | --- |
| `protocol` | Aceita mensagens válidas; recusa campo extra e tipo desconhecido |
| `ingest` | Limites de tamanho e de eventos; duplicata de `seq` |
| `pairing` | Código correto aceito, errado recusado, regeneração invalida o anterior |
| `server` | Origem `chrome-extension://` aceita; outras origens recusadas com `403` |
| `store` | JSONL com última linha corrompida lida sem erro; `report.json` escrito de forma atômica |
| `stats` | Mesmos resultados de `stats.js` para os mesmos vetores |
| `problems` | Cada regra com um conjunto fabricado de eventos (positivo e negativo) |
| `report` | Relatório de uma sessão fabricada bate com os valores esperados |
| `compare` | Variação percentual e avisos de configuração diferente |
| Privacidade | Texto proibido enviado nos campos aceitos não aparece em `monitor/` |

Testes de integração em `src-tauri/tests/`: um cliente WebSocket de teste faz o fluxo completo da [seção 10.1](#101-visão-geral).

### 16.2 Testes da interface (Angular)

- Testes unitários dos serviços com um `invoke` falso.
- Verificação manual das telas com dados de uma sessão gravada.

### 16.3 Testes da extensão

- Roteiro manual em `extension/TESTES.md`:
  1. Instalar sem pacote e abrir as opções.
  2. Digitar o código de pareamento e confirmar a conexão.
  3. Iniciar no home broker e ver os contadores subirem na tela ao vivo.
  4. Abrir o DevTools e confirmar a mensagem de erro clara.
  5. Marcar e concluir cinco ações; confirmar cinco eventos `action`.
  6. Forçar coleta três vezes; confirmar três eventos `gc`.
  7. Fechar a aba e confirmar `reason: "tab_closed"`.
  8. Matar o service worker no meio da sessão e confirmar a reconexão.
  9. Fechar o aplicativo no meio da sessão e confirmar o comportamento escolhido na seção 14.
  10. Regenerar o código no aplicativo e confirmar que a extensão precisa do novo código.

### 16.4 Critério geral de aceite

- `cargo test` e `npm run check` passam.
- O teste de privacidade não encontra texto proibido.
- A extensão não contém `Input.*`, `Page.navigate`, `chrome.cookies` nem `<all_urls>`. Verificar com `grep` antes de cada entrega.
- O aplicativo não escuta em nenhum endereço fora de `127.0.0.1`.
- Roteiro manual completo executado e registrado.

---

## 17. Riscos

| Risco | Probabilidade | Impacto | Mitigação |
| --- | --- | --- | --- |
| Build do Tauri no Windows exige ferramentas que não estão instaladas | Média | Médio | Etapa 0 isolada, com lista de verificação |
| Aplicativo fechado durante a coleta | Média | Médio | Extensão mostra erro claro; reconexão com `resume` |
| Curva de aprendizado em Rust | Alta | Médio | Etapas pequenas; testes desde a etapa 3 |
| `chrome.debugger` conflita com o DevTools | Alta | Baixo | Mensagem clara no popup |
| Service worker dorme e perde a conexão | Alta | Médio | Estado em `chrome.storage.session`; `offscreen` e `alarms` |
| A barra de depuração incomoda o usuário | Alta | Baixo | Explicar no roteiro |
| Vazamento de dados sensíveis | Média | Alto | Protocolo estrito; teste de privacidade; revisão de campos |
| Outro processo local envia dados falsos | Baixa | Médio | Pareamento, validação de origem, comparação em tempo constante |
| Limites de problema mal calibrados | Alta | Médio | Ajustar com medições reais; mostrar evidências |
| Mudança no DOM quebra o `priceSelector` | Alta | Médio | Aviso quando o contador fica em zero |
| Perda de cobertura dos cenários automatizados | Certa | Médio | Decisão explícita na etapa 10 |
| Reescrita de `stats.js` e `compare.js` introduz diferença nos números | Média | Médio | Vetores de teste compartilhados com os valores atuais |

---

## 18. Reaproveitamento do código atual

| Item atual | Destino | Como |
| --- | --- | --- |
| [backend/instrumentation/page-script.js](../backend/instrumentation/page-script.js) | `extension/monitor-main.js` | Cópia gerada por script, sem mudança de código |
| [backend/lib/stats.js](../backend/lib/stats.js) | `src-tauri/src/stats.rs` | Portado; mesmos vetores de teste |
| [backend/lib/compare.js](../backend/lib/compare.js) | `src-tauri/src/compare.rs` | Reescrito para o formato de sessão |
| Padrão de gravação atômica ([runner.js](../backend/runner.js)) | `store.rs` | Mesmo princípio: `.tmp` e renomear |
| [backend/lib/validation.js](../backend/lib/validation.js), [backend/lib/fields.js](../backend/lib/fields.js) | `ingest.rs` | Regras de limite portadas; o esquema é novo |
| [frontend/src/app/chart.ts](../frontend/src/app/chart.ts), [labels.ts](../frontend/src/app/labels.ts) | `frontend/` | Reaproveitar se atenderem às telas novas (a verificar) |
| Layout e painel do Angular | `frontend/` | Adaptar para as telas de sessão |
| `runner.js`, `scenarios/`, `write-guard.js`, `sessions.js`, `session-check.js`, `server.js` | Removidos | Dependem de Playwright ou do modelo de execuções |
| `api.service.ts` | Substituído | HTTP para `localhost:3000` dá lugar a `invoke` e eventos do Tauri |

---

## 19. Glossário

- **CDP (Chrome DevTools Protocol)**: protocolo usado pelo DevTools. `chrome.debugger` dá acesso a ele a partir de uma extensão.
- **Manifest V3**: formato atual das extensões do Chrome. O service worker substitui a página de fundo persistente.
- **Mundo MAIN**: contexto de scripts que compartilha as variáveis da página.
- **Mundo isolado**: contexto de scripts da extensão, com acesso a `chrome.*`.
- **Tauri**: framework para aplicativos desktop com núcleo em Rust e interface em WebView.
- **WebView2**: componente do Windows que renderiza a interface do Tauri.
- **Comando Tauri (`invoke`)**: chamada da interface para uma função Rust, com retorno.
- **Evento Tauri**: mensagem enviada do Rust para a interface, sem pedido prévio.
- **Heap**: memória JavaScript da página. Crescimento contínuo após ações indica vazamento.
- **Nós do DOM**: elementos da árvore da página. Crescimento contínuo também indica vazamento.
- **Long task**: tarefa com mais de 50 ms que bloqueia a interface.
- **Quadro perdido**: intervalo entre quadros maior que 33 ms.
- **Coleta de lixo forçada**: pedido explícito ao navegador para liberar memória não usada.
- **Pareamento**: código digitado uma vez para autorizar a extensão a falar com o aplicativo.
- **JSONL**: arquivo com um objeto JSON por linha, usado para acrescentar eventos sem reescrever o arquivo.
