# Tasks

> Leia `design.md` inteiro antes de começar. O número do grupo é o número da etapa (0 a 10). Uma etapa só começa quando a anterior cumpriu o seu **aceite**. Comandos `npm` sempre na raiz. Desenvolvimento, build e execução do aplicativo ficam no WSL2. Tarefas marcadas com **[Chrome]** usam o Chrome do Windows conectado ao aplicativo no WSL2 e exigem a participação do usuário. Estimativa total: cerca de 21 dias de trabalho.

## 0. Ambiente e prova de viabilidade (1 dia)

- [x] 0.1 Rodar `npm test` e `npm run check` no estado atual. Verificação: os dois terminam com código 0 (se falharem, parar).
- [x] 0.2 Conferir o ambiente no WSL2, onde o projeto continua (design D16): Rust, WebKitGTK 4.1 e WSLg já estão instalados. Verificação: um projeto Tauri v2 vazio, fora do repositório, compila e abre a janela pelo WSLg em modo de desenvolvimento, e o Chrome do Windows abre `http://127.0.0.1:4300` com `npm run sim -w backend` rodando no WSL2.
- [x] 0.3 **[Chrome]** Com uma extensão descartável, fora do repositório, carregada de uma pasta do WSL2 (`\\wsl.localhost\Ubuntu\...`), testar no simulador (`npm run sim -w backend`) as hipóteses de design D1, D2 e D8: `addScriptToEvaluateOnNewDocument` roda antes dos scripts da página após F5 e vê o WebSocket; `Runtime.evaluate` funciona no documento atual; o service worker abre `ws://127.0.0.1` num servidor do WSL2, sem permissão de host, e segue ativo por 10 min; `attach` com DevTools aberto; `alert` e aviso de saída continuam normais com `Page.enable`. Verificação: resultado de cada item registrado em `docs/viabilidade-extensao.md`.
- [ ] 0.4 **[Chrome]** Repetir os itens de 0.3 no home broker real, com conta de teste e sem enviar nada. Verificação: resultado registrado no mesmo arquivo, sem dados da conta.

**Aceite:** todas as hipóteses confirmadas, ou `design.md` atualizado antes de seguir. Se D1 falhar, parar e revisar o plano com o usuário.

## 1. Angular dentro do Tauri (1 dia)

- [x] 1.1 Criar `src-tauri/` (Tauri v2) com `tauri.conf.json` apontando para `../frontend/dist/frontend/browser` e `http://localhost:4200`; acrescentar `@tauri-apps/cli`, `@tauri-apps/api`, o script `app` e `target` no `.gitignore`. Verificação: `npm run app` abre a janela com a interface e `git status` não lista `target`.
- [x] 1.2 Adotar rotas com `withHashLocation()`, movendo o componente atual para a rota `execucoes` (design D13). Verificação: `npm run dev` continua criando execuções pelo navegador e `node scripts/ui-smoke.mjs` passa com as adaptações necessárias.
- [x] 1.3 Configurar a CSP, desligar `inlineCritical` e declarar comandos em `build.rs` e `capabilities/default.json` (design D13). Verificação: `npx tauri build --no-bundle` gera um executável que abre com estilos e sem erro de CSP no console.
- [x] 1.4 Criar `monitor.service.ts` e o comando `get_status`, devolvendo a versão do aplicativo. Verificação: a versão aparece na janela; chamar um comando não liberado é recusado.
- [x] 1.5 Incluir `cargo test` em `npm test` e documentar `npm run app` e os pré-requisitos no README. Verificação: `npm test` roda os testes JS e Rust e termina com código 0.

**Aceite:** o Angular carrega na janela, no build de produção, e um comando Rust responde.

## 2. Servidor e pareamento (2 dias)

