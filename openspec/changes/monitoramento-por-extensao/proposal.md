# Proposal

## Why

Hoje o Sondagem só mede páginas abertas por ele mesmo, num Chromium controlado pelo Playwright, com cliques automáticos. Isso não representa a experiência de quem usa o home broker no próprio Chrome e esbarra em login e proteções contra automação. Esta change passa a medir a navegação real do usuário, feita à mão, e mostra o relatório num aplicativo desktop local.

Documento-base: [`docs/extensao-monitoramento.md`](../../../docs/extensao-monitoramento.md). As correções feitas sobre ele estão em `design.md` (D1 a D16). Em caso de divergência, vale esta change.

**Pré-requisito:** fases 1 a 6 arquivadas (já cumprido).

## What Changes

- **Extensão do Chrome (Manifest V3)** em `extension/`: conecta ao aplicativo, anexa o CDP à aba escolhida, coleta métricas a cada segundo, envia lotes e desconecta. Só observa: não clica, não digita, não navega.
- **Aplicativo desktop em Tauri v2 (Rust)** em `src-tauri/`: recebe as medições por WebSocket em `127.0.0.1`, valida, grava, detecta problemas, gera relatórios e compara sessões.
- **Pareamento** por código entre extensão e aplicativo, com validação da origem da conexão.
- **Interface Angular dentro do aplicativo**: pareamento, sessão ao vivo, sessões, relatório e comparação, alimentadas por comandos e eventos do Tauri.
- **Ação marcada pelo usuário** e **coleta de lixo forçada**, pelo popup da extensão.
- Instrumentação da página ajustada para sessões longas, abas ocultas e quadros por janela de tempo.
- **BREAKING**: saem a API HTTP (`/api/runs`), o runner com Playwright, os cenários automatizados (carregamento, vazamento e os 14 de home broker), o login sob demanda, a detecção de sessão expirada com reautenticação e o formulário de execução. As execuções gravadas em `backend/data/` deixam de ter leitor; os arquivos não são apagados.
- **BREAKING**: sai o bloqueio de requisições de escrita. Ele protegia contra cliques automáticos. Agora o usuário age sozinho no próprio Chrome, e a extensão não intercepta requisições.

A remoção é a última etapa. Até lá, o sistema atual continua funcionando.

Fora do escopo: Chrome Web Store, outros navegadores, build para Windows, ação automática na página, envio de dados para fora da máquina, instalador assinado.

## Capabilities

### New Capabilities

- `extension-pairing`: código de pareamento, origem aceita e autorização da extensão a falar com o aplicativo.
- `extension-monitoring`: início e fim do monitoramento na aba, coleta periódica, ação marcada, coleta de lixo forçada, popup e opções.
- `monitor-protocol`: mensagens entre extensão e aplicativo, validação, confirmação de lotes, limites, reconexão e encerramento.
- `monitor-session-storage`: gravação das sessões em disco, recuperação após queda, retenção e exclusão.
- `session-report`: resumo, problemas detectados e notas de uma sessão, parcial ou final.
- `session-comparison`: comparação de duas sessões encerradas.
- `monitor-ui`: telas do aplicativo e comportamento da janela.

### Modified Capabilities

- `broker-instrumentation`: a instrumentação passa a ser instalada durante o monitoramento, suporta sessões longas e ignora aba oculta; saem a configuração via API e o trace.
- `read-only-safety`: sai o bloqueio de escrita; entram a garantia de que a extensão não age e a regra de só números e rótulos no novo fluxo.
- `dev-workspace`: comandos e pastas passam a cobrir extensão e aplicativo, sem backend.
- `web-ui`, `run-management`, `run-cancellation`, `run-comparison`, `load-measurement`, `leak-detection`, `login-gate`, `session-expiry-detection`, `broker-observation-scenarios`, `broker-interaction-scenarios`: todos os requisitos são removidos, pois dependem do modelo de execuções automatizadas.

## Impact

- **Novo**: `extension/`, `src-tauri/`, telas novas em `frontend/src/app/`.
- **Alterado**: `backend/instrumentation/page-script.js` (depois movido para `extension/src/`), `frontend/` (rotas, serviço, build), `package.json`, `turbo.json`, `.gitignore`, `README.md`, `openspec/config.yaml`.
- **Removido na última etapa**: `backend/`, `scripts/ui-smoke.mjs`, Playwright, Express e cors. O simulador de home broker é preservado em `extension/sim/`.
- **Dependências novas**: Rust estável, Tauri v2, axum, tokio, serde, subtle, sha2 e afins; `@tauri-apps/api` e `@tauri-apps/cli`.
- **Ambiente**: o projeto continua no WSL2, para desenvolvimento, build e testes; Rust e WebKitGTK 4.1 já estão instalados. O Chrome do Windows (120 ou superior) conecta ao aplicativo por `127.0.0.1`.
- **Perda de cobertura**: não haverá mais medição a frio repetida nem cenários reproduzíveis sem pessoa. É uma decisão explícita do documento-base.
