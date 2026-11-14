# Sondagem

O Sondagem mede a performance de páginas web e detecta vazamentos de memória. Você informa a URL, escolhe os testes e acompanha o progresso e os resultados numa interface.

O fluxo principal tem quatro etapas:

1. Você informa a URL e marca os testes desejados.
2. Se a página exige login, um navegador visível abre e você entra manualmente.
3. O sistema executa os testes com Playwright e mostra o progresso atualizado a cada segundo.
4. Os resultados ficam no painel e são salvos para consulta posterior.

O foco é a experiência de quem acompanha cotações, gráficos e tabelas em um home broker. O Sondagem **só observa**: não envia ordens, transferências, saques ou cadastros, e não grava conteúdo da página (saldo, posições, CPF) em resultados, logs ou arquivos.

## Situação do projeto

A **fase 1 está implementada**: monorepo, API de execuções (criação, validação, fila, persistência, listagem e consulta) e o teste de carregamento (`load`). Ainda não há interface; a API é usada por HTTP (veja [Como usar](#como-usar)). As fases 2 a 6 seguem planejadas. A construção foi dividida em seis fases, cada uma descrita como uma change do [OpenSpec](https://github.com/Fission-AI/OpenSpec) em [`openspec/changes/`](openspec/changes/), com proposta, especificações, design e lista de tarefas.

| Fase | Change | O que entrega |
| --- | --- | --- |
| 1 | [`fase-1-fundacao-monorepo-api`](openspec/changes/fase-1-fundacao-monorepo-api/) | Monorepo com Turborepo, API de execuções (validação, fila, persistência) e teste de carregamento |
| 2 | [`fase-2-vazamento-e-login`](openspec/changes/fase-2-vazamento-e-login/) | Teste de vazamento de memória, login sob demanda e sessão salva por host |
| 3 | [`fase-3-frontend-angular`](openspec/changes/fase-3-frontend-angular/) | Interface Angular: formulário, acompanhamento, painel de resultados e histórico |
| 4 | [`fase-4-cancelamento-sessao-comparacao`](openspec/changes/fase-4-cancelamento-sessao-comparacao/) | Cancelamento de execução, detecção de sessão expirada e comparação entre execuções |
| 5 | [`fase-5-home-broker-observacao`](openspec/changes/fase-5-home-broker-observacao/) | Bloqueio de escrita, instrumentação da página e cenários de observação (inicialização, sessão salva, streaming, livro de ofertas) |
| 6 | [`fase-6-home-broker-interacao`](openspec/changes/fase-6-home-broker-interacao/) | Cenários de interação (troca de ativo, busca, favoritos, navegação, rede, redimensionamento e outros) |

As fases são implementadas e arquivadas uma por vez, nessa ordem. O documento que deu origem ao plano é [`openspec/Sondagem — documentação de construção.md`](openspec/Sondagem%20—%20documentação%20de%20construção.md).

## Arquitetura planejada

Duas partes independentes que se comunicam por HTTP, num monorepo com workspaces do npm e Turborepo:

```
sondagem/
├── backend/     API (Express) e execução dos testes com Playwright
└── frontend/    interface em Angular 18
```

- **backend**: recebe os pedidos em `/api`, valida, enfileira e executa os testes no Chromium do Playwright; guarda execuções e sessões em `backend/data/`.
- **frontend**: formulário, painel e histórico; consulta a execução a cada segundo.

## Pré-requisitos

| Ferramenta | Para quê | Versão |
| --- | --- | --- |
| Node.js e npm | Rodar o backend e o build do Angular | 20 ou superior |
| Angular CLI | Criar e servir o frontend | 18 |
| Playwright | Controlar o Chromium nos testes | 1.47 ou superior |

O login sob demanda abre uma janela de navegador, então exige ambiente gráfico (no WSL2, o WSLg).

Tenha uma conta de teste para cada sistema que exija login. **Não use contas pessoais ou de clientes.**

## Como usar

Rode sempre na raiz do repositório.

### Instalação

```bash
npm install
```

```bash
npx playwright install --with-deps chromium
```

O segundo comando baixa o Chromium do Playwright e instala as bibliotecas do sistema (no Linux, pede senha de administrador). Se as bibliotecas já estiverem instaladas, `npx playwright install chromium` basta.

Rode o `npm install` sempre na raiz; rodá-lo dentro de `backend/` ou `frontend/` gera arquivos de lock separados.

### Comandos

| Comando | O que faz |
| --- | --- |
| `npm run dev` | Sobe a API em `http://localhost:3000` e a reinicia quando um arquivo do backend muda (a interface, na porta 4200, entra na fase 3) |
| `npm run check` | Verifica a sintaxe de todos os `.js` do backend |
| `npm test` | Roda os testes automatizados (abre o Chromium em modo sem interface) |
| `npm run build` | Nesta fase, igual ao `check` (o backend não gera artefatos) |

### Variáveis de ambiente

| Variável | Padrão | O que faz |
| --- | --- | --- |
| `PORT` | `3000` | Porta da API |
| `HOST` | `127.0.0.1` | Endereço em que a API escuta; mantenha local, pois a API abre o navegador em qualquer URL pedida |
| `SONDAGEM_HEADLESS` | (vazio) | Com `false`, o Chromium abre com janela visível |
| `SONDAGEM_DATA_DIR` | `backend/data` | Pasta onde as execuções são gravadas (`runs/<id>.json`) |

Exemplo: `SONDAGEM_HEADLESS=false npm run dev`.

### Exemplo pela API

Com `npm run dev` no ar, crie uma execução do teste de carregamento (o padrão são 3 medições; `loadRepeats` aceita de 1 a 10):

```bash
curl -s -X POST http://localhost:3000/api/runs -H "content-type: application/json" -d '{"url":"https://example.com","scenarios":["load"],"loadRepeats":3}'
```

A resposta traz o `id`. Consulte o progresso e os resultados (troque `<id>`):

```bash
curl -s http://localhost:3000/api/runs/<id>
```

Liste o histórico, da execução mais recente para a mais antiga:

```bash
curl -s http://localhost:3000/api/runs
```

A execução passa por `queued`, `running` e termina em `done` ou `failed` (com a mensagem em `error`). O resultado fica em `results.load`: as medições em `samples` e a mediana em `median` (`ttfbMs`, `fcpMs`, `domContentLoadedMs`, `loadMs`, `heapMB`, `domNodes`).

## Como implementar uma fase

Com o OpenSpec instalado e o Claude Code aberto na raiz do repositório:

```bash
/opsx:apply fase-1-fundacao-monorepo-api
```

Ao concluir todas as tarefas da fase, arquive-a com `/opsx:archive` antes de iniciar a próxima.

## Limitações conhecidas

1. O limite de vazamento é uma heurística e deve ser calibrado com a linha de base de cada aplicação.
2. O carregamento a frio não representa um usuário que volta à página.
3. Os seletores CSS dependem da interface medida; se ela mudar, precisam ser atualizados.
4. Fora do horário de pregão não há cotações; os cenários de streaming precisam de feed simulado ou de horário de mercado.

## Licença

Copyright (C) 2026 steglich

Este programa é software livre: você pode redistribuí-lo e/ou modificá-lo sob os termos da **GNU Affero General Public License, versão 3**, conforme publicada pela Free Software Foundation.

Este programa é distribuído na esperança de que seja útil, mas SEM NENHUMA GARANTIA; sem sequer a garantia implícita de COMERCIALIZAÇÃO ou ADEQUAÇÃO A UM PROPÓSITO ESPECÍFICO. Veja o arquivo [LICENSE](LICENSE) para o texto completo.

Pela AGPL, quem oferecer uma versão modificada deste programa como serviço em rede também precisa disponibilizar o código-fonte correspondente aos usuários desse serviço.