- [x] 2.1 Escrever `fixtures/protocol/` com exemplos válidos e inválidos de todas as mensagens (design D6) e `protocol.rs`. Verificação: `cargo test protocol` aceita todos os válidos e recusa todos os inválidos, incluindo campo extra em cada nível.
- [x] 2.2 Implementar `pairing.rs`: gerar, guardar, regenerar e comparar em tempo constante (design D15). Verificação: `cargo test pairing` cobre formato, persistência, código errado e invalidação do anterior.
- [x] 2.3 Implementar `server.rs`: `127.0.0.1`, `Origin` exata, limite de 256 KB, prazo de 10 s para `hello` e atraso em erro. Verificação: `src-tauri/tests/connection.rs` cobre `welcome`, `pairing_invalid`, `protocol_mismatch`, 403 para outra origem, outra extensão e sem `Origin`, e mensagem antes do `hello`.
- [x] 2.4 Ler a porta de `settings.json` e tratar porta ocupada sem derrubar o aplicativo. Verificação: teste ocupa a porta e confere o aviso em `get_status`.
- [x] 2.5 Criar a tela Pareamento com `get_pairing_code`, `regenerate_pairing_code` e o evento `monitor://extension-status`. Verificação: um cliente de teste conecta e a tela passa a "conectado" sem recarregar; regenerar pede confirmação.

**Aceite:** specs `extension-pairing` e o requisito "Canal e versão" de `monitor-protocol` cobertos por testes, exceto o encerramento de sessões ao regenerar (etapa 3).

## 3. Sessão e gravação (2 dias)

- [x] 3.1 Implementar `state.rs` e `ingest.rs`: `session.start`, `batch`, `ack`, duplicata, limite de 200.000 eventos. Verificação: `cargo test ingest` cobre cada limite, texto em campo numérico e lote reenviado.
- [x] 3.2 Implementar `store.rs` (design D10). Verificação: `cargo test store` cobre última linha cortada, gravação antes do `ack`, gravação atômica e recusa de `../x` como identificador.
- [x] 3.3 Implementar `session.stop` com relatório mínimo (identificação, duração e contagens) e o encerramento ao regenerar o código. Verificação: um cliente de teste envia 120 amostras em lotes, recebe `report.ready`, e o disco tem 120 linhas e o relatório.
- [x] 3.4 Encerrar com `interrupted`, ao abrir, as sessões que ficaram abertas, e apagar as encerradas há mais de 30 dias. Verificação: testes com relógio injetado cobrem 29 e 31 dias e uma sessão aberta.
- [x] 3.5 Escrever o teste de privacidade: enviar CPF, saldo e query em campos extras, rótulos inválidos, caminho e host. Verificação: nenhum arquivo da pasta de dados nem o log contém os textos.

**Aceite:** specs `monitor-session-storage` e `monitor-protocol` cobertas, exceto retomada, `timeout` e encerramento pela interface (etapas 8 e 9).

## 4. Extensão: conectar, enviar, desconectar (3 dias)

- [x] 4.1 Criar o workspace `extension/` com manifest (design D2), chave fixa, ícones, `npm run build:extension` e o verificador de termos proibidos (design D14). Verificação: `npm run check` passa e falha ao incluir `Page.navigate` ou `<all_urls>` de propósito; o ID usado em `server.rs` é derivado da mesma chave.
- [x] 4.2 Mover `backend/sim/` para `extension/sim/` e ajustar os testes do backend. Verificação: `npm test` passa e `npm run sim -w extension` sobe o simulador na porta 4300.
- [x] 4.3 Implementar `lib/connection.js`: `hello`, `session.start`, lote em trânsito único, `ack`, reenvio em 10 s e `session.stop`. Verificação: `node --test` com WebSocket falso cobre o fluxo, o reenvio e cada erro; as mensagens geradas conferem com `fixtures/protocol/`.
- [x] 4.4 Implementar `lib/metrics.js` e `background.js`: máquina de estados, `attach` e `detach`, amostra por segundo com as métricas do CDP, lote a cada 5 s ou 60 eventos, e desfazer tudo quando o início falha. Verificação: testes com `chrome` falso cobrem início, parada, aba fechada, cancelamento na barra (sem reanexar) e falha de `attach`.
- [x] 4.5 Implementar a página de opções com validação e a regra de subdomínio. Verificação: testes cobrem domínio com protocolo, subdomínio e domínio parecido (`exemplo.com.br.outro.com`) recusado.
- [x] 4.6 Implementar o popup com os estados e textos da spec `extension-monitoring`. Verificação: teste da função que mapeia estado para botões e texto cobre todos os estados.
- [x] 4.7 **[Chrome]** Criar `extension/TESTES.md` com o roteiro do documento-base, seção 16.3, ajustado a este design, e executar os itens já possíveis no simulador. Verificação: resultado registrado no arquivo.

