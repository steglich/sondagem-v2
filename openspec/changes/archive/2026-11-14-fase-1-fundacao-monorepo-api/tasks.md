# Tasks

> Leia `design.md` inteiro antes de começar. Todos os caminhos são relativos à raiz do repositório. Rode os comandos `npm` sempre na raiz.

## 1. Monorepo

- [x] 1.1 Rodar `node -v` e `npm -v`; confirmar Node 20 ou superior e anotar a versão do npm. Verificação: os dois comandos imprimem versões e a do Node é >= 20.
- [x] 1.2 Criar `package.json` e `turbo.json` na raiz com o conteúdo exato de design D2 (trocando `<VERSAO_NPM>`) e conferir que o `.gitignore` já existente contém as linhas de D2 (não recriar `.gitignore`, `README.md` nem `LICENSE`). Verificação: `node -e "JSON.parse(require('fs').readFileSync('package.json','utf8'));JSON.parse(require('fs').readFileSync('turbo.json','utf8'))"` termina sem erro.
- [x] 1.3 Criar `backend/package.json` (design D3) e `backend/scripts/check.js` (design D4). Verificação: os dois arquivos existem e `node --check backend/scripts/check.js` termina sem erro.
- [x] 1.4 Rodar `npm install` na raiz. Verificação: existe `package-lock.json` na raiz, NÃO existe `backend/package-lock.json`, e `npx turbo --version` imprime 2.x.
- [x] 1.5 Rodar `npx playwright install --with-deps chromium` dentro de `backend/` (se pedir `sudo` e não for possível, parar e avisar o usuário). Verificação: `node -e "import('playwright').then(async p=>{const b=await p.chromium.launch();await b.close();console.log('ok')})"` rodado em `backend/` imprime `ok`.

## 2. Funções puras e validação

- [x] 2.1 Criar `backend/lib/paths.js`, `backend/lib/stats.js` e `backend/lib/fields.js` (design D6) e `backend/tests/stats.test.js` com os casos da tabela de D11. Verificação: `npm test` passa com os testes de `stats.test.js`.
- [x] 2.2 Criar `backend/scenarios/load.js` apenas com `id`, `validate` e um `run` vazio (`async run() {}`), e `backend/scenarios/index.js` (design D7). Verificação: `node -e "import('./backend/scenarios/index.js').then(m=>console.log(Object.keys(m.SCENARIOS)))"` imprime `[ 'load' ]`.
- [x] 2.3 Criar `backend/lib/validation.js` (design D6) e `backend/tests/validation.test.js` com os casos da tabela de D11. Verificação: `npm test` passa; cada caso de erro confere a mensagem exata do design.

## 3. Runner e teste de carregamento

- [x] 3.1 Criar `backend/runner.js` conforme design D9. Verificação: `npm run check` termina com código 0.
- [x] 3.2 Completar `backend/scenarios/load.js` com `computeMedian`, `measureOnce` e `run` (design D8). Verificação: `npm run check` termina com código 0.

## 4. API

- [x] 4.1 Criar `backend/server.js` conforme design D10. Verificação: `npm run dev` sobe e `curl -s http://localhost:3000/api/runs` devolve `[]` (com `backend/data/runs` vazia); encerrar o `dev` depois.
- [x] 4.2 Criar `backend/tests/helpers/fixture-server.js` e `backend/tests/api.test.js` com todos os casos da tabela de D11. Verificação: `npm test` passa com todos os casos.
- [x] 4.3 Conferir manualmente os erros: com a API no ar, `curl -s -o /dev/null -w "%{http_code}" -X POST http://localhost:3000/api/runs -H "content-type: application/json" -d '{"url":"https://example.com","scenarios":[]}'` imprime `400`. Verificação: o código impresso é 400.

## 5. Verificação integrada

- [x] 5.1 Com a API no ar, criar uma execução real: `curl -s -X POST http://localhost:3000/api/runs -H "content-type: application/json" -d '{"url":"https://example.com","scenarios":["load"]}'`, esperar e consultar `GET /api/runs/<id>`. Verificação: `status` é `done`, `results.load.samples` tem 3 entradas e `results.load.median.loadMs` é maior que 0. (Sem internet, usar qualquer página local.)
- [x] 5.2 Reiniciar a API e chamar `GET /api/runs`. Verificação: a execução do passo 5.1 continua na lista com status `done`.
- [x] 5.3 Rodar `npm run check`, `npm test` e `git status`. Verificação: os dois comandos terminam com código 0 e `git status` não lista nada de `backend/data/` nem `node_modules/`.
- [x] 5.4 Atualizar o `README.md` já existente na raiz (manter as seções de visão geral, fases e licença; trocar o aviso de "fase de planejamento" pelo estado real) acrescentando: pré-requisitos (Node 20+), instalação (`npm install`, `npx playwright install --with-deps chromium`), comandos (`dev`, `check`, `test`, `build`), variáveis de ambiente (`PORT`, `HOST`, `SONDAGEM_HEADLESS`, `SONDAGEM_DATA_DIR`) e um exemplo de `curl` para criar e consultar uma execução. Verificação: os comandos do README, copiados como estão, funcionam.

## Workflow follow-up

- Arquivar esta change (`/opsx:archive`) antes de iniciar `fase-2-vazamento-e-login`.
