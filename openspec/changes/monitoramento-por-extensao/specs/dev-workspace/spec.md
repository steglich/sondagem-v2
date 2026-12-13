# Spec Delta

## ADDED Requirements

### Requirement: Build da extensão
O comando `npm run build:extension` na raiz SHALL gerar uma pasta que o Chrome carrega sem compactação, com a instrumentação derivada de uma única fonte versionada.

#### Scenario: Instalar no Chrome
- **WHEN** a pessoa roda o comando e carrega a pasta gerada em `chrome://extensions` no modo de desenvolvedor
- **THEN** a extensão é instalada sem erros e sempre com o mesmo ID

### Requirement: Comando para abrir o aplicativo
O comando `npm run dev` na raiz SHALL abrir o aplicativo desktop com a interface em modo de desenvolvimento, recarregando a interface quando um arquivo do frontend muda.

#### Scenario: Subir o aplicativo
- **WHEN** a pessoa roda `npm run dev` na raiz
- **THEN** a janela do Sondagem abre e o aplicativo passa a aceitar a extensão na porta configurada

## MODIFIED Requirements

### Requirement: Instalação única pela raiz
O repositório SHALL ser um monorepo em que um único `npm install` executado na raiz instala as dependências de todos os pacotes JavaScript e gera um único arquivo de lock do npm na raiz; as dependências do aplicativo Rust têm o próprio lock versionado.

#### Scenario: Instalação limpa
- **WHEN** a pessoa clona o repositório e roda `npm install` na raiz
- **THEN** o comando termina sem erro
- **AND** existe `package-lock.json` apenas na raiz, e não dentro de `extension/` ou `frontend/`

### Requirement: Comando de verificação
O comando `npm run check` na raiz SHALL verificar todos os pacotes JavaScript e terminar com código de saída diferente de zero se houver erro de sintaxe na extensão, erro de build na interface ou uso de recurso proibido na extensão.

#### Scenario: Código válido
- **WHEN** a extensão e a interface estão válidas e a pessoa roda `npm run check`
- **THEN** o comando termina com código de saída 0

#### Scenario: Erro de sintaxe
- **WHEN** um arquivo `.js` da extensão tem erro de sintaxe e a pessoa roda `npm run check`
- **THEN** o comando termina com código de saída diferente de 0 e mostra o nome do arquivo com erro

### Requirement: Comando de testes automatizados
O comando `npm test` na raiz SHALL rodar os testes automatizados da extensão, da instrumentação e do aplicativo Rust, sem exigir Chrome nem ambiente gráfico, e falhar se qualquer teste falhar.

#### Scenario: Testes passando
- **WHEN** a pessoa roda `npm test` na raiz com as dependências instaladas
- **THEN** todos os testes rodam e o comando termina com código de saída 0

### Requirement: Dados de execução fora do controle de versão
O repositório SHALL ignorar no git as pastas `node_modules`, `.turbo`, `.angular`, `dist`, `target` e os dados antigos em `backend/data`, e as sessões de monitoramento SHALL ser gravadas fora do repositório.

#### Scenario: Dados gerados não aparecem no git
- **WHEN** o aplicativo é compilado e uma sessão é gravada
- **THEN** `git status` não lista arquivos de build nem de sessões

## REMOVED Requirements

### Requirement: Comando de desenvolvimento
**Reason**: O comando subia a API HTTP, que sai do projeto.
**Migration**: `npm run dev` continua existindo e passa a abrir o aplicativo desktop (requisito "Comando para abrir o aplicativo").
