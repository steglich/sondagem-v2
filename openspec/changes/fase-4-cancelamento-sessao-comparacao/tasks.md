# Tasks

> Pré-requisito: fases 1 a 3 concluídas. Leia `design.md` inteiro antes de começar. Caminhos relativos à raiz do repositório; comandos `npm` sempre na raiz.

## 1. Preparação

- [ ] 1.1 Rodar `npm test` e `npm run check`. Verificação: os dois terminam com código 0 (se falharem, parar: as fases anteriores não estão íntegras).

## 2. Cancelamento (backend)

- [ ] 2.1 Criar `backend/lib/abort.js` (design D1). Verificação: `npm run check` passa.
- [ ] 2.2 Alterar `backend/runner.js`: `controllers`, `cancelRun`, novo `executeRun` e `loginGate(run, signal)` (design D2). Nesta tarefa, deixe `checkSession` como `async () => {}` e não importe `session-check.js` ainda (entra no grupo 3). Verificação: `npm run check` e `npm test` passam (os testes antigos continuam verdes).
- [ ] 2.3 Alterar `scenarios/load.js` e `scenarios/leak.js` para usar `ctx.checkpoint`, `ctx.sleep` e `ctx.withReauth` (design D3). Verificação: `npm test` passa; `grep -n "waitForTimeout(800)" backend/scenarios/leak.js` não encontra nada.
- [ ] 2.4 Acrescentar a rota `POST /api/runs/:id/cancel` em `server.js` (design D5). Verificação: com a API no ar, `curl -s -o /dev/null -w "%{http_code}" -X POST http://localhost:3000/api/runs/nao-existe/cancel` imprime `404`.
- [ ] 2.5 Acrescentar `/lento`, `state`, `/painel` e `/entrar` ao fixture e criar `backend/tests/cancel.test.js` com os casos da tabela de D8. Verificação: `npm test` passa com todos os casos de cancelamento.

## 3. Sessão expirada (backend)

- [ ] 3.1 Criar `backend/lib/session-check.js` e ligar `ctx.checkSession` de verdade em `runner.js` (design D2 e D4). Verificação: `npm run check` passa.
- [ ] 3.2 Validar `loginUrlPattern` em `lib/validation.js` (design D4) e acrescentar casos em `tests/validation.test.js` (ausente → `null`; texto → guardado; número → erro). Verificação: `npm test` passa.
- [ ] 3.3 Acrescentar as chamadas `ctx.checkSession(page)` em `load.js` e `leak.js` nos pontos indicados em design D3. Verificação: `grep -c "checkSession" backend/scenarios/load.js backend/scenarios/leak.js` mostra pelo menos 1 em `load.js` e 2 em `leak.js`.
- [ ] 3.4 Criar `backend/tests/session-expiry.test.js` com os casos da tabela de D8. Verificação: `npm test` passa com todos os casos de sessão expirada.

## 4. Comparação (backend)

- [ ] 4.1 Criar `backend/lib/compare.js` (design D6). Verificação: `npm run check` passa.
- [ ] 4.2 Acrescentar a rota `GET /api/runs/compare` em `server.js`, **antes** de `GET /api/runs/:id` (design D5). Verificação: com a API no ar, `curl -s -o /dev/null -w "%{http_code}" "http://localhost:3000/api/runs/compare?a=x"` imprime `400` (e não 404).
- [ ] 4.3 Criar `backend/tests/compare.test.js` com os casos da tabela de D8. Verificação: `npm test` passa com todos os casos de comparação.

## 5. Interface

- [ ] 5.1 Atualizar `api.service.ts`, `labels.ts` e `chart.ts` (design D7). Verificação: `npm run check` passa.
- [ ] 5.2 Cancelamento e padrão de login na tela: `FINAL_STATUSES`, `isActive`, `cancel()`, campo `login-url-pattern`, botão `cancel`, avisos `partial-*`, estilos (design D7). Verificação: `npm run check` passa; com `npm run dev`, criar uma execução de 10 repetições e clicar em "Cancelar" → selo "Cancelada" e botão some.
- [ ] 5.3 Comparação na tela: `selected`, `toggleSelected`, `compare()`, `comparePoints`, `fmtPct`, caixas `compare-check`, botão `compare` e painel `compare-panel` com tabela, bloco de vazamento, gráfico sobreposto e avisos (design D7). Verificação: `npm run check` passa; com duas execuções concluídas da mesma URL, "Comparar" mostra o painel com A (mais antiga) e B (mais recente).
- [ ] 5.4 Acrescentar os passos 8 e 9 em `scripts/ui-smoke.mjs` (design D8). Verificação: com `npm run dev` rodando, `node scripts/ui-smoke.mjs` imprime `OK`.

## 6. Verificação integrada e documentação

- [ ] 6.1 Pela tela, comparar duas execuções de vazamento da mesma URL com limites diferentes (ex.: 0,1 e 0,5). Verificação: o painel mostra o aviso de configuração diferente e os dois gráficos de heap sobrepostos; com limites iguais, nenhum aviso.
- [ ] 6.2 (Exige ambiente gráfico) Cancelar pela tela uma execução em "Aguardando login". Verificação: a janela de login fecha, o selo vira "Cancelada" e o arquivo em `backend/data/sessions/` do host não muda de data de modificação. Sem ambiente gráfico: registrar como pendente para o usuário.
- [ ] 6.3 Atualizar o `README.md`: rotas `cancel` e `compare`, campo `loginUrlPattern`, status `cancelled`, como funciona a detecção de sessão expirada (duas verificações, só com sessão, limite de 2 reautenticações) e como comparar pela tela. Verificação: os exemplos de `curl` do README para `cancel` e `compare`, copiados como estão, respondem com os códigos descritos.
- [ ] 6.4 Rodar `npm run check`, `npm test`, `npm run build` e `git status`. Verificação: os três comandos terminam com código 0 e `git status` não lista arquivos gerados.

## Workflow follow-up

- Arquivar esta change (`/opsx:archive`) antes de iniciar `fase-5-home-broker-observacao`.
