# Design

## Context

Motivação em `proposal.md`. O documento-base é [`docs/extensao-monitoramento.md`](../../../docs/extensao-monitoramento.md): ele continua valendo para tudo o que não for corrigido aqui. Estado atual que molda a solução:

- `backend/instrumentation/page-script.js` já mede WebSocket, preço, latência, tarefas longas, quadros e interação. Foi feito para observações de até 300 s numa aba sempre visível.
- `backend/lib/stats.js` é puro e testado, mas os casos estão espalhados (`stats`, `leak` e `broker-interaction-unit`).
- O frontend é um único componente Angular 18 sem rotas, que fala HTTP com `localhost:3000`. O build sai em `frontend/dist/frontend/browser`.
- `backend/sim/` é um home broker fictício com WebSocket, saldo e CPF falsos: serve para validar a extensão sem conta real.
- O projeto é desenvolvido e testado no WSL2, com Rust 1.100, Node 24, WebKitGTK 4.1 e WSLg. O Chrome (158) fica no Windows (D16).

## Goals / Non-Goals

**Goals:**
- Etapas que terminam em algo verificável, com o sistema atual funcionando até a última.
- Lógica testável sem Chrome: núcleo Rust por `cargo test`, extensão e instrumentação por `node --test`.
- Contrato do protocolo sem ambiguidades antes do primeiro código.

**Non-Goals:**
- Converter execuções antigas, manter as duas arquiteturas em paralelo, gerar build ou instalador para Windows, usar banco de dados, suportar mais de uma aba por extensão.

## Decisions

### D1. Instrumentação instalada pelo CDP, sem content scripts

A extensão usa `Page.addScriptToEvaluateOnNewDocument` (documentos futuros) e `Runtime.evaluate` (documento atual e leituras), ambos via `chrome.debugger`. O texto injetado é `(<função>)(<cfg em JSON>)`.

**Por quê:** o documento-base propõe um script no mundo MAIN em `document_start` configurado via `chrome.storage`. Isso não funciona: a leitura do storage é assíncrona, e o script rodaria antes de receber `wsUrlFilter` e `priceSelector`. Além disso, o mundo isolado não grava variáveis no mundo MAIN, e o content script seria instalado em todas as abas do domínio, mesmo sem "Iniciar". O CDP é o mesmo mecanismo que o Playwright usa hoje e resolve os três pontos.

**Consequências:**
- Saem `monitor-isolated.js`, a ponte por `postMessage` (que qualquer script da página poderia falsificar) e as permissões `scripting` e de host dos sites.
- Os domínios das opções viram lista de permissão verificada no início e a cada navegação.
- WebSockets abertos antes de "Iniciar" não são vistos. O popup pede a recarga ao usuário; a extensão não chama `Page.reload`.

**Alternativa descartada:** `registerContentScripts` com a configuração embutida no código. Exigiria gerar código dinâmico, o que o Manifest V3 não permite.

### D2. Manifest e permanência do service worker

Permissões: `debugger`, `storage`, `alarms`, `activeTab`. `minimum_chrome_version: "120"`, com `key` fixa para ID estável.

- No Chrome atual, tráfego de WebSocket (116+) e sessão de `chrome.debugger` (118+) mantêm o service worker ativo. O documento `offscreen` do documento-base fica de fora: nenhuma razão aceita pela API corresponde a "manter vivo".
- `chrome.alarms` a cada 30 s (mínimo desde o 120) é a rede de segurança: se houver sessão `running` no storage e nenhum estado em memória, retoma.
- WebSocket para `ws://127.0.0.1` a partir da extensão não deve exigir permissão de host. **A etapa 0 confirma isso**; se o Chrome pedir, acrescenta-se `http://127.0.0.1/*`, nunca um padrão mais amplo.

### D3. Mudanças em `page-script.js`

A fonte única continua em `backend/instrumentation/` até a etapa 10, quando vai para `extension/src/page-script.js`. O build copia; ninguém edita a cópia. As mudanças são aditivas, e os testes atuais do backend servem de regressão:

| Mudança | Motivo |
| --- | --- |
| Ao atingir `MAX` (20.000), `push` descarta a metade mais antiga | Hoje para de registrar: com 40 mensagens/s, as contagens zerariam após cerca de 8 min |
| `firstMessageMs` e `firstUpdateMs` em variáveis próprias | Continuam corretos após o descarte |
| `takeWindow()`: mesmo formato de `snapshot`, só com o intervalo desde a última chamada, e zera os contadores de quadros da janela | Em `snapshot`, `opens`, `closes` e quadros são acumulados, e `maxGapMs` não pode ser obtido por diferença |
| `visibilitychange` zera `frames.last` | Aba oculta não roda `requestAnimationFrame` e viraria um travamento enorme |
| `startFrames()` não cria um segundo laço se já estiver rodando | Hoje uma segunda chamada duplica a contagem |
| `actionState()` devolve `none`, `waiting`, `started` ou `done` | Distingue "sem gesto" de "sem resposta" (D5) |
| `start(cfg)` e `stop()` | Reiniciar no mesmo documento com outra configuração; parar observadores e esvaziar listas ao encerrar |

