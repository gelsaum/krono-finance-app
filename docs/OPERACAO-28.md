# KRONO 2.8.0 · Operação

O padrão continua em JSON. A pasta persistente dos cofres contém também identificação de usuários, sessões, permissões e cópias locais. Mantenha seu caminho absoluto e o backup completo do volume inclusive com PostgreSQL.

## Ativação planejada do PostgreSQL

1. Use primeiro uma cópia isolada do volume com os mesmos caminhos internos. Configure KRONO_DATABASE_URL como segredo, KRONO_VAULTS_DIR para o diretório de cofres e KRONO_DATA_FILE para o arquivo principal. Use uma base exclusiva e vazia, com transporte seguro. Preserve a configuração de modo multiusuário.
2. Pause todos os escritores, inclusive MCP, e faça uma cópia integral. Compare o inventário de cofres com a origem. Execute `node scripts/postgres.mjs import` e depois `node scripts/postgres.mjs verify`. A importação cria a tabela e insere apenas registros ausentes. A verificação confere o conteúdo integral de cada arquivo de origem pela revisão, exceto o horário de exportação. Não altere caminhos, pois a chave deriva do caminho absoluto.
3. Se houver divergências, mantenha a escrita suspensa, investigue e volte ao JSON original antes de liberar acessos. Repita com a origem final em base limpa. Somente depois de validar as contagens e revisões, defina KRONO_STORAGE=postgres para todos os processos e reinicie. Confira saldos e histórico por espaço antes de liberar. Os arquivos JSON deixam de receber escritas.
4. Depois de novas gravações em PostgreSQL, voltar ao JSON exige exportar e conferir as alterações posteriores. Nunca aponte o serviço para os arquivos antigos diretamente. Faça também backup regular da base.

## Recuperação

KRONO_BACKUP_DIR habilita a segunda cópia diária em um volume separado montado para o processo. Use armazenamento privado criptografado, teste permissões, monitore erros e configure retenção no destino externo. A pasta por cofre corresponde ao hash do caminho. Restaure primeiro em ambiente isolado, valide o arquivo e compare transações, saldos, parcelas e vínculos. A lixeira cobre exclusões de lançamentos no app por até 30 dias. A expiração ocorre ao carregar ou salvar. Os backups têm retenção própria.

## Dispositivos

Início é opcional. Atalhos, logos e lembretes locais usam o armazenamento do navegador com o prefixo do espaço. O fuso e as notificações push do servidor continuam vinculados ao cofre. Os envios usam a revisão global e versões dos lançamentos. O conteúdo pendente fica no cofre local, com até 250 marcadores e 40 registros de tentativa. O envio completo continua disponível em caso de conflito. A revogação de sessões Google não invalida chaves pessoais nem apaga arquivos já baixados.