**Aceite:** 2 minutos no Chrome geram 120 amostras (tolerância de 5%), e "Parar" fecha a conexão e remove a barra de depuração.

## 5. Instrumentação da página (2 dias)

- [x] 5.1 Criar o teste de `page-script.js` com `window` falso, primeiro para o comportamento atual. Verificação: `npm test` passa antes de qualquer mudança no script.
- [x] 5.2 Fazer as mudanças de design D3. Verificação: testes cobrem mais de 20.000 mensagens, travamento isolado numa só janela, aba oculta, `startFrames` repetido e reinício com outra configuração; os testes atuais do backend continuam passando.
- [x] 5.3 Injetar o script no início e em novos documentos (design D1), incluir os campos na amostra e chamar `stop()` ao encerrar. Verificação: teste com `chrome` falso confere o script injetado com a configuração e descarta texto vindo de `takeWindow()`.
- [x] 5.4 Emitir `navigation` e `status`, encerrar com `left_domain` e mostrar o aviso de recarga. Verificação: testes cobrem query e fragmento removidos, saída do domínio sem envio do novo endereço e redirecionamento para o trecho de login.
- [x] 5.5 **[Chrome]** Medir no simulador, com tarefas longas provocadas, com e sem coleta ativa. Verificação: diferença registrada em `extension/TESTES.md`, e amostras com `longTasks`, `frames`, `ws`, `price` e `latency` preenchidos.

**Aceite:** amostras completas no simulador e no home broker real, e nenhum texto da página no disco (saldo e CPF do simulador).

## 6. Ação marcada e coleta forçada (1 dia)

- [ ] 6.1 Implementar marcar, concluir e cancelar ação (design D5), com rótulo e seletor lembrados por domínio. Verificação: testes cobrem resposta, sem resposta, nenhum gesto e página trocada.
- [ ] 6.2 Implementar "Forçar coleta" com `suspend`, `collectGarbage`, 300 ms de espera, leitura e `resume` garantido mesmo em erro. Verificação: testes cobrem índices 1 a 3 e `resume` após falha.
- [ ] 6.3 **[Chrome]** Executar 5 ações e 3 coletas no simulador. Verificação: 5 eventos `action` com duração não nula e compatível com o simulador e 3 eventos `gc`.

**Aceite:** contagens de 6.3 conferidas no `.jsonl`.

## 7. Relatório e comparação em Rust (3 dias)

- [ ] 7.1 Gerar `fixtures/stats-vectors.json` a partir de `backend/lib/stats.js`, com negativos, empates, vazios e nulos, e um teste JS que o confere. Verificação: `npm test` passa.
- [ ] 7.2 Portar `stats.rs` (design D11). Verificação: `cargo test stats` produz os mesmos valores para todos os vetores.
- [ ] 7.3 Implementar `thresholds.rs` e `problems.rs`. Verificação: cada uma das 10 regras tem teste positivo, negativo e no limite exato; arquivo inválido usa os padrões e gera aviso.
- [ ] 7.4 Implementar `report.rs`, parcial e final, com notas. Verificação: uma sessão fabricada com recarga entre coletas, seletor sem dados e métricas nulas bate com o JSON esperado.
- [ ] 7.5 Implementar `compare.rs`. Verificação: testes cobrem variação, A zero ou nulo, problemas só em A, só em B e em ambas, cada aviso e cada recusa.
- [ ] 7.6 Expor `list_sessions`, `get_session`, `get_report`, `compare_sessions` e `get_series` (redução a 600 pontos por faixa, com mínimo e máximo). Verificação: teste confere que um pico isolado em 7.200 pontos permanece na série.

**Aceite:** o relatório de uma sessão real confere com o cálculo à mão de pelo menos duas regras.

## 8. Telas (3 dias)