O cursor da janela fica na página. Se o service worker reiniciar, a próxima leitura só cobre um intervalo maior.

### D4. Amostra e relógio

- A cada `sampleIntervalMs` (padrão 1000): `takeWindow()` e `Performance.getMetrics`. `heapUsedMB` e `heapTotalMB` são bytes / 1048576, como no código atual.
- `t` = `Date.now() - startedAt`, em ms desde o início da sessão. O relógio da página recomeça a cada navegação e por isso não sai dela.
- O evento é montado campo a campo, aceitando só números finitos ou `null`. A página pode adulterar `window.__sondagem`; texto não passa por aqui, e o aplicativo recusa de novo (D6).
- `layoutCount` e `recalcStyleCount` são os valores acumulados do CDP. `TaskDuration` e `ScriptDuration` não entram: nada os consome.
- Domínios CDP habilitados: `Page`, `Performance`, `HeapProfiler`. `Runtime.enable` não é necessário para `Runtime.evaluate`.
- Navegação vem de `Page.frameNavigated` (quadro principal). `Page.navigatedWithinDocument` só serve para verificar o trecho de login, pois não troca o documento.

### D5. Ação marcada com `startNow: false`

O documento-base usa `startNow: true`, o que somaria à medida o tempo de o usuário sair do popup e clicar. Com `false`, que `arm()` já suporta, o relógio começa no primeiro `pointerdown` ou `keydown` na página. Abrir o popup não gera evento na página.

Ao concluir: `actionState()` igual a `waiting` → aviso, e a ação continua marcada; `none` → a página mudou, ação descartada; senão `result(5000)`. `canvas: true` é sempre passado, para cobrir gráficos. Limitação: em área que se atualiza sozinha, a primeira mudança pode ser do streaming, não da ação; o popup recomenda um seletor específico.

### D6. Protocolo: versão final

Vale a seção 10 do documento-base com estas definições:

| Ponto | Definição |
| --- | --- |
| `v` | Só em `hello` e `welcome` (o texto dizia em todas; os exemplos não) |
| `hello` | `pairingCode`, `extensionVersion`, `resume?: { sessionId, resumeToken }` |
| `session.start.config` | `priceSelector`, `wsUrlFilter` (texto ou `null`, até 200) e `sampleIntervalMs` (500 a 10000) |
| `status` | `{ type, t, value: "session_expired" }`; era citado nas regras, mas não existia no protocolo |
| `watchers` | Opcional, só com a chave `list`: `{ updates, rows }` |
| `action.label` | 1 a 80 caracteres, sem `<` e `>`; é digitado pelo usuário, não é o seletor |
| `session.stop.reason` | Acrescenta `left_domain` |
| Motivos do aplicativo | `timeout`, `interrupted`, `app`, `app_closed`, `pairing_regenerated` |
| Métricas | Números finitos ≥ 0 ou `null`; `count` inteiros |

Em Rust, enums serde com `tag = "type"` e `deny_unknown_fields` em todos os níveis. Erros do serde podem citar o valor recusado, então a resposta e o log levam só o código e o tipo da mensagem. Exemplos válidos e inválidos ficam em `fixtures/protocol/*.json` e são usados pelos testes dos dois lados.

Depois de um `error`, a conexão é fechada, exceto em `limit_exceeded` por número de eventos, em que a extensão ainda envia `session.stop`. `invalid_message` num lote encerra a coleta: reenviar daria o mesmo erro.

### D7. Retomada, fila e duplicatas

- O `resumeToken` (32 bytes) é criado no primeiro `welcome`; o aplicativo guarda só o SHA-256. Na retomada, o `welcome` devolve o mesmo token recebido, sem rotação, para que a perda de uma resposta não trave a sessão.
- Um lote em trânsito por vez. A fila de não confirmados fica em `chrome.storage.session` e é gravada quando um lote é fechado ou confirmado, não a cada amostra. Perda máxima se o service worker morrer: o lote em montagem (5 s).
- O aplicativo aceita `seq` maior que o último (saltos são esperados quando há descarte) e trata menor ou igual como duplicata.
- Cota: 100 lotes de 60 eventos ficam abaixo de 3 MB, e o limite do storage é 10 MB.

### D8. Depurador: cancelamento e DevTools

`onDetach` com `canceled_by_user` encerra a sessão. O documento-base mandava reanexar, o que contrariaria a vontade do usuário. `target_closed` vira `tab_closed`. Outros motivos: uma nova tentativa, depois encerra com `detached`.

