# Krono Finance • Plano de evolução

Base de trabalho v1.9.1 · 9cced5f · 13 de dezembro de 2026

**Primeira entrega proposta** — garantir que o painel e a IA informem o mesmo valor disponível para gastar. Preservar o uso local sem cadastro durante toda a evolução.

O [plano anterior](../PLANO_MELHORIAS.md) reúne o histórico, o APK e ideias de IA. Este quadro organiza as próximas entregas. As versões são sugestões. Cada caixa representa uma tarefa pendente. Marque-a após anexar ao item o teste ou a revisão que comprova o resultado.

## Ordem de execução

| Etapa | Prioridade | Depende de | Resultado esperado |
|---|---|---|---|
| 1.10 • Cálculos | Imediata | Base atual | Painel e MCP concordam |
| 1.11 • Recuperação | Alta | Pode começar em paralelo | Sincronização e restauração verificadas |
| 2.0 • Contas opcionais | Alta para piloto | 1.10 e 1.11 | Duas pessoas operam sem misturar dados |
| 2.1 • MCP conectado | Alta para distribuição | Contas e permissões | Cada usuário controla o acesso da IA |
| Piloto comercial | Após validação | 2.0, mais 2.1 para oferecer IA | Decisão de lançamento com evidências |

## 1.10 • Cálculos consistentes

- [x] **FIN-01** Reproduzir a divergência em um teste automatizado. Fixar data, contas e cotações. Comparar o valor do painel em `js/components/dashboardView.js` com `getFinancialSummary` em `mcp/kronoService.js`.
- [x] **FIN-02** Extrair a regra para uma função compartilhada em `js/finance.js`, sem depender do navegador. Proposta para PYG baseada no painel atual — compra para saldo positivo, venda para saldo negativo e fatura. Definir também a taxa das despesas fixas e documentar o arredondamento.
- [x] **FIN-03** Usar a função nas duas interfaces. Comparar disponível, déficit, reservas e limite diário. Conferir a data da cotação e definir como sinalizar dados desatualizados.
- [x] **FIN-04** Separar o resumo do mês consultado do disponível de hoje. Testar uma consulta de novembro feita em dezembro e identificar o período de cada indicador na resposta.

### Casos de aceite para FIN-01 a FIN-03

Usar dados fictícios independentes, sem outras reservas, com USD a Gs. 7.400 na compra, 7.500 na média e 7.600 na venda.

| Entrada | Resultado esperado nas duas interfaces |
|---|---|
| US$ 100 em dinheiro | Gs. 740.000 disponíveis |
| Gs. 1.000.000 em dinheiro e fatura de US$ 100 | Gs. 240.000 disponíveis |
| Gs. 100.000 e despesa fixa pendente de Gs. 150.000 | Disponível zero e déficit de Gs. 50.000 |
| Gs. 90.000 livres no último dia do mês | Limite diário de Gs. 90.000 |
| Única conta excluída do saldo diário | Disponível zero |

**Concluir quando** o primeiro teste demonstrar a divergência na versão original e todos os casos passarem após a correção. Acrescentar cenários com BRL, USDT opcional e moeda base diferente de PYG.

### Evidência da implementação na branch fix/fin-01-saldo-mcp

- FIN-01 e FIN-02 — [Regressão do painel e MCP](../tests/regression.test.js). Antes, o MCP retornava 750.000 e o painel 740.000. Depois, ambos retornaram 740.000 com as mesmas taxas.
- FIN-03 e FIN-04 — [Cenários de câmbio e períodos](../tests/safe-to-spend.test.js) e [teste do protocolo](../tests/mcp-server.test.js). Compra para saldos positivos e venda para negativos e faturas em PYG quando houver cotação do par. Despesas fixas e patrimônio mantêm a taxa média. Cada conversão arredonda na moeda de destino. O limite diário arredonda apenas na apresentação.
- Validação local — 113 testes passaram, cobertura de linhas de 86,64%, build concluído e 13 verificações de interface aprovadas em Chromium com dados de teste.
- Limite — cada dispositivo e servidor ainda pode usar cotações ou datas locais diferentes. O horário do câmbio identifica a última atualização do conjunto de moedas, sem garantir a idade de cada par. Próximo passo recomendado antes do lançamento — validar taxas manuais e fuso horário entre servidor e aparelho real.
- Reversão — reverter o commit de implementação e recompilar. Os registros financeiros existentes não exigem migração.

