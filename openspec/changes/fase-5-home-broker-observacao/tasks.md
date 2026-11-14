# Tasks

> Pré-requisito: fases 1 a 4 concluídas. Leia `design.md` inteiro antes de começar — em especial D4 (regra de privacidade). Caminhos relativos à raiz do repositório; comandos `npm` sempre na raiz.

## 1. Preparação e simulador

- [ ] 1.1 Rodar `npm test` e `npm run check`. Verificação: os dois terminam com código 0 (se falharem, parar).
- [ ] 1.2 Acrescentar o script `sim` e a dependência de desenvolvimento `ws` em `backend/package.json` e rodar `npm install` na raiz (design D2). Verificação: `node -e "import('ws').then(()=>console.log('ok'))"` rodado em `backend/` imprime `ok`, e continua existindo um único `package-lock.json`.
- [ ] 1.3 Criar `backend/sim/server.js`, `backend/sim/public/index.html` e `backend/sim/public/app.js` conforme design D2. Verificação: `npm run sim -w backend` sobe em `http://localhost:4300`; `curl -s http://localhost:4300/ | grep -c 'id="preco"'` imprime `1`; `curl -s -o /dev/null -w "%{http_code}" http://localhost:4300/privado` imprime `302`.
- [ ] 1.4 Conferir o feed do simulador com um script de uma linha usando `ws` (conectar em `ws://localhost:4300/feed` e contar mensagens por 2 s). Verificação: chegam entre 10 e 30 mensagens em 2 s.

## 2. Somente leitura

- [ ] 2.1 Criar `backend/lib/write-guard.js` e validar `blockWrites`/`allowWriteUrlPatterns` em `lib/validation.js` (design D3). Verificação: `npm run check` passa.
- [ ] 2.2 Alterar `runner.js`: `blockedWrites` em `createRun`, `ctx.newContext` assíncrono com `installWriteGuard` e `saveRun` após cada cenário (design D3). Verificação: `npm test` passa (testes antigos continuam verdes).
- [ ] 2.3 Criar `backend/tests/write-guard.test.js` com os casos de design D10. Verificação: `npm test` passa; o caso com bloqueio ligado confirma `hits.ordem === 0`.

## 3. Instrumentação e campos

- [ ] 3.1 Criar `backend/instrumentation/page-script.js` com a função `pageInstrumentation` exatamente como em design D5. Verificação: `npm run check` passa e `grep -n "^import" backend/instrumentation/page-script.js` não encontra nada (a função não pode depender de imports).
- [ ] 3.2 Acrescentar `boolField` em `lib/fields.js`, criar `backend/scenarios/broker/fields.js` e trocar a junção de configurações em `lib/validation.js` (design D6). Verificação: `npm run check` passa.
- [ ] 3.3 Criar `backend/scenarios/broker/common.js` com as funções da tabela de design D7. Verificação: `npm run check` passa.
- [ ] 3.4 Criar `backend/tests/broker-fields.test.js` com os casos de validação de design D10 (sem o caso de `summarizeTrace`, que entra em 5.2). Verificação: `npm test` passa.

## 4. Cenários de observação

- [ ] 4.1 Criar `backend/scenarios/broker/startup.js` e registrar `broker-startup` em `scenarios/index.js` (design D8). Verificação: com API e simulador no ar, um `POST /api/runs` com `{"url":"http://localhost:4300/","scenarios":["broker-startup"],"broker":{"priceSelector":"#preco"}}` termina `done` com `results["broker-startup"].summary[0].value > 0`.
- [ ] 4.2 Criar `backend/scenarios/broker/streaming.js` (sem trace) e registrar `broker-streaming` (design D8). Verificação: o mesmo `POST` com `broker-streaming` e `"observeSeconds":10,"sampleIntervalSeconds":2` termina `done` com a série `heapMB` de 5 pontos.
- [ ] 4.3 Criar `backend/scenarios/broker/book.js` e registrar `broker-book` (design D8). Verificação: `POST` em `http://localhost:4300/?semLimite=1` com `bookSelector:"#book"`, `tradesSelector:"#negocios"` e 10 s termina `done` com `tradesRowsEnd > tradesRowsStart`.
- [ ] 4.4 Criar `backend/scenarios/broker/saved-session.js` e registrar `broker-saved-session` (design D8). Verificação: `POST` em `http://localhost:4300/privado` sem sessão salva termina `failed` com `error` contendo `Exige login`.
- [ ] 4.5 Criar `backend/tests/broker-observation.test.js` com todos os casos da tabela de design D10, exceto o de `captureTrace`. Verificação: `npm test` passa, incluindo os casos de privacidade e de somente leitura.

## 5. Trace opcional

- [ ] 5.1 Criar `backend/scenarios/broker/trace.js` com `summarizeTrace` e ligar `captureTrace` em `streaming.js` (design D9). Verificação: `npm run check` passa.
- [ ] 5.2 Acrescentar o caso de `summarizeTrace` (trace sintético) em `broker-fields.test.js` e o caso `captureTrace: true` em `broker-observation.test.js`. Verificação: `npm test` passa e nenhum arquivo de trace aparece na pasta de dados do teste.

## 6. Interface

- [ ] 6.1 Atualizar `api.service.ts` e `labels.ts` (design D11). Verificação: `npm run check` passa.
- [ ] 6.2 Formulário: `brokerScenarios`, `brokerFields`, estado, `visibleBrokerFields()`, mudanças em `submit()` e a seção `broker-section` com os campos e o aviso (design D11). Verificação: `npm run check` passa; na tela, marcar "Streaming de cotações" mostra os campos de preço, filtro e duração, e desmarcar os esconde.
- [ ] 6.3 Painel: `brokerResults`, `seriesPoints`, blocos `broker-result-<id>` com resumo, tabela e gráficos, e bloco `blocked-writes` (design D11). Verificação: `npm run check` passa; uma execução de streaming contra o simulador mostra resumo, dois gráficos e a lista de requisições bloqueadas.
- [ ] 6.4 Acrescentar o passo 10 em `scripts/ui-smoke.mjs` (design D11). Verificação: com `npm run dev` e `npm run sim -w backend` rodando, `node scripts/ui-smoke.mjs` imprime `OK`.

## 7. Fechamento

- [ ] 7.1 Revisão de privacidade: `grep -rnE "textContent|innerHTML|innerText|\.value\b|screenshot|page\.content" backend/scenarios/broker backend/instrumentation`. Verificação: toda ocorrência é uma das permitidas pela regra D4 (uso só de tamanho/comparação dentro da página); nenhuma devolve texto para fora da página.
- [ ] 7.2 Atualizar o `README.md`: seção "Home broker" com os quatro cenários, os campos de `broker`, `blockWrites`/`allowWriteUrlPatterns` (e o aviso sobre POST de leitura), como usar o simulador, a recomendação de `SONDAGEM_HEADLESS=false` para quadros, e as limitações (pregão, outro canal que não WebSocket, seletores, WebSocket não bloqueado). Verificação: o exemplo de `curl` de streaming do README, copiado como está com o simulador no ar, cria uma execução que termina `done`.
- [ ] 7.3 Rodar `npm run check`, `npm test`, `npm run build` e `git status`. Verificação: os três comandos terminam com código 0 e `git status` não lista arquivos gerados.

## Workflow follow-up

- Arquivar esta change (`/opsx:archive`) antes de iniciar `fase-6-home-broker-interacao`.
- Quando houver acesso a um home broker real (com conta de teste), rodar `broker-startup` e `broker-streaming` em horário de pregão e anotar quais `allowWriteUrlPatterns` foram necessários.