Versões atuais do Chrome podem permitir DevTools e extensão ao mesmo tempo. O código não presume conflito: mostra a mensagem se `attach` falhar. A etapa 0 registra o comportamento real.

### D9. Servidor e estado

axum na tarefa assíncrona do Tauri, com `bind` em `127.0.0.1`. `Origin` é comparado por igualdade antes do upgrade. O limite de 256 KB é configurado no próprio WebSocket.

`AppState` guarda as sessões abertas num `RwLock<HashMap>`, cada sessão atrás do seu `Mutex`: gravar, atualizar o `seq` e confirmar formam uma seção única. Os eventos de sessões abertas ficam também em memória (até 200.000, dezenas de MB no pior caso), para o relatório parcial não reler o disco a cada lote. Uma tarefa periódica fecha sessões sem conexão há 10 minutos.

O núcleo (`protocol`, `ingest`, `store`, `stats`, `problems`, `report`, `compare`, `server`) não importa `tauri`: recebe a pasta de dados e um canal de avisos. Só `main`, `commands` e `events` conhecem o Tauri. Assim, `src-tauri/tests/` sobe o servidor numa porta livre sem janela. Um crate separado foi descartado: o WSL2 atual já compila com WebKitGTK.

### D10. Armazenamento

Pasta `app_data_dir()/monitor/`, com `<uuid>.jsonl`, `<uuid>.meta.json` e `<uuid>.report.json`. O lote é gravado de uma vez e só então confirmado. Não há `fsync` por lote: o requisito cobre a queda do aplicativo, não a falta de energia. `meta` e `report` são gravados em `.tmp` e renomeados. Todo identificador vindo da interface é convertido para UUID antes de virar caminho. SQLite fica para quando houver consultas que o justifiquem.

Na raiz da pasta de dados: `pairing.json`, `settings.json` (porta) e `thresholds.json` (opcional).

### D11. Cálculo do relatório

- **Arredondamento**: `Math.round` arredonda meio para cima e `f64::round`, para longe do zero. Em Rust, usar `(x + 0.5).floor()`; caso de teste: `-2.5 → -2`.
- **Vetores comuns**: `fixtures/stats-vectors.json`, lido pelo teste JS atual e pelo teste Rust. São gerados antes do porte, com o código JS como referência.
- **Inclinação**: x = índice da coleta forçada, y = `heapUsedMB` ou `nodes`. O nome no JSON é `slopePerGc` (o documento-base dizia `slopePerAction`, mas a contagem é de coletas). Só se comparam coletas do mesmo documento.
- **Latência**: agregação de percentis por segundo é aproximada (spec `session-report`). Mandar todas as latências daria o valor exato, mas aumentaria o protocolo; a nota no relatório basta.
- **`frames-dropped`**: usa a sessão inteira. A variante "durante uma ação" do documento-base fica de fora, pois o protocolo não tem o início da ação.
- **Severidade** no JSON: `high`, `medium`, `low`; a interface traduz.
- Cada regra é função pura de eventos e limites para `Option<Problem>`.

### D12. Janela, bandeja e instância única

Fechar esconde a janela; "Sair" encerra. Bandeja com "Abrir" e "Sair", pelo recurso `tray-icon` do Tauri. O WSLg pode não exibir a bandeja: por isso "Sair" também fica na interface, e abrir o aplicativo de novo mostra a janela escondida. Falha ao criar a bandeja é registrada, sem impedir o início. `tauri-plugin-single-instance` evita duas instâncias disputando a porta. O documento-base deixava o tema em aberto e sugeria este padrão.

### D13. Interface

- Rotas com `withHashLocation()`. Até a etapa 10, o componente atual fica na rota `execucoes`, usada só no navegador com `npm run dev`; no WebView, a rota inicial é a nova.
- `monitor.service.ts` concentra `invoke` e `listen`. Comandos além dos do documento-base: `get_status` (porta, conexão, avisos) e `get_series(id)` (séries já reduzidas).
- **Redução a 600 pontos** no núcleo, por faixas com mínimo e máximo, para não perder picos. A tela ao vivo busca a série ao abrir e depois acrescenta as amostras do evento `session-updated`, reduzindo de novo em `chart.ts` com a mesma regra.
- `chartPoints` é reaproveitado com uma mudança: x pelo tempo, não pelo índice, e quebra de linha em valores nulos.
- **CSP**: `default-src 'self'`, `connect-src ipc: http://ipc.localhost`, sem `unsafe-eval`. O `inlineCritical` do Angular gera um `onload` inline que a CSP bloqueia e deixaria a página sem estilo: desligar em `angular.json`.
- Comandos declarados em `build.rs` (`AppManifest::commands`) e liberados um a um em `capabilities/default.json`; sem isso, o Tauri libera todos.

### D14. Repositório, comandos e testes

