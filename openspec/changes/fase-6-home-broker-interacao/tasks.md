# Tasks

> Pré-requisito: fases 1 a 5 concluídas. Leia `design.md` inteiro antes de começar, e releia a regra de privacidade (design da fase 5, D4). Caminhos relativos à raiz do repositório; comandos `npm` sempre na raiz. Cada grupo de 4 em diante entrega um cenário completo com seu teste — é seguro parar entre grupos.

## 1. Preparação

- [ ] 1.1 Rodar `npm test` e `npm run check`. Verificação: os dois terminam com código 0 (se falharem, parar).

## 2. Simulador ampliado

- [ ] 2.1 Acrescentar a `backend/sim/public/index.html` os elementos de design D6 e a `backend/sim/server.js` a rota `POST /api/favorito`. Verificação: com `npm run sim -w backend`, `curl -s http://localhost:4300/ | grep -c 'class="ticker"'` imprime `5`.
- [ ] 2.2 Implementar em `backend/sim/public/app.js` os comportamentos da tabela de design D6 (incluindo reconexão do WebSocket, `?vazarTroca=1` e `?semReconexao=1`). Verificação: `npm run check` passa e os testes da fase 5 continuam passando (`npm test`).

## 3. Base de interação

- [ ] 3.1 Acrescentar a `backend/instrumentation/page-script.js` o código de design D2 (estado `pending`, `markActivity`, `changeSeen`, ouvintes, ganchos de canvas, trecho no `MutationObserver`, métodos `arm`, `result`, `closeSockets`, `priceUpdateAfter`). Verificação: `npm run check` passa; `grep -n "^import" backend/instrumentation/page-script.js` não encontra nada; `npm test` continua passando.
- [ ] 3.2 Acrescentar `percentile` em `lib/stats.js` e `listField` em `lib/fields.js`; ampliar `brokerConfig` com os tipos `number` e `list` e acrescentar as linhas de design D4 a `BROKER_FIELDS`. Verificação: `npm run check` passa.
- [ ] 3.3 Criar `backend/scenarios/broker/interaction.js` (design D3) e ajustar `item()` em `common.js` para aceitar `decimals`. Verificação: `npm run check` passa.
- [ ] 3.4 Criar `backend/tests/broker-interaction-unit.test.js` com os casos de design D7 que já são possíveis (`percentile`, `listField`, `timingItems`, `finishMemory`). Verificação: `npm test` passa.
- [ ] 3.5 Criar `backend/tests/broker-interaction.test.js` só com o cabeçalho (simulador, API, função de espera) e os casos finais de privacidade e de somente leitura. Verificação: `npm test` passa.

## 4. Troca de ativos e de intervalo

- [ ] 4.1 Criar `ticker-switch.js`, registrar `broker-ticker-switch` e acrescentar os casos "Troca de ativos", "Troca com vazamento", "Só um ativo", "Área errada" e "Cancelar" ao teste (design D5.1 e D7). Verificação: `npm test` passa com esses casos.
- [ ] 4.2 Criar `chart-interval.js`, registrar `broker-chart-interval` e acrescentar o caso "Intervalo". Verificação: `npm test` passa com esse caso.

## 5. Busca e favoritos

- [ ] 5.1 Criar `search.js`, registrar `broker-search` e acrescentar os casos "Busca" e "Busca em senha" (design D5.3). Verificação: `npm test` passa; `keysMeasured === 12` no caso de busca.
- [ ] 5.2 Criar `favorites.js`, registrar `broker-favorites` e acrescentar o caso "Favoritos" (design D5.4). Verificação: `npm test` passa; `sim.hits.favorito === 0` com o bloqueio ligado.

## 6. Navegação e detalhes

- [ ] 6.1 Criar `navigation.js`, registrar `broker-navigation` e acrescentar o caso "Navegação" (design D5.5). Verificação: `npm test` passa com esse caso.
- [ ] 6.2 Criar `details.js`, registrar `broker-details` e acrescentar os casos "Detalhes", "Clique seguro (ordem)" e "Clique seguro (formulário de senha)" (design D5.6 e D8). Verificação: `npm test` passa; nos dois casos de clique seguro `error` contém "ação de conta".

## 7. Lista grande, ordenação e filtro

