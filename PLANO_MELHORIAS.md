# Plano de melhorias do KRONO

> **Próximas entregas** — Consulte o [plano de evolução a partir da v1.9.1](docs/ROADMAP.md). A preferência abaixo registra a etapa inicial do projeto.

Preferência confirmada: dados somente no dispositivo, sem login nem sincronização em servidor nesta etapa.

---

## Base v1.4 / v1.5 (Critérios e Garantias Atuais)

1. Integridade dos lançamentos: editar valor, conta, categoria e data; recalcular saldos; desfazer exclusão; confirmar duplicação.
2. Proteção local: salvar estado completo, manter até 10 versões de recuperação, restaurar e exportar; alertar quando o armazenamento falhar. As cópias locais também são apagadas se os dados do navegador forem limpos.
3. Transferências reais: valor líquido recebido, tarifa na moeda de origem, câmbio efetivo e visualização das duas pontas no extrato.
4. Cartões: faturas por mês de vencimento, fechamento, pagamento parcial/total e compras parceladas. O limite fica comprometido pelo total das parcelas; relatórios consideram cada parcela no seu mês.
5. Conciliação: comparar saldo informado com o calculado e registrar um ajuste identificado no extrato, sem tratá-lo como renda ou despesa do mês.
6. Visibilidade: resumo mensal com comparação ao anterior, maiores categorias, próximos vencimentos, previsão de receita e idade das cotações.
7. Validação e publicação: testes de regressão, versão de produção, navegação em telas pequenas e publicação no mesmo endereço HTTPS. O app instalado atualiza após fechar suas janelas e abrir novamente.

Critérios inegociáveis: editar/excluir/restaurar não cria ou perde dinheiro; pagamento de fatura não duplica despesa; tarifas são contadas uma vez; arquivos antigos válidos continuam importáveis; nenhum dado financeiro pessoal é enviado sem ação/configuração explícita do usuário.

---

## Melhorias já aplicadas (Auditoria ECC — Performance, Confiabilidade e Segurança)

- **Despesas fixas (`js/billing.js`, `js/store.js`):** indexação única por `Map` (`O(T + F×O)` em vez de `O(F×O×T)`), *dirty-check* real antes de gravar `krono_fixed_expenses` no `localStorage`, remoção de 4 métodos mortos/sombreados em `Store`, correção de resíduo `< EPS` em `occurrenceState()` e proteção contra `NaN` em `editInstallmentGroup()`.
- **Persistência & rollback (`js/store.js`, `js/financialStore.js`, `js/components/modals.js`, `js/components/maintenance.js`):** leitura prioritária de `krono_state_v2`, gravação em JSON compacto (mantendo `exportJSON()` formatado para download), eliminação das 6 gravações duplicadas por `save()`, cache do último dia de backup local, rollback seguro com snapshot em memória mesmo se `krono_state_v2` estiver corrompido, fallback de `hashPin()` em SHA-256 puro JS fora de HTTPS (ex.: rede local) e correção do parser de preço USD de cripto customizada (`'USD'` em vez de `'CRYPTO'`).
- **Cotações em tempo real (`js/rates.js`, `js/app.js`):** TTL separado (60s cripto, 1h fiat, 30s *backoff* em falha), deduplicação de requisições simultâneas, notificação apenas em mudança real, quebra em lotes de 15 símbolos e fallback por símbolo quando um token customizado sem par `*USDT` retorna HTTP 400 na Binance.
- **Views, Formatters, NLP e Service Worker (`js/components/*.js`, `js/utils/formatters.js`, `js/nlp.js`, `build/sw-template.js`):** cache de resumo mensal e ocorrências entre `DashboardView` e `Enhancements`, debounce de 150ms + mapas `O(1)` na busca da `TimelineView`, reuso de conversões no `VaultsView`, crédito positivo em cartão superpago no patrimônio, `FastPadController` sem destruir o carrossel ao trocar categoria + `rAF` no drag-scroll, singletons `Intl` em `formatters.js`, `NLPParser` com bordas de palavra (`\b`) + `parseFlexibleNumber`, e memoização de `caches.open()` no Service Worker.
- **Testes:** `npm test` com **47/47** passando (39 originais + 8 novos em `tests/ecc-bottlenecks.test.js`) e `npm run build` validado.

---

## Guia 1 — Manter PWA + Gerar APK Android (Capacitor no Windows)

O objetivo é manter **um único código-fonte**: a pasta `dist/` gerada pelo Vite continua servindo o **PWA** na web e também é empacotada pelo **Capacitor** dentro do **APK Android**.