## 1.11 • Sincronização e recuperação

- [x] **DAD-01** Simular dois aparelhos com lançamentos offline distintos. Reconectar em ordem inversa, repetir o envio e verificar que cada lançamento aparece uma vez.
- [x] **DAD-02** Simular edição e exclusão simultâneas do mesmo registro. Documentar o resultado esperado e verificar que uma exclusão antiga não apaga uma edição sem aviso.
- [x] **DAD-03** Restaurar um backup em cofre temporário vazio. Comparar identificadores, quantidades, saldos por moeda e obrigações com a origem. Registrar procedimento e tempo de recuperação.

**Concluir quando** os testes em `tests/sync-merge.test.js`, `tests/mcp-sync.test.js` e `tests/mcp-storage.test.js` cobrirem os cenários e a restauração puder ser repetida sem tocar nos dados reais.

### Evidência da implementação na branch fix/1.11-sync

- [DAD-01](../tests/mcp-sync.test.js) — servidor HTTP local e dois estados offline simulados. Com saldo 1.000 e débitos 100 e 200, ambas as ordens de reconexão e a repetição do envio resultaram em dois registros e saldo 700.
- [DAD-02](../tests/sync-merge.test.js) — a exclusão de um lançamento inalterado é mantida. Se houve edição concorrente, colisão de identificador ou falta da referência comum após reiniciar, a sincronização automática pausa no conflito. Exportar a cópia local e comparar com a remota antes de reconciliar. A escolha entre versões ainda é manual.
- [DAD-03](../tests/mcp-storage.test.js) — repetir com `node --test --test-name-pattern="daily backup restores" tests/mcp-storage.test.js`. O teste grava um cofre fictício, lê a cópia diária, grava em outro diretório vazio, compara todos os dados e revisões e remove os temporários. Foram 1,62 ms em uma execução local com uma conta, três moedas, uma despesa e uma obrigação. O tempo varia com volume e disco.
- Não houve migração de dados. Para desfazer, reverter o commit e recompilar. Antes de liberar, testar em dois celulares e validar o procedimento de reconciliação.

## 2.0 • Contas opcionais e isolamento

**Piloto implementado em feat/google-login** — [configuração, testes e limites](GOOGLE.md). Entrada opcional, cofres separados e saída passaram em simulação. CTA-01 continua aberta para validação com Google real. CTA-02 foi verificada com cofres de teste.

**CTA-01 em validação • feat/google-import** — [Cópia assistida por JSON](GOOGLE.md) para cofre pessoal vazio. Os testes em tests/migration.test.js, tests/google-login.test.js e scripts/qa-google.mjs cobrem cancelamento, PIN, prévia, isolamento, histórico e repetição. Pendentes a validação com conta Google real e a recuperação em outro aparelho.

### Proposta de entrada com Google

1. Oferecer **Continuar com Google** e **Usar neste aparelho**. O modo local permanece disponível sem rede. Não solicitar acesso a Drive, Gmail ou contatos.
2. Validar o token de identidade no servidor com a biblioteca oficial, incluindo assinatura, emissor, destinatário e validade. Associar o identificador estável do Google (`sub`) a uma conta interna. Nunca vincular cofres pela coincidência de e-mail.
3. Criar sessão própria do Krono com expiração e revogação. Manter permissões de cofre no servidor e autorização do MCP separada da entrada Google.
4. Na primeira entrada, mostrar separadamente dados locais e cofres autorizados. Para importar um cofre, verificar posse, oferecer backup e apresentar quantidades e saldos por moeda antes da confirmação. Cancelar deve manter as duas versões intactas.
5. Separar armazenamento local por conta e cofre. Ao trocar de conta, tratar alterações pendentes antes de desconectar, cancelar requisições antigas e impedir que o próximo usuário veja dados anteriores.
6. Validar primeiro em ambiente de teste com duas contas, recusa do login, sessão expirada, aparelho compartilhado e reconexão offline. Para ativar, cadastrar as origens HTTPS no Google Cloud e configurar o ID de cliente web por ambiente.

