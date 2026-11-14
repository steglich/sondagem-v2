# Proposal

## Why

Com as fases 1 a 3 a primeira versão está completa, mas três dores ficam: uma execução longa ou travada no login não pode ser interrompida; quando a sessão expira, a ferramenta mede a tela de login sem avisar; e não há como responder "ficou melhor ou pior depois da mudança?". O documento-fonte lista esses três itens como "Recursos planejados" e próxima etapa. Esta é a fase 4 de 6.

**Pré-requisito:** fases 1, 2 e 3 concluídas e arquivadas.

## What Changes

- **Cancelamento**: nova rota `POST /api/runs/:id/cancel` (202 se ativa, 409 se já terminou, 404 se não existe). Interrompe medições, a espera de 800 ms e a espera pelo login; fecha os navegadores; novo status final `cancelled`; medições já feitas ficam salvas como resultado parcial. Botão "Cancelar" no painel.
- **Sessão expirada**: após cada navegação, e após cada ação do vazamento, o sistema verifica se caiu na tela de login (URL casa com o padrão configurado, ou há campo de senha visível). Se sim, descarta a medição, reabre o login sob demanda (`waiting_login`), salva a nova sessão e repete a medição. Novo campo opcional `loginUrlPattern` na API e "Padrão de URL de login" no formulário.
- **Comparação**: nova rota `GET /api/runs/compare?a=<id>&b=<id>` devolvendo as duas execuções, as diferenças (variação percentual das medianas de carregamento e diferença da inclinação do vazamento) e avisos quando a configuração difere. No histórico, marcar duas execuções concluídas e clicar em "Comparar" mostra tabelas lado a lado e os dois gráficos de heap sobrepostos.

Fora desta fase: cenários de home broker (fases 5 e 6).

## Capabilities

### New Capabilities
- `run-cancellation`: interrupção de uma execução ativa pela API e pela interface, com status `cancelled` e resultado parcial.
- `session-expiry-detection`: detecção de queda na tela de login durante os testes e reautenticação automática pelo fluxo de login sob demanda.
- `run-comparison`: comparação de duas execuções concluídas da mesma URL, com diferenças calculadas e avisos de configuração divergente.

### Modified Capabilities

Nenhuma. Os requisitos existentes continuam valendo; os novos status, campos e rotas são acréscimos descritos nas capacidades novas.

## Impact

- Backend novo: `backend/lib/abort.js`, `backend/lib/session-check.js`, `backend/lib/compare.js`, testes novos.
- Backend alterado: `runner.js`, `server.js`, `lib/validation.js`, `scenarios/load.js`, `scenarios/leak.js`, fixture de testes.
- Frontend alterado: `api.service.ts`, `labels.ts`, `chart.ts`, `app.component.ts/.html/.css`; `scripts/ui-smoke.mjs`.
- API: duas rotas novas, um campo novo opcional (`loginUrlPattern`), um status novo (`cancelled`), campo novo `partial` em resultados. Clientes antigos continuam funcionando.
- Contrato interno de cenário ganha `ctx.signal`, `ctx.checkpoint()`, `ctx.sleep()`, `ctx.checkSession()` e `ctx.withReauth()`; as fases 5 e 6 dependem deles.
