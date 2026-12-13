# Viabilidade da extensão (etapa 0)

Resultados dos testes descartáveis que validam as hipóteses de D1, D2 e D8 do `design.md`.
Só contagens e comportamentos; nenhum dado de conta, URL ou conteúdo de página.

## 0.3 — Simulador (`npm run sim -w backend`)

Extensão descartável fora do repositório, carregada de `\\wsl.localhost\Ubuntu\...`. Os resultados chegam por WebSocket a um coletor no WSL2 (`ws://127.0.0.1:47900`), o que já testa o item 4.

Chrome 158 (Windows), service worker com `bootId` único por execução; coletor em `127.0.0.1:47900`. Evidências são linhas do `log.jsonl` do coletor, com contagens apenas.

| # | Hipótese | Resultado | Evidência |
| --- | --- | --- | --- |
| 1 | Chrome aceita carregar a extensão de `\\wsl.localhost` (D16) | **Passou** | Extensão carregada e service worker ativo; sem cópia para o Windows |
| 2 | `addScriptToEvaluateOnNewDocument` roda antes dos scripts da página após F5 e vê o WebSocket (D1) | **Passou** | `scriptsNaInjecao: 0`, `readyState: loading`, `construidos: 2`, `mensagens: 78`, `bytes: 3908` |
| 3 | `Runtime.evaluate` funciona no documento atual (D1) | **Passou** | `evaluate_documento_atual` devolveu `object`; a sonda foi lida |
| 4 | Service worker abre `ws://127.0.0.1` no WSL2 sem permissão de host (D2) | **Passou** | Conexão aceita com manifest sem `host_permissions`; `Origin` recebido: `chrome-extension://<id>` |
| 5 | Service worker segue ativo por 10 min (D2) | **Passou** | 30 pings, mesmo `bootId`, de 19:17:03 a 19:26:43 UTC (9 min 40 s), maior lacuna 20,009 s (intervalo do ping), depurador anexado o tempo todo |
| 6 | `attach` funciona com DevTools aberto (D8) | **Passou** | DevTools já aberto antes de Anexar (confirmado pelo usuário); `attach_ok`, script registrado e `evaluate` sem erro |
| 7 | `alert` continua normal com `Page.enable` (D8) | **Passou** | `dialogo_abriu` (`alert`) e `dialogo_fechou` (`result: true`) |
| 8 | Aviso de saída continua normal (D8) | **Passou** | `dialogo_abriu` (`beforeunload`) e `dialogo_fechou` (`result: true`) |

Observações:

- `onDetach` chega com `reason: canceled_by_user` quando o usuário cancela pela barra do Chrome (confirma o tratamento de D8).
- Um segundo `attach` na mesma aba falha com "Another debugger is already attached"; o código real deve tratar o estado `running` antes de anexar.
- Armadilha do teste: anexar a uma aba que não é a do simulador (por exemplo, outra página aberta) produz sondas sem WebSocket. A extensão deve sempre mostrar em qual aba está anexada.
- Nada foi enviado ao simulador além de navegação normal; só contagens foram registradas.

**Conclusão:** D1, D2 e D8 confirmados no simulador. `design.md` não precisa mudar.

## 0.4 — Home broker real

_Pendente._ Repetir os itens 2 a 8, com conta de teste e sem enviar nada.
