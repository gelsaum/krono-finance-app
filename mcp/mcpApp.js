import { movements, totals } from '../js/utils/ledgerInsights.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { APP_VERSION } from '../js/version.js';
import {
  addFixedExpense,
  addInstallments,
  addTransaction,
  deleteTransaction,
  getCardInvoices,
  getFinancialSummary,
  getRates,
  handleBackup,
  importStatementBatch,
  ingestNotification,
  listAccounts,
  listFixedExpenses,
  listInstitutionGroups,
  listPayables,
  listNotifications,
  listReceivables,
  listSubscriptions,
  listTransactions,
  manageAccount,
  manageCategory,
  manageInstitutionGroup,
  manageSubscription,
  confirmSubscriptionCharge,
  createReceivable,
  receiveReceivable,
  getNotificationSettings,
  updateNotificationSettings,
  createPayable,
  payPayable,
  parseNaturalText,
  payCardInvoice,
  payFixedExpense,
  reconcileBalance,
  refreshRates,
  updateTransaction
} from './kronoService.js';

function jsonResult(data) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }]
  };
}

function errorResult(err) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: 'text', text: message }]
  };
}

function registerJsonTool(server, runtime, { name, title, description, inputSchema, annotations, mode = 'read', handler }) {
  if(runtime.invoke){
    const write=mode!=='read';
    if(!runtime.allowed(name,write))return;
    inputSchema={...inputSchema,space:z.string().min(1).optional().describe('Nome ou ID do espaço. Se omitido, usa o padrão. Confirme ambiguidades.')};
    if(write){
      inputSchema.operation_id=z.string().min(8).max(100).optional().describe('Obrigatório para gravar. Gere um UUID por pedido e reutilize ao repetir ou após aprovação.');
      inputSchema.preview=z.boolean().optional().describe('Simular sem gravar. Mostre a prévia ao usuário antes de confirmar.');
      description+=' Se awaiting_approval, aguarde aprovação no app. Nunca gere outro ID para repetir o pedido.';
    }
  }
  server.registerTool(
    name,
    {
      title,
      description,
      inputSchema,
      annotations
    },
    async (args = {}) => {
      try {
        const resolvedMode = typeof mode === 'function' ? mode(args) : mode;
        if(runtime.invoke)return jsonResult(await runtime.invoke(name,title,args,resolvedMode==='write',handler));
        const exec = resolvedMode === 'write' ? runtime.write : runtime.read;
        const result = await exec(ctx => handler(ctx, args),{actor:'MCP',via:'MCP'});
        return jsonResult(result);
      } catch (err) {
        if(runtime.invoke&&(!err.message||err.message.includes('/')||err.code))return errorResult('Não foi possível concluir a operação. Verifique os dados no KRONO.');
        return errorResult(err);
      }
    }
  );
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const MUTATE_ADD = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const MUTATE_DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };

/**
 * Builds and configures the Krono Finance MCP server over the provided runtime.
 */
