# Roteiro de testes da extensão (Chrome)

Roteiro manual, ajustado ao `design.md` (o do documento-base, seção 16.3, parte do manifest e do ciclo antigos). Cada item diz o que fazer, o que esperar e **como conferir sem depender do cronômetro de ninguém**: o relatório e os arquivos da sessão ficam em `~/.local/share/dev.sondagem.app/monitor/`.

## Preparação

1. No WSL2, na raiz do repositório: `npm run build:extension`, `npm run sim -w extension` (simulador em `http://127.0.0.1:4300/`) e `npm run app` (aplicativo).
2. No Chrome do Windows, em `chrome://extensions`: **desative** a extensão descartável da etapa 0 (ela também anexa o depurador) e **carregue sem compactação**
   `\\wsl.localhost\Ubuntu\home\marlon\projetos\sondagem-v2\extension\dist`.
3. Confira o **ID** mostrado: deve ser `nndpnaifflgjcbdkehbdbnacbedehepc`, o mesmo de `EXTENSION_ID` em `src-tauri/src/server.rs`. Se for outro, o aplicativo responde 403 e o popup diz "Não encontrei o Sondagem".
4. Nas **opções** da extensão: o código da tela Pareamento do aplicativo; domínio `127.0.0.1`; seletor do preço `#preco`. Salve.

## Itens

| # | O que fazer | Esperado | Conferência | Etapa |
| --- | --- | --- | --- | --- |
| 1 | Carregar a extensão e abrir as opções | ID `nndpnaifflgjcbdkehbdbnacbedehepc`; opções abrem e salvam | Valores aparecem de novo ao reabrir | 4 |
| 2 | Digitar um código errado e clicar em Iniciar | "Código de pareamento inválido. Confira o código no aplicativo." | Nenhuma sessão nova em `monitor/` | 4 |
| 3 | Domínio fora da lista (por exemplo, uma aba do YouTube) | "Este domínio não está na lista. Inclua-o nas opções da extensão." | Nenhuma conexão aberta | 4 |
| 4 | Página interna (`chrome://extensions`) | "Esta página não pode ser monitorada…" | Nenhuma conexão aberta | 4 |
| 5 | Com o aplicativo fechado, clicar em Iniciar | "Não encontrei o Sondagem. Abra o aplicativo e tente de novo." | Popup volta a "Tentar de novo" | 4 |
| 6 | Código certo, simulador aberto: Iniciar | "Coletando há 00:0N · N eventos enviados"; barra de depuração do Chrome aparece | `ss -tn` mostra 1 conexão na porta 47823 | 4 |
| 7 | **Aceite:** deixar 2 minutos coletando e clicar em Parar | Barra de depuração some; popup volta a "Iniciar monitoramento" | `report.json` da sessão: `eventCounts.sample / durationSec` entre 0,95 e 1,05; `ss` sem conexão na 47823 | 4 |
| 8 | Iniciar com o DevTools (F12) já aberto na aba | Funciona (no Chrome 158 o DevTools e a extensão coexistem; ver `docs/viabilidade-extensao.md`) | Sessão criada | 4 |
| 9 | Iniciar e fechar a aba | Sessão encerrada | `meta.json`: `endReason` é `tab_closed` | 4 |
| 10 | Iniciar e clicar em "Cancelar" na barra de depuração | A coleta para e **não reanexa** | `meta.json`: `endReason` é `detached`; a barra não volta | 4 |
| 11 | Regenerar o código no aplicativo durante a coleta | Aplicativo encerra a sessão; a extensão para e avisa | `endReason` é `pairing_regenerated`; um novo Iniciar pede o código novo | 4 |
| 12 | Iniciar e recarregar a página (F5) | Aviso para recarregar some; WebSocket e latência passam a ser medidos | Amostras com `ws`, `price` e `latency` | 5 |
| 13 | Marcar e concluir 5 ações | 5 eventos `action` com duração | `jsonl` com 5 linhas `action` | 6 |
| 14 | Forçar coleta 3 vezes | 3 eventos `gc` com índices 1, 2 e 3 | `jsonl` com 3 linhas `gc` | 6 |
| 15 | Matar o service worker no meio da sessão (`chrome://serviceworker-internals`) | A coleta retoma em até 60 s | Contagem de eventos sem perda | 9 |
| 16 | Fechar o aplicativo no meio da sessão | A extensão tenta reconectar 5 vezes e então avisa | Popup informa a conexão perdida | 9 |
| 17 | Sessão de 1 hora no home broker real | Sem perda de contagem | `eventCounts` igual ao enviado | 9 |

Até a etapa 4 só os itens 1 a 11 se aplicam. Hoje, se a conexão cair no meio da coleta, a extensão solta a aba, para e mostra "A conexão com o Sondagem foi perdida. A coleta parou."; as tentativas de reconexão chegam na etapa 9.

## Resultados

