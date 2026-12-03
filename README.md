# Sistema de Workspaces, Notas e Tarefas — MVP

Aplicação MVP de produtividade organizada em **Workspaces**, **Listas de Notas**, **Listas de Tarefas**, **Notas** e **Tarefas**, implementada de acordo com o documento [escopo_projeto_workspaces_notas_tarefas.md](./escopo_projeto_workspaces_notas_tarefas.md).

## Arquitetura

```text
note/
├── backend/
│   ├── src/
│   │   ├── config/          # Variáveis de ambiente e conexão MongoDB
│   │   ├── controllers/     # Camada HTTP (Express 5)
│   │   ├── errors/          # Códigos estáveis de erro da API (Seção 16)
│   │   ├── middleware/      # Contexto de sessão/idempotência e tratamento de erros
│   │   ├── models/          # Constantes, validações Zod e índices MongoDB
│   │   ├── repositories/    # Repositórios MongoDB (users, workspaces, note_lists, task_lists, notes, file_operations)
│   │   ├── routes/          # Rotas REST sob /api
│   │   └── services/        # Regras de negócio, armazenamento Markdown e recuperação
│   ├── content/
│   │   ├── notes/           # Arquivos Markdown individuais (<objectIdHex>.md), fora do frontend público
│   │   └── attachments/     # Reservado para anexos futuros
│   ├── tests/               # Testes automatizados (Vitest + Supertest + MongoDB real)
│   ├── .env.example
│   └── package.json
└── frontend/
    ├── src/
    │   ├── api/             # Cliente HTTP com X-Session-Id e Idempotency-Key
    │   ├── components/      # Sidebar, ListPanel, ItemList, EditorPanel, Modais de Confirmação e Diagnóstico
    │   └── styles/
    └── package.json
```

### Garantias implementadas do Escopo

- **Identidade lógica compartilhada no MVP (`user_1`)** sem login/autenticação, mantendo coleção `users`, `owner_user_id` nos Workspaces e `created_by` imutável em listas e registros para evolução futura.
- **Armazenamento híbrido consistente:**
  - **MongoDB** armazena metadados, estados, relacionamentos e referências `content_file` (sem o corpo integral Markdown).
  - **Filesystem privado (`backend/content/notes/<objectId>.md`)** armazena o conteúdo Markdown via escrita atômica (`temp` + `fsync` + `rename`) com verificação de tamanho e checksum `sha256`.
  - Proteção contra *path traversal* e rejeição de campos de caminho enviados pelo cliente.
- **Ordem estrita na exclusão:** valida e remove o arquivo `.md`, verifica ausência real no disco e **somente depois** remove o documento no MongoDB. Falhas de banco após exclusão do arquivo marcam o registro como `pending_deletion` e agendam recuperação durável.
- **Recuperação durável (`file_operations`):** operações pendentes sobrevivem à reinicialização do backend, usam claim atômico contra processamento concorrente, backoff exponencial e limite configurável de tentativas (`RECOVERY_MAX_ATTEMPTS`).
- **Diagnóstico não destrutivo (`GET /api/diagnostics`):** detecta arquivos órfãos, referências sem arquivo, temporários abandonados, operações paradas/falhas e registros em `pending_deletion` sem remover dados automaticamente.
- **Bloqueio temporário de edição (`editing_lock`):** diferencia abas/sessões por `X-Session-Id`, com expiração automática, renovação e validação no backend.
- **Preservação de identidade:** conversão `note <-> task` e movimentação entre listas/Workspaces preservam `_id`, `created_at`, `created_by` e o mesmo arquivo `.md`.

---

## Como executar localmente

### 1. Instalar dependências

```bash
npm --prefix backend install
npm --prefix frontend install
```

### 2. Subir em Servidor ou Rede Local com Docker Compose (Stack Completa)

Para hospedar automaticamente no IP da máquina atual (`0.0.0.0:3001`, acessível na rede Wi-Fi/celular ou em um servidor VPS) mantendo o MongoDB isolado de acessos externos:

```bash
# Sobe MongoDB + Aplicação (frontend compilado + API) escutando em 0.0.0.0:3001
docker compose up -d --build
```

- Acesse no próprio computador em `http://localhost:3001` ou em qualquer dispositivo/servidor via `http://<IP_DA_MAQUINA>:3001`.
- Se estiver atrás de um proxy reverso local (Nginx/Caddy), restrinja o bind externo com `BIND_HOST=127.0.0.1 docker compose up -d`.
- Para desenvolvimento local apenas com o banco containerizado, rode `docker compose up -d mongo` (o `mongo` escuta apenas em `127.0.0.1:27017` com volume persistente `note_mvp_mongo_data`).

#### Desenvolvimento rápido sem Docker/MongoDB instalado

Em `backend/.env`, defina `MONGODB_USE_MEMORY=true` (usa `mongodb-memory-server` apenas em desenvolvimento; os metadados do banco em memória não persistem após encerrar o processo).

### 3. Iniciar o servidor em container Docker conectado ao MongoDB local (`./server.sh`)

Se você já possui o **MongoDB instalado e rodando na sua máquina** (`127.0.0.1:27017`) e o **Docker** ativo (`sudo systemctl start docker`), basta executar:

