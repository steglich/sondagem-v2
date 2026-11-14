# Proposal

## Why

A fase 5 mede o home broker parado, só observando. Mas boa parte do que o usuário sente está nas interações: trocar de ativo, mudar o intervalo do gráfico, buscar um papel, navegar entre telas, rolar listas grandes — e é nelas que vazamentos de interface aparecem. O documento-fonte lista dez cenários desse tipo (itens 4 a 7 e 9 a 14). Esta é a fase 6 de 6 e fecha o escopo do documento.

**Pré-requisito:** fases 1 a 5 concluídas e arquivadas.

## What Changes

- **Medição de interação**: primitiva na instrumentação que mede o tempo entre o evento de entrada (clique ou tecla) e a primeira mudança visível na área indicada (mutação no DOM ou desenho em `canvas`), mais dois quadros de animação.
- **Clique seguro**: antes de clicar em qualquer elemento, o sistema recusa os que parecem ações de conta (ordem, transferência, saque, cadastro, senha) e nunca digita em campo de senha.
- **Dez cenários novos**:
  - `broker-ticker-switch` — Troca de ativos
  - `broker-chart-interval` — Troca de intervalo do gráfico
  - `broker-search` — Busca de ativo
  - `broker-favorites` — Lista de favoritos
  - `broker-navigation` — Navegação entre telas
  - `broker-details` — Abrir e fechar detalhes
  - `broker-big-list` — Lista grande (rolagem)
  - `broker-sort-filter` — Ordenação e filtro
  - `broker-network-drop` — Queda e volta da rede
  - `broker-resize` — Redimensionamento
- Cenários repetitivos também medem heap e nós DOM a cada repetição e dão veredito de vazamento (`suspect`/`ok`) pela inclinação.
- Novos campos em `broker` (seletores de cada cenário, `iterations`, `leakThresholdMB`, `offlineSeconds`, `viewports` etc.).
- Simulador ampliado com todos os elementos necessários (lista de ativos, gráfico em canvas, busca, favoritos, menu, painel de detalhes, lista grande, tabela ordenável, reconexão).
- Interface: os dez cenários e seus campos entram na seção "Home broker"; o painel genérico passa a mostrar o veredito.

Fora do escopo (permanente): qualquer ação que envie dados ou mude o estado da conta — ordens, transferências, saques, cadastros, alteração de senha.

## Capabilities

### New Capabilities
- `broker-interaction-scenarios`: cenários de home broker que interagem com a página (cliques, digitação, rolagem, rede, tamanho de janela), a medição do tempo de resposta dessas interações, as travas de segurança dos cliques e o veredito de vazamento por repetição.

### Modified Capabilities

Nenhuma. As regras de `read-only-safety` e `broker-instrumentation` continuam valendo e são reaproveitadas.

## Impact

- Backend novo: `backend/scenarios/broker/interaction.js` e um arquivo por cenário (10), testes novos.
- Backend alterado: `instrumentation/page-script.js` (novas funções em `window.__sondagem`), `scenarios/broker/fields.js`, `lib/fields.js`, `scenarios/index.js`, `sim/public/*`, `sim/server.js`.
- Frontend alterado: `labels.ts`, `app.component.ts/.html`, `api.service.ts` (campo `verdict`), `scripts/ui-smoke.mjs`.
- API: novos ids de cenário e campos opcionais em `broker`. Sem quebra.
- O cenário de favoritos pode exigir um padrão em `allowWriteUrlPatterns` se a aplicação gravar favoritos no servidor; isso é decisão explícita do usuário.
