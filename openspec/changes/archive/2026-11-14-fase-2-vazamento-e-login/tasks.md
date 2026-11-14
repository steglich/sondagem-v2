# Tasks

> Pré-requisito: fase 1 concluída. Leia `design.md` inteiro antes de começar. Caminhos relativos à raiz do repositório; comandos `npm` sempre na raiz.

## 1. Preparação

- [x] 1.1 Rodar `npm test` e `npm run check` antes de alterar qualquer arquivo. Verificação: os dois terminam com código 0 (se falharem, parar: a fase 1 não está íntegra).

## 2. Teste de vazamento

- [x] 2.1 Acrescentar `linearSlope` em `backend/lib/stats.js` e `numberField`/`textField` em `backend/lib/fields.js` (design D2). Verificação: `npm run check` passa e os testes existentes continuam passando.
- [x] 2.2 Criar `backend/scenarios/leak.js` (design D3) e registrar em `backend/scenarios/index.js`. Verificação: `node -e "import('./backend/scenarios/index.js').then(m=>console.log(Object.keys(m.SCENARIOS)))"` imprime `[ 'load', 'leak' ]`.
- [x] 2.3 Acrescentar as rotas `/leak` e `/no-leak` e o campo `baseUrl` ao fixture (design D7). Verificação: `npm run check` passa.
- [x] 2.4 Criar `backend/tests/leak.test.js` com todos os casos da tabela de D7. Verificação: `npm test` passa, incluindo `verdict === 'suspect'` na página que vaza e `'ok'` na que não vaza.

## 3. Login sob demanda

- [x] 3.1 Criar `backend/lib/sessions.js` (design D4). Verificação: `node -e "import('./backend/lib/sessions.js').then(m=>console.log(m.sessionPath('http://localhost:4300/x')))"` imprime um caminho terminado em `sessions/localhost_4300.json`.
- [x] 3.2 Alterar `backend/runner.js`: `ACTIVE`, `pendingLogins`, `continueRun`, `loginGate`, chamada em `executeRun` e sessão em `ctx.newContext` (design D5). Verificação: `npm run check` passa e os testes da fase 1 continuam passando.
- [x] 3.3 Acrescentar a rota `POST /api/runs/:id/continue` em `backend/server.js`, antes do 404 de `/api` (design D6). Verificação: com a API no ar, `curl -s -o /dev/null -w "%{http_code}" -X POST http://localhost:3000/api/runs/nao-existe/continue` imprime `404`.
- [x] 3.4 Acrescentar a rota `/app` ao fixture e criar `backend/tests/login.test.js` com todos os casos da tabela de D7. Verificação: `npm test` passa com todos os casos de login.

## 4. Verificação integrada e documentação

- [x] 4.1 Com a API no ar e ambiente gráfico disponível, criar uma execução com `requireLogin: true` para uma página qualquer; conferir que a janela abre e que `GET /api/runs/<id>` mostra `waiting_login`; chamar `continue`. Verificação: `continue` responde 204, a janela fecha, a execução termina `done` e surge um arquivo em `backend/data/sessions/`. (Sem ambiente gráfico: registrar no relatório final que esta verificação ficou pendente para o usuário.)
- [x] 4.2 Repetir o passo 4.1 e fechar a janela de login à mão antes de confirmar. Verificação: a execução termina `failed` com `error` igual a `A janela de login foi fechada antes da confirmação.` e um `continue` posterior responde 409. (Mesma ressalva de ambiente gráfico.)
- [x] 4.3 Atualizar o `README.md`: campos novos do `POST /api/runs` (`leakIterations`, `actionSelector`, `leakThresholdMB`, `requireLogin`), rota `continue`, como calibrar o limite (linha de base ×10, piso 0,1), aviso de que `backend/data/sessions/` contém cookies e de usar só contas de teste, e que o login exige ambiente gráfico. Verificação: o exemplo de `curl` de vazamento do README, copiado como está, cria uma execução (status 201).
- [x] 4.4 Rodar `npm run check`, `npm test` e `git status`. Verificação: os dois comandos terminam com código 0 e `git status` não lista nada de `backend/data/`.

## Workflow follow-up

- Arquivar esta change (`/opsx:archive`) antes de iniciar `fase-3-frontend-angular`.
