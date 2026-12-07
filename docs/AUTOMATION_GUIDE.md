# Guia de Automação — MacroDroid (Google Pay), Gmail e Extratos

O KRONO conta com um motor único de ingestão e conciliação anti-duplicação entre os 3 canais:
- **Canal 1 (Tempo real no celular):** Notificações do **Google Pay / Carteira do Google** e apps de banco via **MacroDroid**.
- **Canal 2 (Compras online / Banco sem GPay):** E-mails transacionais no **Gmail** via MCP (`krono_ingest_notification` / prompt `krono-sync-gmail`).
- **Canal 3 (Fechamento e tarifas ocultas):** Importação de extrato **CSV / OFX** no app (**Extrato → 📄 Importar**) ou envio de PDF/print no chat (`krono_import_statement`).

---

## 1. MacroDroid no Android (Google Pay + Bancos)

1. Instale o **MacroDroid** na Play Store e conceda permissão de **Acesso às notificações**.
2. Crie uma nova Macro:
   - **Gatilho (Trigger):** `Dispositivo / Eventos → Notificação → Notificação recebida`
   - **Aplicativos selecionados:** marque **Carteira do Google (Wallet)** e os apps dos seus bancos (Itaú, Atlas, Nubank, Ueno, etc.).
   - *(Opcional)* Filtro de texto se quiser ignorar avisos promocionais.
3. **Ação (Action):** `Conectividade → Requisição HTTP`
   - **Método:** `POST`
   - **URL:** `https://SEU_LINK_NGROK_OU_TAILSCALE/api/krono/ingest`
   - **Tipo de conteúdo:** `application/json`
   - *(Se configurar `KRONO_INGEST_TOKEN` no PC, adicione o cabeçalho `X-Krono-Token: SEU_TOKEN`)*
   - **Corpo (Body):**
     ```json
     {
       "source": "macrodroid",
       "app": "[not_app_name]",
       "title": "[not_title]",
       "text": "[notification]"
     }
     ```
4. Salve a Macro. Toda compra no **Google Pay** ou notificação bancária será lançada automaticamente em segundos. Se você pagar em outro lugar e depois importar o extrato ou rodar o Gmail, o sistema reconhece que o valor/data já existem (janela de 48h–72h) e não duplica.

---

## 2. Gmail (Compras direto no app do banco / online)

1. Conecte o plugin oficial do **Gmail** (no Antigravity / Claude / ChatGPT) junto com o MCP **Krono Finance**.
2. Use o prompt **`krono-sync-gmail`** ou peça direto no chat:
   > *"Leia meus e-mails bancários e de compras dos últimos 7 dias no Gmail e lance no KRONO usando `krono_ingest_notification`, evitando duplicar o que já veio do Google Pay."*
3. O MCP guarda `external_id = message_id` de cada e-mail e também compara valor + moeda + janela de horário contra os lançamentos já existentes do MacroDroid/Google Pay.

---

## 3. Importar Extrato CSV / OFX / PDF (Tarifas e Manutenção do Cartão)

- **Direto no app (celular ou PC):**
  1. Vá em **Extrato → 📄 Importar** (ou **Configurações → 📄 Importar Extrato**).
  2. Escolha a conta ou cartão e selecione o arquivo `.csv` ou `.ofx` (ou cole o texto).
  3. O KRONO analisa antes de gravar, marca em âmbar as **tarifas ocultas** (`Manutenção`, `Anuidade`, `IOF`, `Seguro`, `Comissão`) e oculta como **Já lançados** o que já veio pelo Google Pay ou Gmail.
  4. Confirme em **Importar selecionados**.
- **Via PDF ou Print do Extrato no Claude / ChatGPT:**
  Anexe o PDF ou screenshot da fatura e peça:
  > *"Extraia os lançamentos dessa fatura e concilie com meu cartão no KRONO usando `krono_import_statement` (faça `dry_run: true` antes de gravar)."*
