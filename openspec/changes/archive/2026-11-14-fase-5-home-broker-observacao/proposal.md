# Proposal

## Why

O alvo principal do Sondagem é a experiência de quem acompanha cotações, gráficos e tabelas num home broker. Carregamento e vazamento por clique (fases 1–4) não respondem "quanto demora para a primeira cotação aparecer?", "qual o atraso entre o mercado e a tela?" ou "a tela trava durante o streaming?". Esta é a fase 5 de 6: cria a base de segurança e de instrumentação para home broker e os quatro cenários que apenas **observam** a página. Os cenários que interagem com a página ficam na fase 6.

**Pré-requisito:** fases 1 a 4 concluídas e arquivadas.

## What Changes

- **Somente leitura**: bloqueio de requisições de escrita (métodos diferentes de GET/HEAD/OPTIONS) ligado por padrão quando há cenário de home broker, com lista de exceções por padrão de URL e registro do que foi bloqueado. Resultados e logs guardam apenas métricas — nunca conteúdo da página.
- **Instrumentação da página**, injetada antes do carregamento da aplicação: registro do horário das mensagens de WebSocket, das atualizações do elemento de preço, tarefas longas (acima de 50 ms) e quadros perdidos (intervalos acima de 33 ms).
- **Quatro cenários novos** (do documento-fonte, itens 1, 2, 3 e 8):
  - `broker-startup` — Inicialização: tempo até a primeira cotação.
  - `broker-saved-session` — Sessão salva: tempo até a tela principal ficar utilizável, já autenticado.
  - `broker-streaming` — Streaming: latência de atualização, tarefas longas, quadros perdidos, memória e DOM por uma janela de observação.
  - `broker-book` — Livro de ofertas e negócios: ritmo de atualização, tarefas longas, quadros perdidos e crescimento de linhas.
- Novo objeto `broker` em `POST /api/runs` (seletores, filtro de WebSocket, janela de observação) e campos `blockWrites` e `allowWriteUrlPatterns`.
- Análise opcional de tarefas longas por tipo (script, layout, pintura, coleta de lixo) a partir de um trace do navegador, sem gravar o trace.
- **Simulador de home broker** local (página + feed por WebSocket) para testes automatizados e para uso fora do horário de pregão.
- Interface: seção "Home broker" no formulário e painel genérico de resultados (resumo, tabela e gráficos) que servirá também à fase 6.

Fora desta fase: cenários de interação (troca de ativo, busca, favoritos, navegação, rede, redimensionamento etc. — fase 6); comparação de resultados de home broker.

## Capabilities

### New Capabilities
- `read-only-safety`: garantias de que o Sondagem só observa — bloqueio de escrita com exceções explícitas e ausência de conteúdo da página em resultados, logs e arquivos.
- `broker-instrumentation`: medições feitas dentro da página (WebSocket, elemento de preço, tarefas longas, quadros) e sua configuração.
- `broker-observation-scenarios`: cenários de home broker que observam sem interagir (inicialização, sessão salva, streaming, livro de ofertas) e seus resultados.

### Modified Capabilities

Nenhuma.

## Impact

- Backend novo: `backend/lib/write-guard.js`, `backend/instrumentation/page-script.js`, `backend/scenarios/broker/*.js`, `backend/sim/` (simulador), testes novos.
- Backend alterado: `runner.js` (`newContext` assíncrono com proteção de escrita), `lib/validation.js`, `lib/fields.js`, `scenarios/index.js`, `package.json` (script `sim`, dependência de desenvolvimento `ws`).
- Frontend alterado: `api.service.ts`, `labels.ts`, `app.component.ts/.html/.css`, `scripts/ui-smoke.mjs`.
- API: campos novos opcionais; novos ids de cenário; novo campo `blockedWrites` na execução. Sem quebra.
- Com o bloqueio ligado, aplicações que usam POST para **ler** dados (ex.: GraphQL) precisam de um padrão em `allowWriteUrlPatterns`, senão ficam sem dados.
- Porta 4300 usada pelo simulador (`npm run sim -w backend`).