### Rodada 1 (13/12/2026, Chrome 158 no Windows, aplicativo e simulador no WSL2)

| # | Resultado | Evidência |
| --- | --- | --- |
| 1 | Passou | ID `nndpnaifflgjcbdkehbdbnacbedehepc` aceito pelo aplicativo; opções salvas |
| 6 | Passou | Sessão aberta com `host` `127.0.0.1` (sem porta) e `urlPath` `/`; 1 conexão na 47823 |
| 7 | **Passou (aceite da etapa 4)** | 122 amostras em 123,1 s de sessão (razão 0,991, dentro de 0,95 a 1,05); intervalo entre amostras de 984 a 1015 ms; `endReason: user`; depois do Parar, 0 conexões na 47823 e barra de depuração removida (confirmado pelo usuário) |

Defeito encontrado e corrigido nesta rodada: o `background.js` passava `setTimeout` e os demais num objeto comum, o que no navegador lança `Illegal invocation` e dava "Não foi possível iniciar o monitoramento". Os testes com temporizadores falsos não podiam pegar; agora `lib/ambiente.js` e o teste `ambiente.test.js` cobrem a regra.

### Rodada 2 (13/12/2026)

| # | Resultado | Evidência |
| --- | --- | --- |
| 2 | Passou | Popup: "Código de pareamento inválido." (código no `pairing.json` regenerado) |
| 3 | Passou | Popup: "Este domínio não está na lista. Inclua-o nas opções da extensão." |
| 4 | Passou | Popup em `chrome://extensions`: "Esta página não pode ser monitorada…" (relatado pelo usuário) |
| 5 | Passou | Popup: "Não encontrei o Sondagem. Abra o aplicativo e tente de novo." (aplicativo fechado) |
| 8 | Passou, por relato | DevTools aberto antes de Iniciar; sessão `4f07ea81` iniciada normalmente. Sem registro próprio no disco |
| 9 | Passou | Sessão `bb8e7762`: `endReason` `tab_closed`, 7,3 s, 7 amostras |
| 10 | Passou | Sessão `4f07ea81`: `endReason` `detached`, 13,9 s, 14 amostras; nenhuma reconexão depois |
| 11 | Passou | Sessão `83c6f280`: `endReason` `pairing_regenerated`, 4 amostras no relatório |

Itens 12 a 17 pertencem às etapas 5, 6 e 9.

### Etapa 5: medição no simulador (13/12/2026, Chrome 158)

Simulador com `?travar=1` (laço ocupado de 80 ms a cada 2 s, cerca de 30 tarefas longas por minuto) e `?medir=1`, em que a própria página mede quadros e tarefas longas por 60 s, sem depender da extensão. Opções do domínio `127.0.0.1`: preço `#preco`, filtro de WebSocket `/feed`, lista `#book`, linhas `tr`.

**Com e sem coleta ativa (60 s cada, aba visível):**

| Medida (vista pela página) | Sem coleta | Com coleta |
| --- | --- | --- |
| Quadros | 3510 | 3511 |
| Quadros perdidos (> 33 ms) | 33 (0,94%) | 32 (0,91%) |
| Maior intervalo entre quadros | 83 ms | 67 ms |
| Tarefas longas | 29 (2320 ms) | 29 (2320 ms) |

Sem diferença mensurável: a extensão coletando (uma leitura de métricas e uma de janela por segundo) não alterou os quadros nem as tarefas longas da página. Uma primeira tentativa "com coleta" foi descartada: a sessão parou aos 30 s e a página mediu os outros 30 s sem coleta.

**Amostras da sessão com coleta** (66 amostras em 66,7 s, razão 0,990, `endReason` `user`):
- `longTasks`, `frames`, `ws`, `price`, `latency` e `watchers` preenchidos em 66 de 66 amostras.
- 32 tarefas longas em 66,7 s (esperado: 1 a cada 2 s), cada uma em **uma única** janela (no máximo 1 por janela; 32 janelas com tarefa): o travamento isolado aparece só na leitura que o cobre.
- 665 mensagens de WebSocket, 686 atualizações de preço, 665 latências (mediana abaixo de 1 ms no simulador), lista com 10 linhas.
- 1 evento `navigation` (o F5 do usuário), com `t` crescente depois dele.

**Privacidade:** busca por `123.456.789-09` (CPF do feed do simulador) e `SALDO-SECRETO-918273` (texto do `index.html`) em toda a pasta de dados do aplicativo: nenhuma ocorrência.

| # | Resultado | Evidência |
| --- | --- | --- |
| 12 | Passou em parte | F5 gerou `navigation`, e `ws`, `price` e `latency` ficaram preenchidos depois dele. O desaparecimento visual do aviso de recarga não foi relatado pelo usuário; está coberto por testes do controlador |

**Pendente (aceite da etapa 5):** amostras completas no home broker real, com conta de teste. Fica junto da tarefa 0.4.
