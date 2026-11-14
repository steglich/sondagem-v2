# Sondagem

O Sondagem mede a performance de páginas web e detecta vazamentos de memória. Você informa a URL, escolhe os testes e acompanha o progresso e os resultados numa interface.

O fluxo principal tem quatro etapas:

1. Você informa a URL e marca os testes desejados.
2. Se a página exige login, um navegador visível abre e você entra manualmente.
3. O sistema executa os testes com Playwright e mostra o progresso atualizado a cada segundo.
4. Os resultados ficam no painel e são salvos para consulta posterior.

O foco é a experiência de quem acompanha cotações, gráficos e tabelas em um home broker. O Sondagem **só observa**: não envia ordens, transferências, saques ou cadastros, e não grava conteúdo da página (saldo, posições, CPF) em resultados, logs ou arquivos.

## Situação do projeto

As **fases 1 a 4 estão implementadas**: monorepo, API de execuções (criação, validação, fila, persistência, listagem e consulta), teste de carregamento (`load`), teste de vazamento de memória (`leak`), login sob demanda com sessão salva por host, interface web em Angular, cancelamento, detecção de sessão expirada e comparação entre execuções (veja [Como usar](#como-usar)). As fases 5 e 6 seguem planejadas. A construção foi dividida em seis fases, cada uma descrita como uma change do [OpenSpec](https://github.com/Fission-AI/OpenSpec) em [`openspec/changes/`](openspec/changes/), com proposta, especificações, design e lista de tarefas.

| Fase | Change | O que entrega |
| --- | --- | --- |
| 1 | [`fase-1-fundacao-monorepo-api`](openspec/changes/fase-1-fundacao-monorepo-api/) | Monorepo com Turborepo, API de execuções (validação, fila, persistência) e teste de carregamento |
| 2 | [`fase-2-vazamento-e-login`](openspec/changes/fase-2-vazamento-e-login/) | Teste de vazamento de memória, login sob demanda e sessão salva por host |
| 3 | [`fase-3-frontend-angular`](openspec/changes/fase-3-frontend-angular/) | Interface Angular: formulário, acompanhamento, painel de resultados e histórico |
| 4 | [`fase-4-cancelamento-sessao-comparacao`](openspec/changes/fase-4-cancelamento-sessao-comparacao/) | Cancelamento de execução, detecção de sessão expirada e comparação entre execuções |
| 5 | [`fase-5-home-broker-observacao`](openspec/changes/fase-5-home-broker-observacao/) | Bloqueio de escrita, instrumentação da página e cenários de observação (inicialização, sessão salva, streaming, livro de ofertas) |
| 6 | [`fase-6-home-broker-interacao`](openspec/changes/fase-6-home-broker-interacao/) | Cenários de interação (troca de ativo, busca, favoritos, navegação, rede, redimensionamento e outros) |

As fases são implementadas e arquivadas uma por vez, nessa ordem. O documento que deu origem ao plano é [`openspec/Sondagem — documentação de construção.md`](openspec/Sondagem%20—%20documentação%20de%20construção.md).

## Arquitetura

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

### Subir tudo

```bash
npm run dev
```

Sobe a API em `http://localhost:3000` e a interface em **http://localhost:4200**. Abra a interface no navegador, informe a URL, marque os testes e clique em "Executar"; o painel acompanha a execução a cada segundo e o histórico lista as anteriores. Quando a execução pede login, faça o login na janela que abrir e clique em "Já fiz login, continuar".

A interface fala com a API pelo endereço `API_URL` em `frontend/src/app/api.service.ts`; troque ali se a porta da API mudar.

### Comandos

| Comando | O que faz |
| --- | --- |
| `npm run dev` | Sobe a API (porta 3000, reinicia quando um arquivo do backend muda) e a interface (porta 4200) em paralelo |
| `npm run check` | Verifica a sintaxe de todos os `.js` do backend e compila o frontend (`ng build`) |
| `npm test` | Roda os testes automatizados do backend (abre o Chromium em modo sem interface) |
| `npm run build` | Gera o build do frontend em `frontend/dist/` (no backend, igual ao `check`) |

### Teste de fumaça da interface

Com `npm run dev` rodando em outro terminal:

```bash
node scripts/ui-smoke.mjs
```

O script abre a interface com o Playwright, confere a mensagem de erro sem testes marcados, cria uma execução de carregamento, espera "Concluída" e confere tabela, log e histórico. Imprime `OK` quando tudo passa.

O Angular CLI 18 avisa que o Node 24 não é oficialmente suportado; o aviso não impede o build. Se algum comando do Angular falhar por versão do Node, use o Node 22 LTS.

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

A execução passa por `queued`, `running` (e `waiting_login`, quando pede login) e termina em `done`, `failed` (com a mensagem em `error`) ou `cancelled` (quando você cancela). O resultado fica em `results.load`: as medições em `samples` e a mediana em `median` (`ttfbMs`, `fcpMs`, `domContentLoadedMs`, `loadMs`, `heapMB`, `domNodes`).

### Campos do `POST /api/runs`

| Campo | Obrigatório | Padrão | Regra |
| --- | --- | --- | --- |
| `url` | sim | — | URL `http://` ou `https://` |
| `scenarios` | sim | — | Lista com `load` e/ou `leak` |
| `loadRepeats` | não | `3` | Inteiro de 1 a 10 (teste `load`) |
| `leakIterations` | não | `10` | Inteiro de 3 a 50: quantas vezes a ação é repetida (teste `leak`) |
| `actionSelector` | sim, com `leak` | — | Seletor CSS do elemento clicado a cada ação (teste `leak`) |
| `leakThresholdMB` | não | `0.1` | Número maior que 0 e até 1000: limite de MB retidos por ação (teste `leak`) |
| `requireLogin` | não | `false` | `true` abre uma janela para você fazer login antes dos testes |
| `loginUrlPattern` | não | — | Texto de até 200 caracteres que aparece na URL da tela de login (ex.: `/login`); ajuda a detectar sessão expirada |

### Teste de vazamento

O teste abre a página uma vez e clica em `actionSelector` repetidas vezes, sem recarregar. Depois de cada clique, força a coleta de lixo e lê o heap. O resultado fica em `results.leak`: `samples`, a inclinação `slopeMBPerIteration` (MB retidos por ação) e `verdict` (`suspect` quando a inclinação passa de `leakThresholdMB`, senão `ok`).

```bash
curl -s -X POST http://localhost:3000/api/runs -H "content-type: application/json" -d '{"url":"https://example.com","scenarios":["leak"],"actionSelector":"p","leakIterations":3}'
```

Escolha uma ação que devolva a página ao mesmo estado (abrir e fechar algo, alternar um estado); uma ação que só acumula conteúdo gera falso positivo.

**Como calibrar o limite:** rode o teste numa versão da aplicação considerada saudável (a linha de base), anote a `slopeMBPerIteration` e use 10 vezes esse valor como `leakThresholdMB`, com piso de 0,1.

### Login sob demanda

Com `"requireLogin": true`, antes dos testes abre uma janela do Chromium na URL e a execução fica em `waiting_login`. Faça o login nessa janela e confirme (troque `<id>`):

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/api/runs/<id>/continue
```

A rota responde `204` quando aceita, `409` se a execução não está aguardando login e `404` se o id não existe. A janela fecha, a sessão (cookies e armazenamento local) é salva em `backend/data/sessions/<host>.json` e passa a ser usada automaticamente nas próximas execuções do mesmo host, mesmo sem `requireLogin`. A espera tem limite de 10 minutos; fechar a janela antes de confirmar faz a execução falhar.

- O login **exige ambiente gráfico** (no WSL2, o WSLg).
- **`backend/data/sessions/` contém cookies de autenticação.** Não copie nem compartilhe esses arquivos e use **só contas de teste**. O Sondagem nunca recebe nem digita senhas: o login é sempre feito por você na janela.

### Sessão expirada

Em execuções que usam sessão (com `requireLogin` ou com sessão salva para o host), o Sondagem verifica depois de cada navegação e depois de cada ação do vazamento se caiu na tela de login. Há duas verificações: a URL contém `loginUrlPattern` (sem diferenciar maiúsculas) ou existe um campo de senha visível na página. Execuções sem sessão não são verificadas, para que uma página pública com campo de senha possa ser medida.

Ao detectar, a medição em curso é descartada, a execução volta a `waiting_login` e a janela de login abre de novo. Depois da confirmação, a sessão nova é salva e a medição é repetida; o teste de vazamento recomeça da primeira ação. São permitidas no máximo 2 reautenticações por execução. Se a página continuar pedindo login, ou se a janela for fechada ou o tempo esgotar, a execução termina em `failed` com um erro que começa com "Sessão expirada".

### Cancelar uma execução

Pela tela, use o botão "Cancelar" do painel (aparece enquanto a execução está na fila, executando ou aguardando login). Pela API (troque `<id>`):

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/api/runs/<id>/cancel
```

Responde `202` quando a execução estava ativa, `409` se ela já terminou e `404` se o id não existe. A execução termina em `cancelled`; as medições feitas antes ficam salvas e o teste interrompido recebe `partial: true` ("Resultado parcial" na tela). Cancelar durante o login fecha a janela e não mexe na sessão salva.

### Comparar duas execuções

Pela tela: no histórico, marque duas execuções concluídas da mesma URL e clique em "Comparar". A mais antiga é A (antes) e a mais recente é B (depois). O painel mostra as medianas lado a lado com a variação percentual, as inclinações do vazamento e sua diferença, os dois gráficos de heap sobrepostos na mesma escala e um aviso para cada diferença de configuração.

Pela API (troque `<idA>` e `<idB>`):

```bash
curl -s "http://localhost:3000/api/runs/compare?a=<idA>&b=<idB>"
```

Responde `200` com `a`, `b`, `diff` e `warnings`; `400` quando falta `a` ou `b`, quando os ids são iguais ou quando as URLs são diferentes; `404` se algum id não existe; e `409` se alguma das execuções não está em `done`.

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
