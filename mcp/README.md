# KRONO Finance — Servidor MCP & Sincronização Híbrida Local

Este módulo expõe toda a engine financeira do **KRONO** (`js/store.js`, `js/financialStore.js`, `js/billing.js`, `js/finance.js`, `js/nlp.js`, `js/rates.js`, `js/utils/backup.js`) via **Model Context Protocol (MCP)** usando transporte `stdio`, permitindo operar suas finanças diretamente pelo **Codex CLI**, **Claude Desktop / Claude Code** e **Gemini CLI**.

---

## Arquitetura Híbrida Local

1. **Fonte única de verdade em disco**: os dados ficam salvos em `~/.krono/krono-data.json` (ou no caminho definido em `KRONO_DATA_FILE`) no mesmo formato exato do backup v1.5 do KRONO (`validateBackup()`).
2. **Escrita segura entre processos**: o MCP e o servidor HTTP local usam `lockfile` (`*.lock`) e gravação atômica (`writeFile` + `rename`) em `mcp/storage.js`.
3. **Sync automático com o PWA**:
   - Ao rodar `npm run dev`, `npm run preview` ou `npm run serve` (produção em `dist/`), o servidor expõe `/api/krono/health` e `/api/krono/state`.
   - O cliente `js/sync.js` no navegador sincroniza automaticamente alterações do PWA com o arquivo local e puxa lançamentos feitos pelos agentes de IA.
   - Se o PWA estiver aberto offline ou hospedado estaticamente (sem `/api/krono/state`), ele continua funcionando normalmente só com `localStorage`.
   - Na primeira execução com arquivo inexistente, o PWA envia os dados já salvos no navegador para inicializar o `krono-data.json` sem sobrescrever seu histórico.

---

## Como Rodar

```bash
# Modo desenvolvimento (PWA + Sync API em http://localhost:3000)
npm run dev

# Build de produção + Servidor local com Sync API
npm run build
npm run serve

# Rodar apenas o servidor MCP (stdio)
npm run mcp

# Executar todos os testes (app + MCP + sync)
npm test
```

---

## Configuração nos Clientes de IA

### 1. Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json`) ou Claude Code (`.mcp.json`)

```json
{
  "mcpServers": {
    "krono-finance": {
      "command": "node",
      "args": [
        "c:/Users/Gelsu Pika Das Galax/Documents/Projetos Pessoais/kronos/mcp/server.js"
      ],
      "env": {
        "KRONO_DATA_FILE": "~/.krono/krono-data.json"
      }
    }
  }
}
```

### 2. Gemini CLI (`~/.gemini/settings.json`)

```json
{
  "mcpServers": {
    "krono-finance": {
      "command": "node",
      "args": [
        "c:/Users/Gelsu Pika Das Galax/Documents/Projetos Pessoais/kronos/mcp/server.js"
      ],
      "env": {
        "KRONO_DATA_FILE": "~/.krono/krono-data.json"
      }
    }
  }
}
```

### 3. OpenAI Codex CLI (`~/.codex/config.toml`)

```toml
[mcp_servers.krono-finance]
command = "node"
args = ["c:/Users/Gelsu Pika Das Galax/Documents/Projetos Pessoais/kronos/mcp/server.js"]

[mcp_servers.krono-finance.env]
KRONO_DATA_FILE = "~/.krono/krono-data.json"
```

---

## Variáveis de Ambiente

| Variável | Padrão | Descrição |
| :--- | :--- | :--- |
| `KRONO_DATA_FILE` | `~/.krono/krono-data.json` | Caminho do arquivo JSON compartilhado entre MCP e PWA. |
| `KRONO_SYNC_TOKEN` | *(vazio)* | Token Bearer opcional para proteger `GET/PUT /api/krono/state`. |
| `KRONO_OFFLINE` | `0` | Quando `1`, força modo offline sem buscar cotações externas na inicialização. |
| `PORT` | `3000` | Porta HTTP usada pelo `npm run serve`. |

---

## Capacidades Expostas pelo MCP

### Tools (19)
- **Consultas**: `krono_get_summary`, `krono_list_accounts`, `krono_list_transactions`, `krono_get_card_invoices`, `krono_list_fixed_expenses`, `krono_get_rates`, `krono_refresh_rates`, `krono_parse_text`
- **Movimentações**: `krono_add_transaction`, `krono_update_transaction`, `krono_delete_transaction`, `krono_add_installments`, `krono_pay_card_invoice`, `krono_add_fixed_expense`, `krono_pay_fixed_expense`, `krono_reconcile_balance`
- **Cadastros & Backup**: `krono_manage_account`, `krono_manage_category`, `krono_backup`

### Resources (4)
- `krono://summary`
- `krono://accounts`
- `krono://categories`
- `krono://fixed-expenses`

### Prompts (2)
- `krono-monthly-review`
- `krono-quick-entry`
