# Deploy do KRONO em VPS (Multiusuário Isolado)

A partir da versão **1.7.0**, o comando padrão `npm run serve` inicia em modo **multiusuário (`--multi`)**, ideal para hospedar o KRONO em uma VPS compartilhada entre amigos, colegas ou clientes.

## Como funciona o isolamento

1. **Padrão privado local:** quem abre a URL do KRONO sem configurar uma chave usa o app 100% isolado no próprio navegador (`localStorage` do dispositivo), mesmo que várias pessoas acessem o mesmo domínio.
2. **Nuvem & Sync opcional por usuário:** dentro de **Configurações → Sincronização & Isolamento**, cada pessoa pode clicar em **"Criar minha chave pessoal (Nuvem)"** (ex.: `krono_9f3a...`) ou colar uma chave existente para sincronizar seus dados entre celular e PC ou salvar backups diários na VPS.
3. **Cofres separados no disco:** cada chave é convertida por hash SHA-256 em seu próprio diretório dentro de `KRONO_VAULTS_DIR` (`<dir>/<hash>/krono-data.json`), sem visibilidade cruzada entre usuários. Sem chave válida, os endpoints `/api/krono/state`, `/api/krono/backups`, `/api/krono/ingest`, `/api/krono/import-statement` e `/mcp` retornam `401`.

## Passo a passo na VPS (Ubuntu / Debian)

### 1. Instalar dependências e gerar build

```bash
git clone <url-do-seu-repo> krono
cd krono
npm ci
npm run build
```

### 2. Variáveis de ambiente recomendadas

- `PORT=3000` (ou a porta desejada atrás do proxy reverso)
- `HOST=127.0.0.1` (se usar Nginx/Caddy na frente) ou `0.0.0.0`
- `KRONO_MODE=multi` (padrão no `serve` e `serve:vps`)
- `KRONO_VAULTS_DIR=/var/lib/krono/vaults` (pasta persistente onde cada usuário terá seu cofre)
- `KRONO_OWNER_KEY=<sua-chave-secreta-de-16+-chars>` *(opcional)* — se definida, essa chave específica aponta para `KRONO_DATA_FILE` (seu cofre principal de dono/MCP local)

### 3. Subir com PM2

```bash
KRONO_MODE=multi \
KRONO_VAULTS_DIR=/var/lib/krono/vaults \
pm2 start npm --name krono-vps -- run serve:vps

pm2 save
```

> Para voltar ao modo local de usuário único no seu PC pessoal: `npm run serve:local` (ou `KRONO_MODE=single npm run serve`).

### 4. HTTPS obrigatório para PWA (Caddy)

O aviso central de instalação no celular e o Service Worker exigem **HTTPS** em domínio público. Exemplo com Caddy (`/etc/caddy/Caddyfile`):

```caddyfile
krono.seudominio.com {
    reverse_proxy 127.0.0.1:3000
}
```

Reinicie o Caddy (`sudo systemctl reload caddy`) e acesse `https://krono.seudominio.com` no celular.

---

## Conectar no Claude (Celular Android/iOS e Web)

O app do **Claude no celular** usa conectores remotos cadastrados em **claude.ai** (via HTTPS público). Cada usuário do KRONO pode conectar apenas o seu próprio cofre isolado em 1 minuto:

1. No KRONO, abra **Configurações → ☁️ Sincronização & Isolamento** e crie/conecte sua **Chave Pessoal**.
2. Toque em **🤖 Copiar link MCP (Claude celular)** — ele gera uma URL privada pronta no formato `https://krono.seudominio.com/mcp/krono_...`.
3. No navegador (ou no **claude.ai** logado na mesma conta do app do celular), abra **Customize / Settings → Connectors → Add custom connector**.
4. Dê um nome (ex.: `KRONO Finance`), cole o link copiado em **Remote MCP server URL** e salve.
5. Abra o app **Claude** no celular, toque no ícone de conectores/ferramentas no chat e ative **KRONO Finance**.

---

## Login com Google (Gmail / OAuth 2.0)

Permite que cada usuário entre com sua conta Google/Gmail para sincronizar e recuperar seu cofre em qualquer celular ou navegador:

1. No [Google Cloud Console](https://console.cloud.google.com/apis/credentials), crie um **ID do cliente OAuth 2.0** (tipo **Aplicativo da Web**).
2. Em **URIs de redirecionamento autorizados**, adicione:
   `https://SEU_DOMINIO/api/auth/google/callback`
3. No **Coolify** (ou no ambiente da VPS), configure estas variáveis de ambiente:
   - `GOOGLE_CLIENT_ID` — Client ID gerado no Google Cloud
   - `GOOGLE_CLIENT_SECRET` — Client Secret gerado no Google Cloud
   - `KRONO_SESSION_SECRET` — senha aleatória longa (mínimo 32 caracteres) para assinar o cookie de sessão
   - `KRONO_PUBLIC_URL` *(opcional)* — URL pública completa (ex.: `https://krono.seudominio.com`)
4. Faça o redeploy: o botão **Entrar com Google (Gmail)** aparecerá automaticamente em **Configurações → Sincronização & Isolamento**.