### 0. Pré-requisitos (instalar 1 vez no PC)
1. **Node.js** (já instalado).
2. **Android Studio** (instala o Android SDK, `adb` e já inclui o JDK/JBR compatível).
   - Na primeira abertura, concluir o setup padrão instalando o **Android SDK** e **Android SDK Command-line Tools**.
3. *(Opcional para rodar tudo pelo terminal)* Configurar variáveis de ambiente no Windows:
   - `ANDROID_HOME` = `C:\Users\<SEU_USUARIO>\AppData\Local\Android\Sdk`
   - `JAVA_HOME` = pasta `jbr` do Android Studio (ou JDK 21).

### 1. Instalar e inicializar o Capacitor no repo
Na raiz do projeto (`krono-finance-app`), execute no PowerShell:

```powershell
npm install @capacitor/core
npm install -D @capacitor/cli
npm install @capacitor/android

npx cap init "KRONO" "com.krono.finance" --web-dir dist
npm run build
npx cap add android
```

### 2. Ajustar `capacitor.config.json`, `js/pwa.js` e `package.json`
1. **Em `capacitor.config.json`**, garantir esquema HTTPS interno (mantém `crypto.subtle` e APIs web em contexto seguro):
   ```json
   {
     "appId": "com.krono.finance",
     "appName": "KRONO",
     "webDir": "dist",
     "server": {
       "androidScheme": "https"
     }
   }
   ```
2. **Em `js/pwa.js`**, pular o registro do Service Worker quando rodar dentro do APK (evita cache preso após atualizar o APK, mantendo o PWA intacto no navegador):
   ```js
   const isNativeApp = Boolean(window.Capacitor?.isNativePlatform?.());
   ```
   - Se `!isNativeApp`: comportamento normal de PWA (instalação no Chrome + `sw.js`).
   - Se `isNativeApp`: não registra `sw.js` e exibe `"KRONO instalado (App Android)"` em Configurações.
3. **Em `package.json`**, adicionar scripts para os dois alvos:
   ```json
   "pwa:build": "npm run build",
   "apk:sync": "npm run build && npx cap sync android",
   "apk:open": "npx cap open android"
   ```
4. **No `.gitignore`**, garantir que artefatos locais/chaves não subam para o Git:
   - `android/.gradle/`
   - `android/app/build/`
   - `android/app/release/`
   - `*.jks` e `*.keystore`

### 3. Configurar ícone e permissões no Android
1. Abrir no Android Studio (`npm run apk:open`), clicar com o botão direito em `android/app/src/main/res` → **New → Image Asset** e selecionar `public/icons/icon-512.png` (gera ícone adaptativo para o HyperOS).
2. Conferir em `android/app/src/main/AndroidManifest.xml`:
   - `android.permission.INTERNET` (cotações e IA online)
   - `android.permission.RECORD_AUDIO` (botão de voz no Fast Pad)

### 4. Gerar o APK
- **Opção A — APK Debug (teste rápido pelo PowerShell):**
  ```powershell
  npm run apk:sync
  cd android
  .\gradlew.bat assembleDebug
  ```
  Saída: `android\app\build\outputs\apk\debug\app-debug.apk`.

- **Opção B — APK Release assinado (recomendado para uso diário sem perder dados ao atualizar):**
  1. Rode `npm run apk:sync` e `npm run apk:open`.
  2. No Android Studio: **Build → Generate Signed App Bundle / APK → APK**.
  3. Clique em **Create new...** para criar sua `.jks` (guarde o arquivo `.jks` e as senhas em backup seguro fora do Git).
  4. Escolha a variante **release** e gere o arquivo.
  Saída: `android\app\release\app-release.apk`.

### 5. Instalar no POCO F8 Pro e migrar dados PWA ↔ APK
- **Pelo cabo USB (Depuração USB ligada):**
  ```powershell
  adb install -r android\app\release\app-release.apk
  ```
- **Ou enviando o `.apk` para o celular** e autorizando instalação de fontes desconhecidas no HyperOS.
- **Migração de dados:** o PWA (Chrome) e o APK (WebView) têm armazenamentos independentes — é possível manter ambos instalados. Para sincronizar manualmente, use **Configurações → Exportar Backup JSON** e **Importar JSON**.

---

## Guia 2 — Acesso Ultra-Rápido e Tela de Bloqueio (POCO F8 Pro / HyperOS)

### Fase A — Mantendo o PWA
1. **App Shortcuts no `public/manifest.webmanifest`:** adicionar atalhos para `?quick=expense` (abrir Fast Pad em Despesa), `?voice=1` (ativar microfone ao abrir) e `?tab=dashboard`.
2. **Recursos nativos do HyperOS no POCO F8 Pro:**
   - **Barra Lateral (Sidebar):** fixar o KRONO na barra lateral para abrir em janela flutuante sobre qualquer app.
   - **Atalho na Tela de Bloqueio / Toque Traseiro:** configurar um gesto rápido em *Configurações → Tela de bloqueio* / *Atalhos por gestos*.
   - **MacroDroid / Tasker (opcional):** criar notificação fixa na tela de bloqueio com resposta rápida que envia `?nlp=<texto>` direto para o KRONO.