```bash
# Constrói a imagem (frontend + backend) e inicia o container escutando em 0.0.0.0:3001 (IP da máquina)
./server.sh start

# Outros comandos úteis:
./server.sh status              # Verifica container, /api/health, IP da rede e /api/diagnostics
./server.sh logs -f             # Acompanha os logs do servidor
./server.sh rebuild             # Reconstrói a imagem após alterações no código
./server.sh start --host 127.0.0.1  # Restringe acesso apenas à máquina local (loopback)
./server.sh stop                # Para e remove o container
```

Acesse `http://localhost:3001` ou `http://<IP_DA_MAQUINA>:3001` no celular/rede local (o container serve a interface compilada e a API `/api`, mantendo `backend/content/` montado em `/app/content` fora da pasta pública).

### 4. Ou iniciar Backend e Frontend em modo desenvolvimento local (sem Docker)

```bash
# Terminal 1 — Backend (porta 3001)
npm --prefix backend run dev

# Terminal 2 — Frontend (porta 5173, com proxy /api -> 127.0.0.1:3001)
npm --prefix frontend run dev
```

Acesse `http://localhost:5173`.

---

## Testes automatizados

```bash
# Suite completa do backend (MongoDB real + filesystem isolado + HTTP)
npm --prefix backend test

# Suite de testes do frontend (Vitest + Testing Library)
npm --prefix frontend test

# Verificação de build do frontend
npm --prefix frontend run build
```

---

## Contratos principais da API (`/api`)

- **Workspaces:** `GET/POST /api/workspaces`, `GET/PATCH/DELETE /api/workspaces/:id`, `POST /api/workspaces/:id/archive`, `POST /api/workspaces/:id/restore`, `GET /api/workspaces/:id/delete-impact`
- **Listas (`kind` = `note` | `task`):** `GET/POST /api/lists/:kind`, `POST /api/lists/:kind/reorder`, `PATCH/DELETE /api/lists/:kind/:id`, `POST /api/lists/:kind/:id/archive`, `POST /api/lists/:kind/:id/restore`, `POST /api/lists/task/:id/reopen`, `GET /api/lists/:kind/:id/delete-impact`
- **Notas e Tarefas:** `GET/POST /api/notes`, `GET/PATCH/DELETE /api/notes/:id`, `POST /api/notes/:id/archive`, `POST /api/notes/:id/restore`, `POST /api/notes/:id/convert`, `POST /api/notes/:id/move`, `POST/DELETE /api/notes/:id/lock`
- **Módulos e Add-ons:** `GET /api/modules`, `GET/PATCH /api/modules/:slug`, `POST /api/modules/markdown-transcriber/preview`, `POST /api/modules/markdown-transcriber/import`
- **Diagnóstico e Recuperação:** `GET /api/diagnostics`, `GET /api/diagnostics/operations`, `POST /api/diagnostics/recover`, `POST /api/diagnostics/operations/:id/retry`

Cabeçalhos suportados:
- `X-Session-Id`: identifica a aba/sessão do navegador para `editing_lock` (não é autenticação).
- `Idempotency-Key`: garante criação idempotente de notas/tarefas em `POST /api/notes`.

---

## Procedimento de Backup e Restauração (Seção 17)

Um backup íntegro exige **ambos** os componentes capturados em conjunto (`MongoDB` + pasta `backend/content/`). Os scripts automatizados funcionam tanto com o container `mongo` do `docker-compose.yml` quanto com `mongodump`/`mongorestore` instalados localmente:

```bash
# 1. Criar backup conjunto (verifica /api/diagnostics, gera mongo.archive.gz + content.tar.gz + manifest.json com SHA-256)
./scripts/backup.sh

# 2. Restaurar um backup específico (valida integridade SHA-256, sobrescreve MongoDB + content/ e verifica /api/diagnostics)
./scripts/restore.sh backups/backup-YYYYMMDD-HHMMSS --confirm
```

Comportamentos de segurança dos scripts:
- `./scripts/backup.sh` bloqueia o backup se houver operações pendentes/falhas no backend (exigindo executar `POST /api/diagnostics/recover` antes, ou passar `--force`).
- `./scripts/restore.sh` recusa backups incompletos (sem ambos os arquivos), valida os checksums SHA-256 do `manifest.json` antes de alterar qualquer dado e exige `--confirm` explícito.

## Decisões adotadas para itens da Seção 20 (sujeitas à validação final do PO)

- **Identificadores MongoDB:** `ObjectId` (hexadecimal de 24 caracteres nos nomes `.md`).
- **Operações pendentes:** coleção `file_operations` com backoff exponencial (`RECOVERY_BASE_DELAY_MS`, `RECOVERY_MAX_ATTEMPTS=5`).
- **Listas de tarefas concluídas:** bloqueiam novas tarefas até reabertura explícita (`POST /api/lists/task/:id/reopen`); ao restaurar lista arquivada, `reset_completed_tasks` é opcional (padrão `false`).
- **Bloqueio de edição:** TTL padrão de 60s (`EDITING_LOCK_TTL_MS`), renovado a cada 25s pela interface enquanto aberto.
