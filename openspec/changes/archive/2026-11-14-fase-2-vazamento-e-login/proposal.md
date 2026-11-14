# Proposal

## Why

A fase 1 entregou a API e o teste de carregamento, mas o Sondagem ainda não cumpre suas outras duas promessas centrais: detectar vazamento de memória e medir páginas que exigem login. Esta é a fase 2 de 6 e completa o backend da primeira versão descrita no documento-fonte.

**Pré-requisito:** `fase-1-fundacao-monorepo-api` concluída e arquivada.

## What Changes

- Novo teste **vazamento** (`leak`): abre a página uma vez, repete a mesma ação (clique em um seletor CSS) N vezes sem recarregar, força coleta de lixo, lê o heap e calcula a inclinação em MB por ação por regressão linear. Marca `suspect` quando a inclinação passa do limite.
- Novos campos aceitos em `POST /api/runs`: `leakIterations` (3 a 50, padrão 10), `actionSelector` (obrigatório quando `leak` está marcado) e `leakThresholdMB` (padrão 0,1).
- **Login sob demanda**: quando `requireLogin` é `true`, um Chromium visível abre na URL, a execução fica em `waiting_login` e espera a confirmação do usuário.
- Nova rota `POST /api/runs/:id/continue` (204, ou 409 se a execução não estiver aguardando login).
- A sessão (cookies e armazenamento local) é salva em `backend/data/sessions/<host>.json` e reutilizada automaticamente nas próximas execuções do mesmo host.
- A espera pelo login tem limite de 10 minutos e falha se a janela for fechada antes da confirmação.
- Novo status `waiting_login`.

Fora desta fase: frontend (fase 3), cancelamento e detecção automática de sessão expirada (fase 4).

## Capabilities

### New Capabilities
- `leak-detection`: teste de vazamento de memória por repetição de uma ação na mesma página, com inclinação do heap e veredito.
- `login-gate`: login manual sob demanda em janela visível, confirmação pela API e reaproveitamento da sessão salva por host.

### Modified Capabilities

Nenhuma. Os requisitos existentes de `run-management` e `load-measurement` continuam valendo; esta fase só acrescenta.

## Impact

- Arquivos novos: `backend/scenarios/leak.js`, `backend/lib/sessions.js`, testes novos.
- Arquivos alterados: `backend/scenarios/index.js`, `backend/lib/stats.js`, `backend/lib/fields.js`, `backend/runner.js`, `backend/server.js`, `backend/tests/helpers/fixture-server.js`, `README.md`.
- Nova pasta de dados `backend/data/sessions/` (já ignorada pelo git). **Os arquivos de sessão contêm cookies de autenticação**: nunca devem ser copiados para fora da máquina nem versionados.
- O login abre uma janela gráfica: exige ambiente com interface (no WSL2, WSLg).
