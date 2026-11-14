# dev-workspace Specification

## Purpose

Define como o repositório é organizado e quais comandos, rodados na raiz, instalam, verificam, testam e sobem as partes do Sondagem durante o desenvolvimento.

## Requirements

### Requirement: Instalação única pela raiz
O repositório SHALL ser um monorepo em que um único `npm install` executado na raiz instala as dependências de todos os pacotes e gera um único arquivo de lock na raiz.

#### Scenario: Instalação limpa
- **WHEN** a pessoa clona o repositório e roda `npm install` na raiz
- **THEN** o comando termina sem erro
- **AND** existe `package-lock.json` apenas na raiz, e não dentro de `backend/` ou `frontend/`

### Requirement: Comando de verificação
O comando `npm run check` na raiz SHALL verificar todos os pacotes existentes e terminar com código de saída diferente de zero se qualquer arquivo de código do backend tiver erro de sintaxe.

#### Scenario: Código válido
- **WHEN** todos os arquivos `.js` do backend têm sintaxe válida e a pessoa roda `npm run check`
- **THEN** o comando termina com código de saída 0

#### Scenario: Erro de sintaxe
- **WHEN** um arquivo `.js` do backend tem erro de sintaxe e a pessoa roda `npm run check`
- **THEN** o comando termina com código de saída diferente de 0 e mostra o nome do arquivo com erro

### Requirement: Comando de desenvolvimento
O comando `npm run dev` na raiz SHALL subir em paralelo todos os pacotes que tenham script `dev`, mantendo-os ativos e reiniciando a API quando um arquivo do backend muda.

#### Scenario: Subir a API
- **WHEN** a pessoa roda `npm run dev` na raiz
- **THEN** a API passa a responder em `http://localhost:3000/api/runs`

### Requirement: Comando de testes automatizados
O comando `npm test` na raiz SHALL rodar os testes automatizados de todos os pacotes e falhar se qualquer teste falhar.

#### Scenario: Testes passando
- **WHEN** a pessoa roda `npm test` na raiz com o Chromium do Playwright instalado
- **THEN** todos os testes do backend rodam e o comando termina com código de saída 0

### Requirement: Dados de execução fora do controle de versão
O repositório SHALL ignorar no git as pastas `node_modules`, `.turbo`, `.angular`, `dist` e `backend/data`.

#### Scenario: Dados gerados não aparecem no git
- **WHEN** uma execução é criada e gera arquivos em `backend/data/`
- **THEN** `git status` não lista nenhum arquivo de `backend/data/`
