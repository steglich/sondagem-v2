# Proposal

## Why

O repositório está vazio: só existe o documento "Sondagem — documentação de construção". Antes de qualquer tela ou cenário avançado, o projeto precisa de uma base que rode: o monorepo, uma API que cria e guarda execuções e o primeiro teste real (carregamento de página). Esta é a fase 1 de 6 e todas as outras dependem dela.

## What Changes

- Cria o monorepo com workspaces do npm e Turborepo (`package.json`, `turbo.json`, `.gitignore` na raiz) e os scripts `dev`, `build`, `check` e `test`.
- Cria o pacote `backend` (Node.js 20+, ES Modules, Express, Playwright).
- Cria a API HTTP em `/api`: `POST /api/runs`, `GET /api/runs`, `GET /api/runs/:id`, com CORS liberado para `http://localhost:4200`.
- Valida cada pedido antes de criar a execução (URL http/https, pelo menos um teste, repetições de 1 a 10) e responde 400 com `{ "error": "<texto>" }`.
- Guarda execuções em memória e em `backend/data/runs/<id>.json`; recarrega do disco ao iniciar.
- Executa as execuções em fila, uma por vez, com os status `queued`, `running`, `done` e `failed`, e log por execução.
- Implementa o teste de **carregamento** (`load`): N medições a frio com Chromium do Playwright e mediana de TTFB, FCP, DOMContentLoaded, Load, heap JavaScript e nós DOM.
- Cria um registro de cenários (um arquivo por cenário) para que as próximas fases só acrescentem arquivos.

Fora desta fase (ficam para as próximas): teste de vazamento e login (fase 2), frontend (fase 3), cancelamento/sessão expirada/comparação (fase 4), cenários de home broker (fases 5 e 6). Nesta fase o campo `requireLogin` é aceito e guardado, mas não tem efeito.

## Capabilities

### New Capabilities
- `dev-workspace`: organização do monorepo e comandos de desenvolvimento (`dev`, `build`, `check`, `test`) executados a partir da raiz.
- `run-management`: ciclo de vida de uma execução pela API — criação com validação, fila, status, log, persistência, listagem e consulta.
- `load-measurement`: teste de carregamento a frio de uma página e cálculo das medianas.

### Modified Capabilities

Nenhuma (não existe spec anterior).

## Impact

- Arquivos novos na raiz: `package.json`, `turbo.json`, `.gitignore`.
- Pasta nova `backend/` com `package.json`, `server.js`, `runner.js`, `lib/`, `scenarios/`, `scripts/`, `test/`.
- Dependências novas: `turbo` (raiz, dev), `express`, `cors`, `playwright` (backend).
- Requer baixar o Chromium do Playwright (`npx playwright install --with-deps chromium`), o que pode pedir senha de administrador no Linux.
- Porta 3000 passa a ser usada pela API.
