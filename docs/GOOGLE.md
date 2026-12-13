# Entrada opcional com Google • piloto

A opção aparece em **Configurações → Segurança & Nuvem** quando o servidor está configurado. A rota inicial continua abrindo o modo habitual do aparelho. O login abre um cofre separado, inicialmente vazio. A mesma identidade Google volta ao mesmo cofre. O usuário pode sair pelas configurações.

## Configuração no servidor

1. No Google Cloud, configure a tela de consentimento, os usuários de teste e um cliente OAuth do tipo aplicativo da Web. Use apenas o escopo `openid`. O Krono não solicita e-mail, Drive ou Gmail.
2. Cadastre como URI de redirecionamento a origem pública HTTPS seguida de `/api/krono/google/callback`. Confira a grafia do domínio real. O valor de exemplo seria `https://app.example.org/api/krono/google/callback`.
3. Configure as variáveis abaixo no gerenciador de segredos do servidor. Nunca use o prefixo VITE_ nem registre os valores em Git ou no chat.
4. Execute `npm ci`, `npm run build` e `npm run serve:vps` com uma única instância. Configure o proxy para manter a origem e os cookies, sem registrar os parâmetros do retorno OAuth. Atualize o service worker antes do primeiro login.

| Variável | Valor |
|---|---|
| KRONO_PUBLIC_ORIGIN | Origem pública HTTPS sem barra final |
| KRONO_GOOGLE_CLIENT_ID | ID do cliente web |
| KRONO_GOOGLE_CLIENT_SECRET | Segredo do cliente web |
| KRONO_GOOGLE_VAULT_SECRET | Chave aleatória independente, gerada uma vez com `openssl rand -hex 32` |
| KRONO_VAULTS_DIR | Diretório persistente de cofres, com backup |

**Preserve a chave dos cofres e o diretório de dados.** A chave e o identificador Google determinam a localização do cofre. Perder ou alterar a chave sem migração impede encontrar os cofres existentes pelo login. Mantenha uma cópia protegida separada dos dados.

## Limites e recuperação

- Sessões em memória duram oito horas e terminam ao reiniciar o processo. O modo Google exige conexão. O conteúdo da aba conectada fica em memória até ser sincronizado. Não feche a aba com gravações pendentes. Se a sessão expirar, exporte o JSON pendente para um local privado.
- Sair da conta Google volta ao modo local. Dados locais preexistentes continuam no aparelho. Use perfis de navegador separados em aparelhos compartilhados.
- Vinculação de cofre antigo, migração assistida, autorização MCP com Google e suporte a múltiplas instâncias ficam para etapas posteriores. Não transfira dados reais neste piloto.
- Para desativar, remova o ID do cliente do ambiente e reinicie o processo após salvar as alterações pendentes. Preserve os cofres e a chave.

## Validação antes do lançamento

- Execute `npm run test:coverage`, `npm run build` e `node scripts/qa-google.mjs` com Chromium do Playwright ou a variável CHROMIUM_PATH. Os testes usam identidades e respostas simuladas.
- Em homologação HTTPS, use dois perfis Google de teste. Confirme recusa, entrada, recarga, saída, troca de conta, saldo isolado, recuperação após desconexão e preservação do modo local. Verifique também a PWA instalada no celular.

[Referência do Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)