- [ ] 7.1 Criar `big-list.js`, registrar `broker-big-list` e acrescentar o caso "Lista grande" (design D5.7). Verificação: `npm test` passa; `rowsStart === 5000`.
- [ ] 7.2 Criar `sort-filter.js`, registrar `broker-sort-filter` e acrescentar o caso "Ordenação e filtro" (design D5.8). Verificação: `npm test` passa com esse caso.

## 8. Rede e redimensionamento

- [ ] 8.1 Criar `network-drop.js`, registrar `broker-network-drop` e acrescentar os casos "Rede: reconecta" e "Rede: não reconecta" (design D5.9). Verificação: `npm test` passa; se `updatesDuringDrop > 0` aparecer, seguir a instrução do fim de design D7 (não afrouxar o teste; registrar o achado).
- [ ] 8.2 Criar `resize.js`, registrar `broker-resize` e acrescentar o caso "Redimensionamento" (design D5.10). Verificação: `npm test` passa com esse caso.
- [ ] 8.3 Completar `broker-interaction-unit.test.js` com `brokerConfig` de cada um dos dez cenários e acrescentar o caso "Validação" ao teste de integração. Verificação: `npm test` passa; `node -e "import('./backend/scenarios/index.js').then(m=>console.log(Object.keys(m.SCENARIOS).length))"` imprime `16`.

## 9. Interface

- [ ] 9.1 Atualizar `api.service.ts` (`verdict`) e `labels.ts` (dez rótulos) conforme design D9. Verificação: `npm run check` passa.
- [ ] 9.2 Acrescentar os dez cenários a `brokerScenarios`, os campos novos a `brokerFields` (com o tipo `lines`), o tratamento de `lines` em `submit()` e o aviso adicional (design D9). Verificação: `npm run check` passa; na tela, marcar "Troca de ativos" mostra os campos de seletor dos ativos, do gráfico, do código do ativo, repetições e limite.
- [ ] 9.3 Mostrar o veredito (`broker-verdict`) e células de texto nas tabelas do painel genérico (design D9). Verificação: `npm run check` passa; uma execução de troca de ativos contra o simulador mostra tabela, dois gráficos e o veredito.
- [ ] 9.4 Acrescentar o passo 11 em `scripts/ui-smoke.mjs` (design D9). Verificação: com `npm run dev` e `npm run sim -w backend` rodando, `node scripts/ui-smoke.mjs` imprime `OK`.

## 10. Fechamento

- [ ] 10.1 Revisão de privacidade: `grep -rnE "textContent|innerHTML|innerText|\.value\b|screenshot|page\.content" backend/scenarios/broker backend/instrumentation`. Verificação: toda ocorrência só compara ou mede tamanho dentro da página (`textOf`, `priceHasText`, `safeClick`); nenhuma devolve texto ao Node nem grava em resultado ou log.
- [ ] 10.2 Revisão de somente leitura: `grep -rnE "\.click\(|\.fill\(|keyboard\.type" backend/scenarios/broker`. Verificação: todo `.click(` de cenário está dentro de `safeClick` (ou é o clique no campo de busca já validado por `assertNotPassword`), e todo `.fill(`/`keyboard.type` é precedido por `assertNotPassword` no mesmo cenário.
- [ ] 10.3 Atualizar o `README.md`: os dez cenários de interação (o que cada um mede e os campos que usa), o clique seguro e suas palavras, a observação sobre favoritos e `allowWriteUrlPatterns`, as limitações (tick do gráfico sem `symbolSelector`, canvas em worker, reconexão em fechamento limpo, entrada sintética) e a tabela completa dos 16 cenários. Verificação: o exemplo de `curl` de troca de ativos do README, copiado como está com o simulador no ar, cria uma execução que termina `done`.
- [ ] 10.4 Rodar `npm run check`, `npm test`, `npm run build` e `git status`. Verificação: os três comandos terminam com código 0 e `git status` não lista arquivos gerados.

## Workflow follow-up

- Arquivar esta change (`/opsx:archive`): com ela, todo o escopo do documento de construção está entregue.
- Quando houver acesso a um home broker real com conta de teste, rodar cada cenário em horário de pregão, anotar os seletores usados e ajustar as constantes de espera de `interaction.js` se necessário.
