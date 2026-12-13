# Entrada opcional com Google • piloto

A opção aparece em **Configurações → Segurança & Nuvem** quando o servidor está configurado. A rota inicial continua abrindo o modo habitual do aparelho. O login abre um cofre separado, inicialmente vazio. A mesma identidade Google volta ao mesmo cofre. O usuário pode sair pelas configurações.

## Configuração no servidor

1. No Google Cloud, configure a tela de consentimento, os usuários de teste e um cliente OAuth do tipo aplicativo da Web. Use os escopos `openid` e `profile` para identificar a conta e mostrar seu nome. O Krono não solicita e-mail, Drive ou Gmail.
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
- Vinculação automática de cofre antigo, autorização MCP com Google e suporte a múltiplas instâncias ficam para etapas posteriores. Não transfira dados reais neste piloto.
- Para desativar, remova o ID do cliente do ambiente e reinicie o processo após salvar as alterações pendentes. Preserve os cofres e a chave.

## Validação antes do lançamento

- Execute `npm run test:coverage`, `npm run build` e `node scripts/qa-google.mjs` com Chromium do Playwright ou a variável CHROMIUM_PATH. Os testes usam identidades e respostas simuladas.
- Em homologação HTTPS, use dois perfis Google de teste. Confirme recusa, entrada, recarga, saída, troca de conta, saldo isolado, recuperação após desconexão e preservação do modo local. Verifique também a PWA instalada no celular.

[Referência do Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)

## Cofre familiar e histórico

Cada pessoa entra com sua própria conta Google. Em Configurações → Segurança & Nuvem → Compartilhar em casal, uma gera o convite e envia o código em particular. A outra cola o código e aceita. Quem gerou toca em **Verificar aceite**. O convite expira em dez minutos, funciona uma vez e é invalidado ao gerar outro ou reiniciar o servidor.

O cofre familiar começa vazio. Os dois membros podem ler e alterar seus dados. Use **Abrir cofre pessoal** ou **Abrir cofre familiar** para alternar. Confira o cofre indicado no cabeçalho antes de lançar. Encerrar o compartilhamento retira o acesso dos dois. Exporte os dados necessários antes. Um novo convite cria outro cofre. Inclua o arquivo households.json e os diretórios de cofres nos backups protegidos do servidor.

Em **Extrato → Histórico de movimentações**, filtre por pessoa. O servidor compara os lançamentos antes e depois de cada sincronização aceita. Registra o nome do perfil, identificador interno, horário do servidor e criação, edição ou exclusão. O nome no extrato identifica a conta que registrou o lançamento. O nome pode mudar no Google. A marca “você” usa o identificador da conta.

O histórico registra versões sincronizadas. Importações ficam atribuídas à conta que as enviou. Várias ações antes de uma sincronização aparecem pelo resultado final. Não há atribuição retroativa, identificação de quem estava com o aparelho nem autoria individual para login compartilhado, uso local ou chave MCP. Os backups diários do servidor preservam o histórico, que não faz parte do JSON exportado pelo navegador. A remoção de um lançamento mantém os dados resumidos no histórico.


## Copiar um backup local para a conta Google

1. No aparelho de origem, desbloqueie o Krono e use **Configurações → Exportar Backup Completo (JSON)**. Guarde esse arquivo em local privado. Ele contém dados financeiros legíveis, mesmo quando o app usa PIN.
2. Entre com Google e abra o cofre pessoal vazio. Em **Configurações → Importação, Auditoria & Backup**, escolha **Copiar backup local para o cofre pessoal**. Selecione o JSON de até 10 MB. Se o arquivo indicar proteção por PIN, o navegador pede o PIN antes da prévia.
3. Confira o destino, o número de contas e lançamentos e os saldos nominais por moeda. Cancelar mantém os dois lados intactos. Confirmar copia o conteúdo e as preferências do arquivo. A cópia não envia o PIN local, seu hash, o sal ou as cópias locais de recuperação.
4. Depois da recarga, confira o extrato. A marca **Importado por** identifica a conta que fez a cópia. O arquivo local continua disponível e não acompanha novas alterações automaticamente.

A migração exige sessão Google ativa e revisão atual. O servidor recusa o cofre familiar e cofres com registros ou histórico. Antes de gravar, guarda a versão anterior em backups/before-import-REVISAO.json e confere a revisão da cópia. O administrador pode restaurar esse arquivo com o serviço parado após preservar a versão atual. Não há mesclagem entre cofres.

A confirmação do PIN é uma verificação local do arquivo selecionado. O JSON não é assinado e não comprova, por si só, a propriedade de um cofre remoto. A migração não concede acesso por chave a outra conta.

## Roteiro de ativação em homologação

1. Abra o [Google Cloud](https://console.cloud.google.com/) e selecione ou crie o projeto Krono Finance. Em **Google Auth Platform → Branding**, clique em **Get started** se necessário. Preencha nome, e-mail de suporte e contato do desenvolvedor.
2. Em **Audience**, escolha **External** para contas pessoais. Mantenha em teste e adicione as duas contas em **Test users**. Confira os escopos `openid` e `profile` em **Data Access**.
3. Em **Clients → Create client → Web application**, use um nome como Krono Web. Em **Authorized redirect URIs** adicione o endereço HTTPS do app seguido de `/api/krono/google/callback`, sem barra final. Não use o endereço MCP. A troca do código de autorização ocorre no servidor.
4. Configure as variáveis da tabela acima no processo Node. Preserve as variáveis existentes, inclusive os diretórios de dados. Use uma instância separada para homologação com diretório de teste. Não use credenciais de produção nos testes.
5. Após iniciar o processo, abra `/api/krono/google/session` no domínio da aplicação em janela privada. O resultado esperado antes do login é `{"enabled":true}`. Se aparecer false, confira modo multi, origem HTTPS e as três variáveis KRONO_GOOGLE_* no processo ativo. Se aparecer HTML, confira se o proxy encaminha a API ao servidor Node.
6. Teste o login pelo botão do Krono, confirme o nome no cofre pessoal e saia. Repita com o outro perfil em outro navegador. Antes de compartilhar o cofre, crie lançamentos fictícios separados e confira os extratos. Não envie capturas com cookies ou códigos de autorização.

[Configuração da tela de consentimento](https://developers.google.com/workspace/guides/configure-oauth-consent) · [Criação do cliente web](https://developers.google.com/workspace/guides/create-credentials)