Referência para implementação — [Google Identity Services](https://developers.google.com/identity/siwg/best-practices).

### Tarefas

- [ ] **CTA-01** Manter o modo local. No modo conectado, oferecer cadastro, recuperação e encerramento de sessões. Vincular o cofre existente à conta somente após comprovar a posse e confirmar a importação.
- [x] **CTA-02** Ampliar `tests/multi-user.test.js` com dois usuários fictícios. Verificar separação de consultas, gravações, exportações e backups pela API e pelo MCP.
  - Verificação local em fix/cta-02-isolamento com dois cofres independentes, mesma identificação de conta e débitos simultâneos. Conferidos os saldos, lançamentos, cotações individuais, exportações MCP, estado da API e arquivos de backup diário. Um terceiro cofre novo iniciou sem moedas privadas. Chaves divergentes entre a URL e os cabeçalhos são recusadas.
  - Reproduzir com `node --test tests/multi-user.test.js tests/google-login.test.js`. As sessões Google usam identidades simuladas. A autorização do MCP por Google permanece em MCP-01.
- [ ] **CTA-03** Medir concorrência e tempo de gravação com dados sintéticos. Decidir sobre PostgreSQL com base nos resultados. Se migrar, ensaiar importação, conferência por moeda e retorno ao armazenamento anterior.

**Concluir quando** o usuário local conseguir operar offline, o conectado recuperar acesso e nenhum teste cruzado alterar ou revelar registros do outro cofre.

## 2.1 • Integração com IA

- [ ] **MCP-01** Disponibilizar OAuth em endereço estável sem segredo na URL. Planejar a troca das chaves antigas e testar a reconexão dos clientes existentes.
- [ ] **MCP-02** Separar consulta e escrita. Permitir revogar uma integração. Registrar ação, horário e resultado sem guardar credenciais.
- [ ] **MCP-03** Testar com dados fictícios uma consulta, um lançamento, a repetição do pedido e a revogação. Garantir um único lançamento após repetição da mesma operação.
- [ ] **MCP-04** Preparar a demonstração, a política de privacidade e as instruções de revisão. Conferir os requisitos vigentes antes da submissão. Validar separadamente o funcionamento no Android.

**Concluir quando** o acesso de leitura impedir escrita, a revogação bloquear novas chamadas e o saldo retornado coincidir com o painel. A aprovação externa deve ser acompanhada separadamente.

## Piloto comercial

- [ ] **PIL-01** Observar usuários cadastrando uma despesa em guaranis, consultando o limite diário e recuperando um registro. Medir tempo, erros e pedidos de ajuda.
- [ ] **PIL-02** Registrar incidentes e priorizar os que afetam saldos ou acesso. Suspender expansão se houver mistura de dados, perda de registros ou divergência financeira sem explicação.
- [ ] **PIL-03** Decidir sobre planos pagos, família e empresas a partir do uso observado. Manter APK e IA local como propostas independentes.

## Rotina de entrega

1. Abrir uma branch por mudança e indicar o código da tarefa, por exemplo `fix/fin-01-saldo-mcp`.
2. Registrar comportamento atual, resultado esperado e dados fictícios usados na verificação.
3. Executar `npm run test:coverage` e `npm run build`. Para mudanças visuais, executar também `npm run test:ui` e conferir no celular.
4. Registrar resultado, limitações e como desfazer a mudança. Para migrações, testar a restauração antes de aplicar em produção.
5. Atualizar este quadro com a evidência e selecionar a próxima tarefa desbloqueada.