- Workspaces: `backend` (até a etapa 10), `frontend`, `extension`. Build da extensão em `extension/dist/`, por um script Node sem bundler.
- CLI do Tauri por `@tauri-apps/cli` (versão travada no lock), não por `cargo install`.
- `npm run app` abre o aplicativo durante a transição; na etapa 10 vira `npm run dev`. `npm test` passa a incluir `cargo test`.
- O verificador da extensão (`extension/scripts/check.js`) faz `node --check` e procura termos proibidos: `Input.`, `Page.navigate`, `Page.reload`, `Fetch.`, `Network.`, `chrome.cookies`, `<all_urls>`, `*://*/*`.
- Instrumentação testada em `node --test` com um `window` mínimo falso. Extensão testada com `chrome` e `WebSocket` falsos, recebidos por parâmetro.
- `backend/sim/` vai para `extension/sim/` na etapa 4, levando `ws`; os testes do backend passam a importá-lo de lá.
- Testes de componente Angular exigem Chrome: ficam em `npm run test:ui`, fora de `npm test`.

### D15. Pareamento

8 caracteres de um alfabeto de 31 (cerca de 40 bits), comparados em tempo constante, com 1 s de atraso em cada erro: força bruta local é inviável. O código fica em texto na pasta de dados do usuário, porque precisa ser exibido; quem lê essa pasta já lê as sessões. A validação de origem barra sites, o código barra outros processos, que podem falsificar `Origin`.

### D16. Desenvolvimento e testes no WSL2

O repositório não vai para o Windows. O aplicativo roda no WSL2, com a janela pelo WSLg, e o Chrome do Windows fala com ele em `127.0.0.1`, pelo encaminhamento de localhost do WSL2. Isso foi verificado em 13/12/2026, com a rede em modo NAT: uma requisição HTTP do Windows chegou a um servidor ligado só a `127.0.0.1:47823` no WSL2. O WebSocket a partir da extensão é confirmado na etapa 0.

A extensão é carregada direto de `\\wsl.localhost\Ubuntu\home\marlon\projetos\sondagem-v2\extension\dist`. Se o Chrome não aceitar o caminho de rede, o build copia a pasta para um diretório do Windows; só a saída do build sai do WSL2.

O documento-base recomendava compilar no Windows para evitar esse encaminhamento. Como ele funciona aqui, o ganho não compensa duplicar o ambiente. Levar o aplicativo ao Windows fica para uma change futura; até lá, o código não usa nada exclusivo do Linux.

## Risks / Trade-offs

- [Diferenças do Chrome real em D1, D2 e D8] → A etapa 0 é um teste descartável no Chrome do Windows com o simulador e o home broker real. Se D1 falhar, parar e revisar o plano antes da etapa 2.
- [O encaminhamento de localhost do WSL2 falhar após suspensão ou mudança de rede] → Testar com `curl.exe` no Windows e, se falhar, reiniciar com `wsl --shutdown`. O aplicativo nunca passa a escutar em `0.0.0.0` para contornar.
- [O home broker detecta a depuração ou muda de comportamento] → Verificar na etapa 0, com conta de teste. Não contornar proteções do site.
- [`Page.enable` interferir em diálogos como `alert` e "sair da página"] → Verificar na etapa 0.
- [A própria coleta afeta a medida] → Leituras curtas a cada segundo; comparar, na etapa 5, tarefas longas com e sem coleta no simulador.
- [Uso do perfil e da conta reais, sem bloqueio de escrita] → Recomendar perfil e conta de teste no README e nas opções; a extensão não tem como agir (verificador de D14).
- [Instrumentação permanece na página após "Parar"] → `stop()` desliga observadores e esvazia listas; a recarga remove o resto.
- [Mudanças em `page-script.js` quebrarem os cenários atuais] → Mudanças aditivas e testes do backend rodando até a etapa 10.
- [Limites mal calibrados] → `thresholds.json` e evidências em cada problema.
- [Perda dos cenários automatizados] → A remoção é a última etapa e depende de confirmação do usuário.

## Migration Plan

1. Etapas 0 a 9 só acrescentam; o sistema atual continua em `npm run dev`.
2. Antes da etapa 10, criar a tag `v1-playwright` e pedir confirmação do usuário.
3. A etapa 10 remove o antigo em um commit próprio. Para voltar, basta reverter esse commit ou usar a tag.
4. `backend/data/` não é versionada e contém cookies de login. A remoção do código não a apaga: o README orienta o usuário a apagá-la.
5. No arquivamento, dez specs ficam sem requisitos e são removidas; `.openspec.yaml` já declara `retire_capabilities: true`.

## Open Questions

- Valores finais dos limites de problema: começar com os do documento-base e ajustar em `thresholds.json` após sessões reais.
- Domínios e seletores do home broker real: são configuração do usuário, não mudam o código.