export function createKronoMcpServer(runtime) {
  const server = new McpServer({
    name: 'krono-finance',
    version: APP_VERSION
  });

  const entryFields={
      tx_type: z.enum(['EXPENSE', 'INCOME', 'SWAP']).describe('Tipo do lançamento.'),
      account_from_id: z.string().optional().describe('Conta de origem (obrigatória em EXPENSE e SWAP).'),
      account_to_id: z.string().optional().describe('Conta de destino (obrigatória em INCOME e SWAP).'),
      asset_from: z.string().optional().describe('Moeda/ativo de origem (padrão: moeda da conta).'),
      amount_from: z.number().positive().optional().describe('Valor de saída (obrigatório em EXPENSE e SWAP).'),
      asset_to: z.string().optional().describe('Moeda/ativo de destino (padrão: moeda da conta).'),
      amount_to: z.number().positive().optional().describe('Valor de entrada (obrigatório em INCOME; em SWAP é convertido se omitido).'),
      fee_amount: z.number().min(0).optional().describe('Tarifa adicional em SWAP na moeda de origem.'),
      asset_id: z.string().optional().describe('ID de um bem cadastrado'),
      category_id: z.string().optional().describe('ID da categoria.'),
      tags: z.array(z.string()).optional().describe('Tags (ex: ["#almoço", "#trabalho"]).'),
      note: z.string().optional().describe('Descrição/nota do lançamento.'),
      tx_date: z.string().optional().describe('Data ISO-8601 (padrão: agora).')
    };
  if(runtime.invoke){
    registerJsonTool(server,runtime,{name:'krono_list_spaces',title:'Espaços autorizados',
      description:'Veja espaços e padrão da conexão. Não adivinhe o espaço em caso de dúvida.',inputSchema:{},annotations:READ_ONLY});
    registerJsonTool(server,runtime,{name:'krono_catalog',title:'Contas, categorias, pessoas, bens e apelidos',
      description:'Consulte os IDs e apelidos disponíveis. Use o apelido ou ID no campo correspondente.',inputSchema:{},annotations:READ_ONLY});
    registerJsonTool(server,runtime,{name:'krono_undo_last',title:'Desfazer último lançamento da integração',
      description:'Estorna o último lançamento ou lote simples da conexão após revisão no app.',mode:'write',inputSchema:{},annotations:MUTATE_DESTRUCTIVE,
      handler:ctx=>{
        const ids=ctx.last?.created||[];
        if(!ids.length)throw Error('Não há lançamento recente desta conexão.');
        const rows=ids.map(id=>ctx.store.transactions.find(t=>t.id===id));
        if(rows.some(t=>!t||t.record_rev!==1||t.subscription_id||t.payable_id||t.receivable_id||t.installment_group||t.fixed_expense_id||t.card_payment_period||t.adjustment))
          throw Error('Lançamento alterado ou vinculado. Revise no extrato.');
        return ids.map(id=>deleteTransaction(ctx,{id}));
      }});
  }
  // 1. Read-only query tools
  registerJsonTool(server, runtime, {
    name: 'krono_get_summary',
    title: 'Resumo Financeiro e Safe-to-Spend',
    description: 'Saldo livre atual após metas, fixas, contas, assinaturas e faturas. O período filtra somente o relatório mensal. Confira o modo e a data final retornados.',
    inputSchema: {
      mode: z.enum(['month','all','payday']).optional().describe('month até o fim do mês (padrão), all cartão integral, payday até a véspera da renda prevista ou fim do mês sem previsão válida.'),
      currency: z.string().optional().describe('Moeda alvo (ex: PYG, BRL, USD, EUR). Usa a moeda base se omitida.'),
      period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().describe('Mês no formato YYYY-MM. Usa o mês atual se omitido.')
    },
    annotations: READ_ONLY,
    handler: (ctx, args) => getFinancialSummary(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_list_accounts',
    title: 'Listar Contas e Carteiras',
    description: 'Lista contas bancárias fiat, dinheiro em espécie, carteiras cripto e cartões de crédito com seus saldos e limites.',
    inputSchema: {
      includeArchived: z.boolean().optional().describe('Incluir contas arquivadas (padrão false).'),
      type: z.enum(['FIAT_BANK', 'CASH', 'CRYPTO_WALLET', 'CREDIT_CARD']).optional().describe('Filtrar por tipo de conta.'),
      currency: z.string().optional().describe('Moeda para exibir o saldo convertido.')
    },
    annotations: READ_ONLY,
    handler: (ctx, args) => listAccounts(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_list_transactions',
    title: 'Listar Lançamentos (Extrato)',
    description: 'Consulta o extrato de transações com filtros por mês, tipo, conta, categoria, tag ou texto.',
    inputSchema: {
      period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().describe('Filtrar por mês YYYY-MM.'),
      type: z.enum(['EXPENSE', 'INCOME', 'SWAP']).optional().describe('Filtrar por tipo de transação.'),
      accountId: z.string().optional().describe('Filtrar por ID da conta de origem ou destino.'),
      categoryId: z.string().optional().describe('Filtrar por ID da categoria.'),
      tag: z.string().optional().describe('Filtrar por tag (com ou sem #).'),
      search: z.string().optional().describe('Busca textual em nota, tags, moeda, conta ou categoria.'),
      limit: z.number().int().min(1).max(200).optional().describe('Máximo de itens (padrão 50).'),
      offset: z.number().int().min(0).optional().describe('Deslocamento para paginação.')
    },
    annotations: READ_ONLY,
    handler: (ctx, args) => listTransactions(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_get_card_invoices',
    title: 'Faturas de Cartão de Crédito',
    description: 'Retorna ciclos de fatura (YYYY-MM), vencimento e valor aberto ou crédito de um cartão.',
    inputSchema: {
      accountId: z.string().describe('ID da conta do cartão de crédito.')
    },
    annotations: READ_ONLY,
    handler: (ctx, args) => getCardInvoices(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_list_fixed_expenses',
    title: 'Despesas Fixas e Vencimentos',
    description: 'Lista vencimentos mensais pendentes/pagos, projeção de próximos dias e modelos de despesas fixas.',
    inputSchema: {
      futureDays: z.number().int().min(0).max(365).optional().describe('Dias futuros para projeção (padrão 14).'),
      includeArchived: z.boolean().optional().describe('Incluir despesas fixas arquivadas.'),
      onlyPending: z.boolean().optional().describe('Retornar apenas ocorrências pendentes.')
    },
    annotations: READ_ONLY,
    handler: (ctx, args) => listFixedExpenses(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_get_rates',
    title: 'Cotações e Conversor Multi-Moeda',
    description: 'Consulta cotações salvas (PYG, BRL, USD, EUR, USDT, BTC, ETH, SOL, etc.) e converte valores entre ativos.',
    inputSchema: {
      from: z.string().optional().describe('Moeda/ativo de origem (ex: USD).'),
      to: z.string().optional().describe('Moeda/ativo de destino (ex: PYG).'),
      amount: z.number().optional().describe('Quantidade a converter (padrão 1).')
    },
    annotations: READ_ONLY,
    handler: (ctx, args) => getRates(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_refresh_rates',
    title: 'Atualizar Cotações Online',
    description: 'Busca cotações ao vivo (Fiat + Binance Cripto) e atualiza o cache local.',
    inputSchema: {},
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (ctx) => refreshRates(ctx)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_parse_text',
    title: 'Interpretar Lançamento em Linguagem Natural',
    description: 'Usa o NLPParser do KRONO para extrair rascunho de transação a partir de texto livre (ex: "Almoço 45 mil guaranis banco Atlas #trabalho").',
    inputSchema: {
      text: z.string().min(1).describe('Frase descrevendo a despesa, receita ou swap.')
    },
    annotations: READ_ONLY,
    handler: (ctx, args) => parseNaturalText(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_list_properties', title:'Bens e custos por moeda',
    description:'Lista bens e respectivos gastos e receitas, com filtro mensal opcional. Use o id em asset_id.',
    inputSchema:{month:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),asset_id:z.string().optional()},
    annotations:READ_ONLY,
    handler:({store},args)=>({properties:store.properties.filter(a=>!args?.asset_id||a.id===args.asset_id).map(a=>{
      const rows=movements(store.transactions,args?.month,a.id);
      return {...a,totals:totals(rows),categories:totals(rows,t=>store.categories.find(c=>c.id===t.category_id)?.name||'Sem categoria')};
    })})
  });
  // 2. Write / Mutation tools
  registerJsonTool(server, runtime, {
    name: 'krono_add_transaction',
    title: 'Registrar Transação',
    description: 'Cria um lançamento EXPENSE, INCOME ou SWAP, atualizando saldos das contas e salvando snapshot cambial.',
    mode: 'write',
    inputSchema: entryFields,
    annotations: MUTATE_ADD,
    handler: (ctx, args) => addTransaction(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_update_transaction',
    title: 'Editar Transação',
    description: 'Atualiza um lançamento existente preservando integridade de saldos, faturas e despesas fixas.',
    mode: 'write',
    inputSchema: {
      id: z.string().describe('ID da transação.'),
      account_from_id: z.string().optional(),
      account_to_id: z.string().optional(),
      asset_from: z.string().optional(),
      amount_from: z.number().positive().optional(),
      asset_to: z.string().optional(),
      amount_to: z.number().positive().optional(),
      fee_amount: z.number().min(0).optional(),
      category_id: z.string().nullable().optional(),
      tags: z.array(z.string()).optional(),
      note: z.string().optional(),
      tx_date: z.string().optional()
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => updateTransaction(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_delete_transaction',
    title: 'Excluir Transação',
    description: 'Remove uma transação pelo ID e estorna automaticamente o impacto no saldo e em despesas fixas.',
    mode: 'write',
    inputSchema: {
      id: z.string().describe('ID da transação a excluir.')
    },
    annotations: MUTATE_DESTRUCTIVE,
    handler: (ctx, args) => deleteTransaction(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_add_installments',
    title: 'Lançar Compra Parcelada no Cartão',
    description: 'Divide uma despesa de cartão de crédito em 1 a 36 parcelas mensais exatas.',
    mode: 'write',
    inputSchema: {
      account_from_id: z.string().describe('ID do cartão de crédito.'),
      total_amount: z.number().positive().describe('Valor TOTAL da compra na moeda do cartão.'),
      installment_count: z.number().int().min(1).max(36).describe('Número de parcelas (1 a 36).'),
      asset_from: z.string().optional().describe('Moeda do cartão (padrão: default_currency do cartão).'),
      category_id: z.string().optional(),
      tags: z.array(z.string()).optional(),
      note: z.string().optional(),
      tx_date: z.string().optional().describe('Data da primeira parcela em ISO-8601.')
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => addInstallments(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_pay_card_invoice',
    title: 'Pagar Fatura de Cartão',
    description: 'Registra pagamento parcial ou total de uma fatura de cartão a partir de outra conta.',
    mode: 'write',
    inputSchema: {
      cardAccountId: z.string().describe('ID do cartão de crédito.'),
      sourceAccountId: z.string().describe('ID da conta de origem pagadora.'),
      period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().describe('Período YYYY-MM da fatura (padrão: ciclo atual).'),
      amount: z.number().positive().optional().describe('Valor a pagar na moeda do cartão (padrão: saldo total da fatura).')
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => payCardInvoice(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_add_fixed_expense',
    title: 'Criar Despesa Fixa Recorrente',
    description: 'Cadastra uma nova despesa fixa mensal com dia de vencimento e moeda.',
    mode: 'write',
    inputSchema: {
      name: z.string().min(1).describe('Nome da despesa fixa.'),
      amount: z.number().min(0).describe('Valor mensal.'),
      currency: z.string().optional().describe('Moeda (padrão: baseCurrency).'),
      due_day: z.number().int().min(1).max(31).optional().describe('Dia de vencimento (1 a 31).'),
      category_id: z.string().optional().describe('ID da categoria.')
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => addFixedExpense(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_pay_fixed_expense',
    title: 'Pagar Despesa Fixa',
    description: 'Registra pagamento parcial ou total de um vencimento mensal de despesa fixa, debitando a conta de origem.',
    mode: 'write',
    inputSchema: {
      fixedExpenseId: z.string().describe('ID da despesa fixa.'),
      accountId: z.string().describe('ID da conta pagadora (não pode ser cartão de crédito).'),
      period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().describe('Mês YYYY-MM do vencimento (padrão: mês atual).'),
      amount: z.number().positive().optional().describe('Valor pago na moeda da despesa (padrão: saldo restante).')
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => payFixedExpense(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_reconcile_balance',
    title: 'Conciliar Saldo Real',
    description: 'Cria um lançamento de ajuste (#ajuste) para alinhar o saldo registrado com o saldo real conferido.',
    mode: 'write',
    inputSchema: {
      accountId: z.string().describe('ID da conta (não aplicável a cartão de crédito).'),
      actualBalance: z.number().describe('Saldo real conferido na conta.'),
      asset: z.string().optional().describe('Moeda/ativo conferido (padrão: default_currency da conta).')
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => reconcileBalance(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_manage_account',
    title: 'Gerenciar Contas e Cartões',
    description: 'Cria, edita (nome, tipo, moeda quando sem lançamentos, limite e fechamento/vencimento), arquiva, reativa ou exclui contas bancárias, carteiras cripto e cartões.',
    mode: 'write',
    inputSchema: {
      action: z.enum(['create', 'update', 'archive', 'unarchive', 'delete']),
      id: z.string().optional().describe('ID da conta (obrigatório em update/archive/unarchive/delete).'),
      name: z.string().optional().describe('Nome da conta.'),
      type: z.enum(['FIAT_BANK', 'CASH', 'CRYPTO_WALLET', 'CREDIT_CARD']).optional(),
      default_currency: z.string().optional(),
      initial_balance: z.number().optional(),
      include_in_daily_balance: z.boolean().optional(),
      credit_limit: z.number().positive().optional(),
      due_day: z.number().int().min(1).max(31).optional(),
      closing_day: z.number().int().min(1).max(31).optional(),
      invert_balance_to_debt: z.boolean().optional().describe('Ao converter conta com saldo positivo em cartão, converte o saldo em fatura em aberto.'),
      delete_transactions: z.boolean().optional().describe('Em action=delete, confirma exclusão dos lançamentos vinculados à conta.')
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => manageAccount(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_manage_category',
    title: 'Gerenciar Categorias',
    description: 'Lista, cria ou remove categorias de orçamento mensal.',
    mode: 'write',
    inputSchema: {
      action: z.enum(['list', 'create', 'delete']),
      id: z.string().optional().describe('ID da categoria (obrigatório em delete).'),
      name: z.string().optional(),
      icon: z.string().optional(),
      color: z.string().optional(),
      budget: z.number().min(0).optional()
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => manageCategory(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_backup',
    title: 'Exportar ou Importar Backup JSON',
    description: 'Exporta o estado completo v1.5 do KRONO ou importa um backup validado por validateBackup().',
    mode: args => (args?.action === 'import' ? 'write' : 'read'),
    inputSchema: {
      action: z.enum(['export', 'import']),
      data: z.union([z.string(), z.record(z.unknown())]).optional().describe('JSON de backup para importação.')
    },
    annotations: MUTATE_DESTRUCTIVE,
    handler: (ctx, args) => handleBackup(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_ingest_notification',
    title: 'Ingerir Notificação ou E-mail Financeiro',
    description: 'Processa uma notificação (Google Pay / MacroDroid) ou alerta de e-mail bancário (Gmail), extrai valor/moeda/estabelecimento, evita duplicadas e registra no KRONO.',
    mode: args => (args?.dry_run ? 'read' : 'write'),
    inputSchema: {
      text: z.string().min(1).describe('Texto completo da notificação ou resumo do e-mail bancário.'),
      title: z.string().optional().describe('Título da notificação ou assunto do e-mail.'),
      app: z.string().optional().describe('App de origem (ex: Google Wallet, Itaú, Atlas).'),
      source: z.enum(['macrodroid', 'gmail', 'statement', 'manual']).optional().describe('Canal de origem para anti-duplicação.'),
      external_id: z.string().optional().describe('ID único externo (ex: message_id do Gmail) para evitar reprocessamento.'),
      account_id: z.string().optional().describe('ID da conta/cartão alvo (opcional; detectado automaticamente se omitido).'),
      default_currency: z.string().optional().describe('Moeda padrão caso não esteja explícita no texto.'),
      date: z.string().optional().describe('Data/hora ISO-8601 do evento.'),
      window_hours: z.number().min(1).max(720).optional().describe('Janela em horas para detectar duplicadas (padrão 48h).'),
      dry_run: z.boolean().optional().describe('Se true, apenas simula o parsing e deduplicação sem gravar.')
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => ingestNotification(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'krono_import_statement',
    title: 'Conciliar e Importar Extrato em Lote',
    description: 'Importa extrato CSV, OFX ou lista estruturada (de PDF/print) em uma conta/cartão, destacando tarifas ocultas (manutenção, anuidade, IOF) e ignorando itens já lançados pelo Google Pay/Gmail.',
    mode: args => (args?.dry_run ? 'read' : 'write'),
    inputSchema: {
      account_id: z.string().describe('ID da conta ou cartão de crédito correspondente ao extrato.'),
      format: z.enum(['auto', 'csv', 'ofx', 'items']).optional().describe('Formato do extrato (padrão auto).'),
      content: z.string().optional().describe('Conteúdo bruto CSV ou OFX.'),
      items: z.array(z.object({
        tx_type: z.enum(['EXPENSE', 'INCOME']).optional(),
        amount: z.number().positive(),
        currency: z.string().optional(),
        note: z.string(),
        tx_date: z.string().optional(),
        category_id: z.string().optional(),
        external_id: z.string().optional()
      })).optional().describe('Itens pré-extraídos pela IA (ex: de fatura PDF ou screenshot).'),
      default_currency: z.string().optional(),
      source: z.string().optional(),
      window_hours: z.number().min(1).max(720).optional().describe('Janela em horas para detectar duplicadas (padrão 72h).'),
      dry_run: z.boolean().optional().describe('Se true, retorna prévia (novos, duplicados e tarifas) sem gravar.')
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => importStatementBatch(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'list_institution_groups',
    title: 'Listar Instituições e Saldos Consolidados',
    description: 'Lista grupos de instituições financeiras/corretoras com saldo total consolidado calculado dinamicamente e contas filhas aninhadas.',
    mode: 'read',
    inputSchema: {
      category: z.enum(['FIAT', 'CRYPTO', 'CREDIT_CARD']).optional().describe('Filtrar por seção: FIAT, CRYPTO ou CREDIT_CARD.'),
      currency: z.string().optional().describe('Moeda alvo do saldo consolidado (padrão baseCurrency).')
    },
    annotations: READ_ONLY,
    handler: (ctx, args) => listInstitutionGroups(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'manage_institution_group',
    title: 'Gerenciar Instituições e Vincular Contas',
    description: 'Cria, renomeia, reordena, exclui grupos de instituição (sem apagar contas filhas) ou vincula/desvincula contas.',
    mode: 'write',
    inputSchema: {
      action: z.enum(['create', 'update', 'reorder', 'delete', 'assign_account']),
      id: z.string().optional().describe('ID do grupo (para update/delete).'),
      name: z.string().optional().describe('Nome da instituição (ex: Banco GNB, Binance).'),
      category: z.enum(['FIAT', 'CRYPTO', 'CREDIT_CARD']).optional(),
      sort_order: z.number().int().optional(),
      ordered_ids: z.array(z.string()).optional().describe('Lista ordenada de IDs para reorder.'),
      account_id: z.string().optional().describe('ID da conta para vincular/desvincular.'),
      group_id: z.string().nullable().optional().describe('ID do grupo destino (ou null para desvincular).')
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => manageInstitutionGroup(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'list_payables',
    title: 'Listar Contas a Pagar e Parcelamentos',
    description: 'Lista contas abertas (fiado/crediário) e parcelamentos com status (open, partially_paid, overdue, paid), parcelas e resumo consolidado.',
    mode: 'read',
    inputSchema: {
      status: z.enum(['all', 'open', 'overdue', 'paid', 'cancelled']).optional(),
      type: z.enum(['open_balance', 'installment']).optional(),
      currency: z.string().optional()
    },
    annotations: READ_ONLY,
    handler: (ctx, args) => listPayables(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'create_payable',
    title: 'Cadastrar Conta Aberta ou Parcelamento',
    description: 'Registra uma conta aberta/fiado ou compra parcelada sem descontar imediatamente o saldo das carteiras.',
    mode: 'write',
    inputSchema: {
      title: z.string().min(1),
      type: z.enum(['open_balance', 'installment']),
      currency: z.string().optional(),
      total_amount: z.number().positive(),
      installment_count: z.number().int().min(2).max(48).optional(),
      due_date: z.string().optional().describe('YYYY-MM-DD do primeiro vencimento.'),
      notes: z.string().optional(),
      category_id: z.string().optional()
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => createPayable(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'pay_payable',
    title: 'Pagar Parcela ou Abater Conta Aberta',
    description: 'Executa baixa atômica gerando despesa real na conta/carteira escolhida e atualizando o saldo restante/parcela.',
    mode: 'write',
    inputSchema: {
      payable_id: z.string().min(1),
      account_id: z.string().min(1).describe('ID da conta/carteira de onde sairá o pagamento.'),
      amount: z.number().positive().optional().describe('Valor do abatimento (para conta aberta).'),
      installment_id: z.string().optional().describe('ID da parcela específica (para parcelamentos).'),
      date: z.string().optional().describe('YYYY-MM-DD do pagamento.'),
      category_id: z.string().optional(),
      note: z.string().optional()
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => payPayable(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'manage_notification_settings',
    title: 'Consultar ou Atualizar Lembretes e Notificações',
    description: 'Consulta ou altera as preferências de lembrete de vencimento (dias antes), lembretes diários de lançamento (horários) e fuso horário.',
    mode: args => (args?.action === 'update' ? 'write' : 'read'),
    inputSchema: {
      action: z.enum(['get', 'update']).optional().describe('get (padrão) ou update.'),
      due_reminder_enabled: z.boolean().optional(),
      due_days_before: z.array(z.number().int().min(0).max(60)).optional(),
      daily_log_reminder_enabled: z.boolean().optional(),
      daily_log_times: z.array(z.string()).optional().describe('Horários HH:mm, ex: ["07:00","20:00"].'),
      timezone: z.string().optional().describe('Fuso IANA, ex: America/Asuncion.')
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => (args?.action === 'update' ? updateNotificationSettings(ctx, args) : getNotificationSettings(ctx))
  });

  registerJsonTool(server, runtime, {
    name: 'list_notifications',
    title: 'Listar Lembretes e Alertas',
    description: 'Avalia vencimentos próximos/atrasados e horários do dia (de forma idempotente) e lista notificações recentes.',
    mode: 'read',
    inputSchema: {
      unread_only: z.boolean().optional(),
      limit: z.number().int().min(1).max(100).optional()
    },
    annotations: READ_ONLY,
    handler: (ctx, args) => listNotifications(ctx, { unreadOnly: Boolean(args?.unread_only), limit: args?.limit ?? 50 })
  });

  registerJsonTool(server, runtime, {
    name: 'list_subscriptions',
    title: 'Listar Assinaturas e Recorrências',
    description: 'Lista assinaturas/despesas fixas (semanal, mensal, anual), custo fixo mensal consolidado e próximas cobranças.',
    mode: 'read',
    inputSchema: {
      status: z.enum(['active', 'paused']).optional(),
      currency: z.string().optional()
    },
    annotations: READ_ONLY,
    handler: (ctx, args) => listSubscriptions(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'manage_subscription',
    title: 'Criar, Editar ou Pausar Assinatura',
    description: 'Cria, edita, pausa/reativa ou exclui uma assinatura/despesa recorrente.',
    mode: 'write',
    inputSchema: {
      action: z.enum(['create', 'update', 'toggle_status', 'delete']),
      id: z.string().optional(),
      name: z.string().optional(),
      frequency: z.enum(['weekly', 'monthly', 'yearly']).optional(),
      amount: z.number().positive().optional(),
      currency: z.string().optional(),
      account_id: z.string().nullable().optional(),
      category_id: z.string().nullable().optional(),
      agreements: z.array(z.object({
        person_id: z.string().min(1), currency: z.enum(['BRL','PYG','USD']),
        total_amount: z.number().nonnegative(), destination_id: z.string().optional()
      })).nullable().optional(),
      shared_members: z.array(z.string().min(1)).optional().describe('IDs de list_people para dividir igualmente com você.'),
      next_due_date: z.string().optional(),
      notes: z.string().optional()
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => manageSubscription(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'confirm_subscription_charge',
    title: 'Confirmar Cobrança de Assinatura',
    description: 'Lança a despesa da assinatura. Use next_due_date obtido ao listar assinaturas como expected_due_date para impedir cobranças duplicadas.',
    mode: 'write',
    inputSchema: {
      subscription_id: z.string().min(1),
      iva: z.number().nonnegative().optional(),
      foreign_fee: z.number().nonnegative().optional(),
      expected_due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      account_id: z.string().optional(),
      date: z.string().optional(),
      amount: z.number().positive().optional()
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => confirmSubscriptionCharge(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'list_people',
    title: 'Central de Pessoas',
    description: 'Lista pessoas, IDs e valores recebidos, pendentes e vencidos por moeda.',
    mode: 'read',
    inputSchema: {},
    annotations: READ_ONLY,
    handler: ctx => ({ people: ctx.store.getPeople() })
  });

  registerJsonTool(server, runtime, {
    name: 'list_receivables',
    title: 'Listar Contas a Receber',
    description: 'Lista valores a receber (empréstimos, vendas, reembolsos) com totais consolidados e histórico de recebimentos.',
    mode: 'read',
    inputSchema: {
      status: z.enum(['all', 'open', 'overdue', 'received', 'cancelled']).optional(),
      currency: z.string().optional()
    },
    annotations: READ_ONLY,
    handler: (ctx, args) => listReceivables(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'create_receivable',
    title: 'Cadastrar Conta a Receber',
    description: 'Registra um valor a receber em PYG ou USD sem inflar o saldo líquido atual das contas.',
    mode: 'write',
    inputSchema: {
      title: z.string().min(1),
      debtor: z.string().optional(),
      person_id: z.string().min(1).optional(),
      currency: z.string().optional(),
      total_amount: z.number().positive(),
      due_date: z.string().optional().describe('YYYY-MM-DD previsto para recebimento.'),
      notes: z.string().optional(),
      category_id: z.string().optional()
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => createReceivable(ctx, args)
  });

  registerJsonTool(server, runtime, {
    name: 'receive_receivable',
    title: 'Registrar Recebimento Parcial ou Total',
    description: 'Credita o valor recebido na conta/carteira escolhida gerando receita real no extrato e atualizando o saldo restante.',
    mode: 'write',
    inputSchema: {
      receivable_id: z.string().min(1),
      account_id: z.string().min(1).describe('ID da conta/carteira onde o valor entrou.'),
      amount: z.number().positive().optional(),
      date: z.string().optional(),
      category_id: z.string().optional(),
      note: z.string().optional()
    },
    annotations: MUTATE_ADD,
    handler: (ctx, args) => receiveReceivable(ctx, args)
  });

  if(runtime.invoke){
    registerJsonTool(server,runtime,{name:'krono_add_batch',title:'Registrar lote de lançamentos',
      description:'De 1 a 20 lançamentos em um espaço. Falha integralmente se algum item for inválido. Use preview antes de gravar.',
      mode:'write',inputSchema:{entries:z.array(z.object(entryFields)).min(1).max(20)},annotations:MUTATE_ADD,
      handler:(ctx,args)=>args.entries.map(item=>addTransaction(ctx,item))});
    registerJsonTool(server,runtime,{name:'krono_suggest_category',title:'Sugerir categoria pelo histórico',
      description:'Sugere a categoria mais frequente para notas contendo o texto, sem registrar despesas.',
      inputSchema:{text:z.string().trim().min(2)},annotations:READ_ONLY,handler:({store},{text})=>{
        const counts=new Map();
        for(const t of store.transactions)if(t.category_id&&String(t.note||'').toLowerCase().includes(text.toLowerCase()))
          counts.set(t.category_id,(counts.get(t.category_id)||0)+1);
        return store.categories.filter(c=>counts.has(c.id)).map(c=>({id:c.id,name:c.name,count:counts.get(c.id)}))
          .sort((a,b)=>b.count-a.count).slice(0,3);
      }});
    return server;
  }
  // 3. Resources
  const resources = [
    {
      name: 'krono-summary',
      uri: 'krono://summary',
      title: 'Resumo Safe-to-Spend',
      description: 'Snapshot atual do Safe-to-Spend, patrimônio e resumo do mês.',
      read: (ctx) => getFinancialSummary(ctx)
    },
    {
      name: 'krono-accounts',
      uri: 'krono://accounts',
      title: 'Catálogo de Contas',
      description: 'Lista de contas ativas, moedas e IDs para lançamentos.',
      read: (ctx) => listAccounts(ctx, { includeArchived: true })
    },
    {
      name: 'krono-categories',
      uri: 'krono://categories',
      title: 'Categorias e Orçamentos',
      description: 'Categorias cadastradas e seus tetos mensais.',
      read: (ctx) => ctx.store.categories
    },
    {
      name: 'krono-fixed-expenses',
      uri: 'krono://fixed-expenses',
      title: 'Despesas Fixas',
      description: 'Vencimentos pendentes e pagos do mês atual.',
      read: (ctx) => listFixedExpenses(ctx, { futureDays: 14 })
    }
  ];

  for (const res of resources) {
    server.registerResource(
      res.name,
      res.uri,
      { title: res.title, description: res.description, mimeType: 'application/json' },
      async (uri) => {
        const payload = await runtime.read(res.read);
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: 'application/json',
              text: JSON.stringify(payload, null, 2)
            }
          ]
        };
      }
    );
  }

  // 4. Prompts
  server.registerPrompt(
    'krono-monthly-review',
    {
      title: 'Revisão Financeira Mensal',
      description: 'Analisa Safe-to-Spend, faturas, despesas fixas pendentes e orçamento do mês no KRONO.',
      argsSchema: {
        period: z.string().optional().describe('Mês YYYY-MM para revisar (opcional).'),
        currency: z.string().optional().describe('Moeda de análise (opcional, ex: PYG, BRL, USD).')
      }
    },
    ({ period, currency }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              'Faça uma revisão financeira completa no KRONO.',
              period ? `Período foco: ${period}.` : 'Período foco: mês atual.',
              currency ? `Moeda de referência: ${currency}.` : 'Use a moeda base configurada.',
              '1. Consulte `krono_get_summary`, `krono_list_accounts` e `krono_list_fixed_expenses`.',
              '2. Destaque o Safe-to-Spend, limite diário, eventual insuficiência para reservas, faturas abertas e categorias próximas ou acima do orçamento.',
              '3. Liste recomendações objetivas para os próximos dias.'
            ].join('\n')
          }
        }
      ]
    })
  );

  server.registerPrompt(
    'krono-quick-entry',
    {
      title: 'Lançamento Rápido por Texto',
      description: 'Interpreta um comando financeiro em linguagem natural e registra no KRONO após conferir conta e moeda.',
      argsSchema: {
        text: z.string().describe('Descrição natural do lançamento (ex: "Mercado 150 mil guaranis no Atlas").')
      }
    },
    ({ text }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Processe o seguinte lançamento financeiro no KRONO: "${text}"`,
              '1. Use `krono_parse_text` e `krono_list_accounts` para identificar conta, moeda, valor, tipo e categoria.',
              '2. Se faltar conta de origem ou houver ambiguidade crítica, pergunte antes de gravar.',
              '3. Caso esteja claro, registre com `krono_add_transaction` e informe o novo saldo livre com `krono_get_summary`.'
            ].join('\n')
          }
        }
      ]
    })
  );

  server.registerPrompt(
    'krono-sync-gmail',
    {
      title: 'Sincronizar Alertas Bancários do Gmail',
      description: 'Busca e-mails recentes de compras/transferências/faturas no Gmail e lança no KRONO sem duplicar o que já veio do Google Pay.',
      argsSchema: {
        days: z.string().optional().describe('Quantos dias atrás buscar (padrão 7).')
      }
    },
    ({ days = '7' }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Sincronize alertas financeiros recebidos no Gmail nos últimos ${days} dias com o KRONO:`,
              '1. Liste contas no KRONO (`krono_list_accounts`) para conhecer bancos e cartões ativos.',
              '2. Busque no Gmail e-mails transacionais recentes (compras aprovadas, Pix, transferências, cobranças, Uber/iFood/assinaturas).',
              '3. Para cada e-mail transacional, chame `krono_ingest_notification` passando `source: "gmail"`, `external_id: <message_id>`, `title: <assunto>`, `text: <resumo com valor, moeda e estabelecimento>`, `date: <data ISO>`.',
              '4. A própria tool vai ignorar o que já foi lançado pelo Google Pay/MacroDroid ou em execuções anteriores. No final, resuma quantos foram lançados, quantos duplicados ignorados e o Safe-to-Spend atualizado.'
            ].join('\n')
          }
        }
      ]
    })
  );

  return server;
}
