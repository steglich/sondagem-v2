# Proposal

## Why

Até a fase 2 o Sondagem só pode ser usado por `curl`. O objetivo do produto é que a pessoa informe a URL, marque os testes e acompanhe progresso e resultados numa interface. Esta é a fase 3 de 6 e entrega essa interface para tudo o que o backend já faz.

**Pré-requisito:** `fase-1-fundacao-monorepo-api` e `fase-2-vazamento-e-login` concluídas e arquivadas.

## What Changes

- Novo pacote `frontend` (Angular 18, componentes standalone, sem roteamento), incluído nos workspaces do monorepo. `npm run dev` passa a subir API e interface juntas.
- Formulário: URL, "exige login", testes (carregamento, vazamento), repetições, ações, seletor da ação e limite (MB por ação).
- Acompanhamento: após criar a execução, a tela consulta a API a cada segundo e para quando a execução termina.
- Painel da execução: selo de status, mensagem de erro, log, tabela das medições de carregamento com a mediana, tabela e gráfico SVG (linha) do heap do vazamento, inclinação e veredito.
- Login: com status `waiting_login`, aparece o botão "Já fiz login, continuar".
- Histórico: lista das execuções, mais recente primeiro; clicar abre a execução no painel.
- Erros da API (400, falha de rede) aparecem em texto na tela.
- Script de fumaça `scripts/ui-smoke.mjs` que valida o fluxo principal com Playwright.

Fora desta fase: botão cancelar, campo "padrão de URL de login", comparação (fase 4); campos e painéis de home broker (fases 5 e 6).

## Capabilities

### New Capabilities
- `web-ui`: interface web do Sondagem — formulário de nova execução, acompanhamento em tempo quase real, painel de resultados, confirmação de login e histórico.

### Modified Capabilities

Nenhuma.

## Impact

- Pasta nova `frontend/` (gerada pelo Angular CLI 18) e arquivo novo `scripts/ui-smoke.mjs`.
- Alterados: `package.json` da raiz (workspace `frontend`), `package-lock.json`, `README.md`.
- Dependências novas: Angular 18 e suas ferramentas de build.
- Porta 4200 passa a ser usada pela interface. Nenhuma mudança na API.
- Angular 18 suporta oficialmente Node 18.19+, 20.11+ e 22; em versões mais novas do Node o CLI pode avisar ou recusar (ver riscos no design).
