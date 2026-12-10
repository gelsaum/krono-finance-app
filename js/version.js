export const APP_VERSION = '1.8.7';

export const APP_RELEASE_NOTES = [
 {
  version: '1.8.7',
  date: '2026-12-10',
  title: 'Merge automático em conflitos de sincronização (2+ aparelhos)',
  items: [
   'Quando dois celulares conectados à mesma chave lançam ao mesmo tempo (ou voltam do modo offline), o KRONO mescla automaticamente os novos lançamentos e contas no conflito 409 sem perder dados de nenhum aparelho.'
  ]
 },
 {
  version: '1.8.6',
  date: '2026-12-09',
  title: 'Seletor de idioma: Português, Español e English',
  items: [
   'Novo seletor rápido de idioma em Configurações (🇧🇷 PT / 🇪🇸 ES / 🇺🇸 EN) com troca instantânea na tela sem recarregar o app.',
   'Tradução completa da navegação, Fast Pad, Carteiras, Safe-Spend, Extrato, Configurações e formatação de datas.'
  ]
 },
 {
  version: '1.8.5',
  date: '2026-12-09',
  title: 'Edição completa e exclusão segura de contas e cartões',
  items: [
   'Novo botão ✏️ Editar direto em cada card da aba Carteiras (bancos, cripto e cartões).',
   'Agora é possível corrigir o tipo de custódia (ex.: Conta para Cartão de Crédito) e a moeda sempre que a conta ainda não tiver movimentos (travados automaticamente após o primeiro lançamento para proteger o histórico).',
   'Exclusão permanente de conta ou cartão com proteção de backup automático, estorno em transferências e desvinculação segura de perfis bancários.'
  ]
 },
 {
  version: '1.8.4',
  date: '2026-12-06',
  title: 'Blindagem multiusuário (VPS), segurança e estabilidade na importação',
  items: [
   'Isolamento estrito em memória e mutex entre cofres no modo multiusuário, além de rate limit, headers de segurança e proteção contra URLs malformadas.',
   'Correções na importação de extratos (botão Importar no Extrato, detecção de moedas em nomes como "Real", leitura segura de parcelas Bancard e rollback em falha).',
   'Sincronização offline/reconexão mais resiliente sem sobrescrever lançamentos feitos sem internet.'
  ]
 },
 {
  version: '1.8.3',
  date: '2026-12-06',
  title: 'MCP remoto por URL para usar o Claude no celular',
  items: [
   'Suporte a URL secreta isolada (/mcp/<sua-chave-pessoal>) para conectar o KRONO direto nos Custom Connectors do Claude.ai e usar no app do Claude no celular Android/iOS.',
   'Botão "🤖 Copiar link MCP (Claude celular)" em Configurações → Sincronização & Isolamento para copiar o endereço pronto em 1 toque.'
  ]
 },
 {
  version: '1.8.2',
  date: '2026-12-06',
  title: 'Correção do extrato PDF multi-coluna (Banco GNB Conta Corrente)',
  items: [
   'Corrige a leitura dos extratos em PDF do Banco GNB (Cuenta Corriente Payroll) com 2 datas (Fecha Valor / Oper) e colunas separadas de Débitos, Créditos e Saldo Diario.',
   'Ignora datas do cabeçalho (Desde/Hasta), códigos de referência bancária e totais do rodapé, extraindo todas as descrições, receitas e despesas com os valores exatos.'
  ]
 },
 {
  version: '1.8.1',
  date: '2026-12-06',
  title: 'Leitura exata das faturas Bancard (Banco Atlas e Banco GNB)',
  items: [
   'Suporte nativo ao layout Bancard Paraguai (Atlas Visa Clasica Sol e GNB Mastercard Clasica), mesmo quando o logotipo do banco vem só como imagem no PDF.',
   'Unifica compras internacionais em 2 linhas (LOC.: MOUNTAIN VIEW / LIQ.MARCA GS), lê parcelas (02/02, 08/12) na data do fechamento, ignora "SU PAGO, GRACIAS.", trata estornos ("REINT SUPERMERCADO") como receita e marca Mantenim.Mensual, Seg.de canc.Deuda, INTERES CUOTA, IVA LEY 6380 e Compras Exterior como tarifas.'
  ]
 },
 {
  version: '1.8.0',
  date: '2026-12-06',
  title: 'Importação de extrato em PDF e Perfis por Banco (Atlas, GNB e custom)',
  items: [
   'Leitura nativa de extratos em PDF (incluindo PDFs protegidos por senha) direto no app, além de CSV e OFX.',
   'Perfis pré-configurados para Banco Atlas (Conta e Cartão), Banco GNB (Conta e Cartão), Itaú PY, Ueno, Nubank e Itaú BR com detecção automática ao carregar o arquivo.',
   'Novo gerenciador "Perfis de Banco (PDF/Extrato)" para criar ou personalizar regras de qualquer banco (palavras-chave, conta padrão, despesa/receita e linhas ignoradas) + botão rápido para inverter Despesa/Receita antes de importar.'
  ]
 },
 {
  version: '1.7.0',
  date: '2026-12-06',
  title: 'Instalação direta no celular e isolamento multiusuário para VPS',
  items: [
   'Aviso central no celular para instalar o KRONO em 1 toque (ou com passo a passo automático no iPhone/Android), sem precisar procurar no menu do navegador.',
   'Isolamento multiusuário (VPS): cada pessoa que acessa o mesmo link mantém seus dados 100% separados no dispositivo e, se quiser sincronizar na nuvem/outro aparelho, gera ou conecta sua própria Chave Pessoal.'
  ]
 },
 {
  version: '1.6.1',
  date: '2026-12-06',
  title: 'Correção da barra inferior após atualização no celular',
  items: [
   'Corrigido o bug no PWA Android onde a barra inferior (Fast Pad, Carteiras, Safe-Spend e Extrato) ficava cortada ou deslocada abaixo da tela logo após atualizar o app.',
   'Shell principal agora trava a altura visível real (--app-height) e reseta rolagem/modais antes e depois do recarregamento, sem exigir fechar e abrir o app.'
  ]
 },
 {
  version: '1.6.0',
  date: '2026-12-06',
  title: 'Automação, Fast Pad inteligente e novidades por versão',
  items: [
   'Fast Pad: categorias e #tags organizadas automaticamente das mais usadas para as menos usadas.',
   'Fast Pad (PYG): digitar valores curtos (ex.: 50 -> 50.000) com opção rápida de multiplicar por mil sem quebrar valores exatos como 50020.',
   'Automações: captura via MacroDroid (notificações do Google Pay/bancos), Apps Script/Gmail e importação/conciliação de extrato CSV/OFX.',
   'Extrato mobile-first: filtro direto por mês ou período customizado sem precisar rolar todo o histórico.',
   'Despesas Fixas & Resumo: pagamento em 1 toque, exclusão definitiva e Resumo do Mês reorganizado com rodapé e topo limpos.',
   'Sync & Backup: sincronização híbrida com o PC e lembrete/salvamento de backup diário automático.',
   'Configurações: painel "Ver novidades da versão" e aviso automático após atualizar o app.'
  ]
 },
 {
  version: '1.5.0',
  date: '2026-11-30',
  title: 'Base multi-moeda, cofrinhos e PWA offline',
  items: [
   'Fast Pad em tela única com suporte multi-moeda (PYG, BRL, USD e cripto).',
   'Controle de contas, cartões, compras parceladas e Safe-to-Spend.',
   'Instalável como PWA offline com atualização manual em Configurações.'
  ]
 }
];

