# KRONO • Plano de evolução

## Entrega 2.5
- Lançar e Extrato. Repetir por conta e moeda, desfazer lançamento simples, guardar buscas e revisar sugestões por descrição, categoria e bem. Repetições no arquivo e possíveis movimentações existentes ficam desmarcadas. Conferir saldo por moeda antes de importar.
- Saldo Livre. Criar uma reserva virtual em uma conta elegível, ajustar ou liberar sem gerar transações. Verificar o saldo após reservas, um déficit e as projeções da agenda em 7, 15, 30 e 90 dias. Recebimentos dependem de opção e nunca afetam o saldo disponível antes da baixa.
- Cartões. Consultar períodos e parcelas existentes, simular uma compra e ver os doze meses de faturas. Conferir fechamento e pagamento parcial.
- Bens. Registrar quilometragem, revisão e abastecimentos de tanque completo, com gastos por moeda. Conferir o cálculo usando dois abastecimentos em datas distintas.
- Interface. Manter uma mensagem temporária, gestos e prioridade de erro. Conferir as ações diretas no celular e a privacidade.

## Próximas entregas em ordem de dependência
1. Conciliação. Validar arquivos reais anonimizados de Atlas, GNB e Sicredi. Associar IVA, comissão e assinatura à compra, propor pareamento das duas pontas de transferências e impedir duplicação na reimportação. Só efetivar após revisão.
2. Planejamento. Oferecer período até o salário e calendário com saldo diário. Deduplicar a renda prevista contra recebíveis. Simular por moeda e cobrir virada do mês e lançamentos no cartão. Avaliar antecipação de parcelas considerando juros e descontos reais.
3. Experiência. Adicionar favoritos, organização de contas e navegação, gestos no extrato com reversão, busca global, painel configurável, logos autorizados, lembretes de revisão e alertas de orçamento. Medir usabilidade em 320 a 430 px.
4. Recuperação e acesso. Criar lixeira por espaço com restauração consistente de vínculos e saldos. Planejar autenticação WebAuthn com recuperação, aprovação de dispositivo e proteção do cofre offline.
5. Espaços. Verificar permissão em cada leitura e escrita. Garantir que uma transferência entre espaços seja atômica, idempotente e reversível antes de consolidar os espaços. Permitir painéis de família, clientes da CodeArt e vendas do Ateliê.
6. Automação. Começar por regras explicáveis, depois integração Android opcional e assistente de IA com escopo por espaço, consentimento para envio de dados e confirmação de alterações. Testar revogação e separação de usuários.

## Publicação
Conferir a versão, sincronização entre dispositivos e migração a partir de um backup. Após atualizar, usar clientes atuais antes de gravar reservas. Em caso de incidente, suspender gravações, preservar o estado e validar compatibilidade antes de restaurar uma versão anterior.
