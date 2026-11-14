# Tasks

> Pré-requisito: fases 1 e 2 concluídas. Leia `design.md` inteiro antes de começar. Caminhos relativos à raiz do repositório; comandos `npm` sempre na raiz.

## 1. Projeto Angular no monorepo

- [ ] 1.1 Rodar `npm test` e `npm run check`. Verificação: os dois terminam com código 0 (se falharem, parar: o backend não está íntegro).
- [ ] 1.2 Gerar o projeto com o comando exato de design D1, na raiz. Verificação: existem `frontend/angular.json`, `frontend/tsconfig.json`, `frontend/src/main.ts` e `frontend/src/index.html`. Se o comando falhar por versão do Node, seguir o risco descrito no design e avisar o usuário.
- [ ] 1.3 Ajustar `package.json` da raiz (workspaces) e `frontend/package.json` (scripts) conforme design D1; apagar `frontend/package-lock.json` e `frontend/node_modules` se existirem; rodar `npm install` na raiz. Verificação: existe um único `package-lock.json` (na raiz) e `npx ng version` rodado em `frontend/` mostra Angular CLI 18.
- [ ] 1.4 Rodar `npm run check` com o projeto recém-gerado. Verificação: termina com código 0 (o `ng build` do esqueleto compila).

## 2. Serviço e funções puras

- [ ] 2.1 Substituir `frontend/src/app/app.config.ts` pelo conteúdo de design D3 e criar `frontend/src/app/api.service.ts` (design D4). Verificação: `npm run check` termina com código 0.
- [ ] 2.2 Criar `frontend/src/app/chart.ts` e `frontend/src/app/labels.ts` (design D5). Verificação: `npm run check` termina com código 0.

## 3. Tela

- [ ] 3.1 Substituir `frontend/src/app/app.component.ts` pelo código de design D6. Verificação: o arquivo importa `FormsModule` e `DatePipe` e declara os signals `history`, `current`, `error` e `submitting`.
- [ ] 3.2 Substituir `frontend/src/app/app.component.html` pelo template de design D7 e ajustar `frontend/src/index.html` (título e `lang`). Verificação: `npm run check` termina com código 0, sem erros de template.
- [ ] 3.3 Escrever `frontend/src/app/app.component.css` seguindo design D8. Verificação: `npm run check` termina com código 0 e, com `npm run dev`, a página em `http://localhost:4200` mostra os três cartões (Nova verificação, Histórico e, após criar uma execução, Execução).

## 4. Verificação do fluxo

- [ ] 4.1 Criar `scripts/ui-smoke.mjs` seguindo o roteiro de design D9. Verificação: com `npm run dev` rodando em outro terminal, `node scripts/ui-smoke.mjs` imprime `OK` e termina com código 0.
- [ ] 4.2 Conferir o vazamento pela tela: marcar "Vazamento de memória", informar uma página e um seletor válidos (pode ser uma página local de teste) e executar. Verificação: aparecem a tabela de amostras, o gráfico (`polyline` com pontos), a inclinação e o veredito em texto.
- [ ] 4.3 Conferir o login pela tela (exige ambiente gráfico): marcar "Exige login" e executar. Verificação: o selo mostra "Aguardando login", o botão "Já fiz login, continuar" aparece só nesse status e, ao clicar, o selo muda para "Executando". (Sem ambiente gráfico: registrar no relatório final que ficou pendente para o usuário.)
- [ ] 4.4 Conferir erro de API fora do ar: parar a API, manter o `ng serve` e clicar em "Executar". Verificação: a tela mostra "Não foi possível falar com a API…".

## 5. Fechamento

- [ ] 5.1 Atualizar o `README.md`: como subir tudo (`npm run dev`), endereço da interface (`http://localhost:4200`), como rodar `node scripts/ui-smoke.mjs` e onde trocar o endereço da API (`API_URL` em `frontend/src/app/api.service.ts`). Verificação: os comandos do README, copiados como estão, funcionam.
- [ ] 5.2 Rodar `npm run check`, `npm test`, `npm run build` e `git status`. Verificação: os três comandos terminam com código 0 e `git status` não lista `dist/`, `.angular/` nem `node_modules/`.

## Workflow follow-up

- Arquivar esta change (`/opsx:archive`) antes de iniciar `fase-4-cancelamento-sessao-comparacao`.