- [ ] 8.1 Adaptar `chart.ts` (x pelo tempo, nulos, redução) e criar o estilo comum das telas novas. Verificação: `node --test` cobre redução, pico preservado e lacunas.
- [ ] 8.2 Criar a tela Sessões, com encerrar e excluir (`close_session`, `delete_session`). Verificação: testes Rust cobrem excluir aberta (recusado) e aviso `session_closed` à extensão; a lista reflete as mudanças.
- [ ] 8.3 Criar a tela Relatório. Verificação: conferir sessões sem problemas, parcial, sem amostras e com todos os problemas.
- [ ] 8.4 Criar a tela Sessão ao vivo com os eventos `monitor://…`. Verificação: com um cliente de teste, a tela atualiza em até 1 s por lote, e abrir no meio mostra a série inteira.
- [ ] 8.5 Criar a tela Comparação. Verificação: a mais antiga aparece como A, e avisos e variações batem com o comando.
- [ ] 8.6 **[Chrome]** Implementar bandeja, "Sair" na bandeja e na interface com `app_closed`, e instância única (design D12). Verificação: no WSL2, fechar a janela mantém a coleta, abrir de novo mostra a janela existente e "Sair" gera o relatório; sem bandeja disponível, o aplicativo continua funcionando.
- [ ] 8.7 Testar `monitor.service.ts` com `invoke` falso em `npm run test:ui`. Verificação: o comando passa numa máquina com Chrome.

**Aceite:** todos os cenários da spec `monitor-ui` conferidos, com o resultado registrado em `extension/TESTES.md`.

## 9. Reconexão e interrupções (2 dias)

- [ ] 9.1 Implementar a retomada no aplicativo (token por hash, conexão nova substitui a antiga) e o `timeout` de 10 minutos. Verificação: testes com relógio injetado cobrem token errado, sessão inexistente, encerrada, retomada válida e expiração.
- [ ] 9.2 Implementar na extensão a fila persistida, as 5 tentativas, a retomada por alarme e o evento `dropped`. Verificação: testes cobrem service worker reiniciado com lote pendente, 100 lotes excedidos e falha final com a aba solta.
- [ ] 9.3 Tratar na extensão `session_closed`, `limit_exceeded`, `pairing_invalid` e `invalid_message` durante a coleta. Verificação: cada erro leva ao estado e ao texto corretos, sem laço de reconexão.
- [ ] 9.4 **[Chrome]** Executar o roteiro completo de `extension/TESTES.md`: matar o service worker, fechar o aplicativo no meio, regenerar o código e uma sessão de 1 hora no home broker real. Verificação: resultados registrados, sem perda de contagem na sessão longa.
- [ ] 9.5 Conferir a segurança. Verificação: o verificador da extensão passa, a porta só responde em `127.0.0.1`, o teste de privacidade passa e nenhuma conexão externa é aberta durante uma sessão.

**Aceite:** matar a extensão e reconectar mantém a sessão; sem reconexão, ela fecha em 10 minutos.

## 10. Remoção do Node e do Playwright (1 dia)

- [ ] 10.1 Pedir ao usuário a confirmação da remoção e criar a tag `v1-playwright`. Verificação: confirmação recebida e `git tag` lista a tag.
- [ ] 10.2 Mover `page-script.js` para `extension/src/` e os testes que ainda servem para `extension/tests/`. Verificação: `npm run build:extension` e `npm test` passam sem ler nada de `backend/`.
- [ ] 10.3 Remover `backend/` do controle de versão, `scripts/ui-smoke.mjs`, a rota `execucoes`, `api.service.ts`, rótulos sem uso e as dependências antigas; `npm run dev` passa a abrir o aplicativo. Não apagar `backend/data/` do usuário. Verificação: numa cópia limpa, `npm install`, `npm run check` e `npm test` passam.
- [ ] 10.4 Reescrever o `README.md` (instalação, pareamento, uso, limites, perfil e conta de teste, apagar `backend/data/`) e atualizar o `context` de `openspec/config.yaml`. Alinhar `docs/extensao-monitoramento.md` às correções de `design.md`. Verificação: seguir o README do zero numa cópia limpa leva a uma sessão com relatório.
- [ ] 10.5 Verificar o resultado final. Verificação: `git grep -il playwright -- ':!openspec' ':!docs'` e `git grep -il express -- ':!openspec' ':!docs'` só encontram menções históricas do README, e `openspec validate monitoramento-por-extensao --strict` passa.

**Aceite:** critério geral da seção 16.4 do documento-base cumprido e roteiro manual registrado.

## Workflow follow-up

- Arquivar a change depois da revisão. O arquivamento remove as dez specs esvaziadas (`retire_capabilities: true`).
- Conferir que `openspec/specs/` contém as sete specs novas e as três alteradas, e ajustar os textos de Purpose das alteradas, que ainda citam cenários e execuções.