### Fase B — Recursos nativos no APK (Capacitor)
Com a pasta `android/` criada no Guia 1:
1. **Quick Settings Tile (`TileService` em Kotlin):** adiciona o botão **"+ Gasto KRONO"** na Central de Controle do HyperOS — basta puxar a barra de cima **mesmo na tela de bloqueio** para abrir o Fast Pad direto.
2. **Widget nativo (`AppWidgetProvider` + `capacitor-widget-bridge`):**
   - Widget na tela inicial exibindo **Safe-to-Spend de hoje** e **Limite diário**.
   - Botões diretos no widget: `+ Gasto`, `🎤 Voz` e `🔄 Transferir`.
   - Sempre que `Store.save()` rodar no JS dentro do APK, atualizar os dados compartilhados do widget via ponte nativa.

---

## Guia 3 — Implementação de IA Híbrida (`js/ai.js`)

Princípios para manter a filosofia **Zero-Friction** e a **privacidade**:
- **100% opcional (BYOK — Bring Your Own Key):** o usuário cola sua chave (ex.: Gemini Flash / Flash-Lite) nas Configurações; sem chave ou sem internet, o app usa normalmente o `NLPParser` local.
- **Nunca altera saldo sozinha:** a IA retorna JSON estruturado validado e pré-preenche um modal de confirmação de 1 toque.
- **Privacidade mínima:** em lançamentos envia apenas texto/áudio/imagem + nomes/IDs das contas e categorias (sem histórico nem saldos); no resumo mensal envia apenas totais agregados.

### Etapas recomendadas
1. **Fase 1 — Foto de Nota/Comprovante + Voz/Texto Inteligente:**
   - Criar módulo isolado `js/ai.js` chamando modelo multimodal com resposta em JSON Schema (`tx_type`, `amount_from`, `asset_from`, `account_from_id`, `account_to_id`, `fee_amount`, `installment_count`, `category_id`, `note`, `tags`, `tx_date`).
   - Adicionar botão de **câmera/galeria** ao lado do microfone no Fast Pad (`js/components/fastPad.js`) para ler fotos de notas fiscais (PYG/BRL/USD) e prints de Pix/transferência.
   - No comando de texto/voz, tentar `ai.parseCommand(...)` quando online e com chave configurada; se falhar ou estiver offline, cair automaticamente no `NLPParser.parse(...)`.
2. **Fase 2 — "Raio-X do Mês" no Dashboard:**
   - Adicionar botão **"Analisar meu mês"** na aba Safe-Spend enviando somente o resumo agregado (`monthSummary` atual vs anterior, top categorias, Safe-to-Spend, faturas e vencimentos em 14 dias) para receber 4–5 recomendações objetivas.
3. **Fase 3 — Compartilhar Comprovante + Memória Local de Hábitos:**
   - Registrar `share_target` no `manifest.webmanifest` (PWA) e *Intent Filter* `SEND` no `AndroidManifest.xml` (APK) para compartilhar comprovante direto do app do banco para o KRONO.
   - Salvar localmente mapeamentos aprendidos (`estabelecimento/descrição normalizada → categoria + conta`) para classificar gastos recorrentes instantaneamente sem custo de API.

---

## Guia 4 — Evolução Estrutural do Código (Médio Prazo)

1. **Fonte única de moedas (`js/config/currencies.js`):** unificar listas hoje duplicadas entre `rates.js`, `formatters.js`, `store.js`, `modals.js` e `index.html`.
2. **Desacoplar injeção de DOM em 3 camadas:** mover os templates injetados via `insertAdjacentHTML` por `enhancements.js` e `maintenance.js` para módulos/componentes dedicados, eliminando dependência implícita de ordem de inicialização.
3. **Dividir `store.js` e `modals.js`:** separar responsabilidades em serviços menores (`LedgerService`, `BillingService`, `StorageRepository` e controladores individuais por modal).
4. **Migrar `localStorage` para IndexedDB:** manter um migrador automático na primeira abertura para superar o limite de ~5 MB do navegador em históricos multi-ano.
5. **Qualidade estática:** adicionar `jsconfig.json` (`checkJs: true`) com JSDoc nos tipos financeiros e ESLint, além de evoluir o PIN para PBKDF2 + AES-GCM caso deseje criptografia dos dados em repouso.
