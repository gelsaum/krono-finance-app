export const APP_VERSION = '2.8.6';

const RELEASE_NOTES_BY_LANG = {
 'pt-BR': [
  { version: APP_VERSION, date:'2026-12-22', title:'Início e sincronização', items:['Organize os blocos do Início, veja vencimentos, recebimentos por moeda e autoria. Confira pendências e acesse cópias de recuperação.'] },
  { version: '2.8.5', date:'2026-12-22', title:'Atualização automática', items:['O KRONO busca atualizações ao abrir e retomar o app. Edições e sincronizações pendentes adiam a recarga.'] },
  { version: '2.8.4', date:'2026-12-22', title:'Primeiros passos', items:['Configure sua conta, escolha categorias e confira o primeiro lançamento. Abra o menu para encontrar cadastros e bens.'] },
  { version: '2.8.3', date:'2026-12-22', title:'Integrações e IA', items:['Crie acessos MCP por espaço. Use apelidos, revise pedidos e registre vários lançamentos de uma vez.'] },
  {
   version: '2.8.1', date: '2026-12-22', title:'Autoria no Extrato', items:['Veja o autor e a origem do lançamento. Em Configurações, escolha um nome para este aparelho.']
  },
  {
   version: '2.8.0', date: '2026-12-22', title:'Início personalizado', items:['Escolha sua tela inicial e atalhos. Recupere lançamentos na lixeira por 30 dias e gerencie as sessões do Google.']
  },
  {
   version: '2.6.0',
   date: '2026-12-22',
   title: 'Saldo Livre e sincronização',
   items: ['Planeje até a próxima renda, simule o limite diário e confira só os saldos diferentes. Idioma, privacidade e pesquisas ficam no aparelho.']
  },
  {
   version: '2.5.2',
   date: '2026-12-21',
   title: 'Sincronização',
   items: ['Toque no indicador Sync para conferir o envio ou tentar de novo.']
  },
  {
   version: '2.5.0',
   date: '2026-12-21',
   title: 'Planejamento financeiro',
   items: ['Crie caixinhas no Saldo Livre, projete até 90 dias e revise categorias e bens antes de importar um extrato.']
  },
  {
   version: '2.4.0',
   date: '2026-12-21',
   title: 'Movimentar',
   items: ['Transfira entre contas, registre câmbio com referência da Yrendague de Nueva Esperanza e movimente cripto.']
  },
  {
   version: '2.3.0',
   date: '2026-12-21',
   items: ['Vincule lançamentos a bens e pessoas. Veja custos em Carteiras e alterações no Extrato.'],
   title: 'Bens e atividade do espaço'
  },
  {
   version: '2.2.0',
   date: '2026-12-21',
   title: 'Meus espaços',
   items: ['Toque no logo para trocar de espaço. Convide alguém para administrar todas as contas ou crie um espaço separado.']
  },
  {
   version: '2.1.1',
   date: '2026-12-20',
   title: 'Formulários no celular',
   items: ['Campos de data e moeda se adaptam à largura da tela. Os botões de sincronização ficam dentro do cartão mesmo com e-mails longos.']
  },
  {
   version: '2.1.0',
   date: '2026-12-20',
   title: 'Espaço Familiar e Central de Pessoas',
   items: ['Em Configurações > Segurança & Nuvem > Espaço Familiar, convide pelo e-mail Google e escolha quais contas compartilhar. Aceite convites no mesmo menu.', 'Em Agenda > Contas > A receber, vincule cobranças antigas e novas a pessoas e veja o histórico por moeda. Em Assinaturas, defina acordos por pessoa e informe as taxas do mês. Carteiras mostra os totais de cada banco por moeda.']
  },
  {
   version: '2.0.0',
   date: '2026-12-15',
   title: 'Agenda financeira e simulador Posso comprar?',
   items: [
    'Consulte vencimentos, contas, parcelas, despesas fixas e assinaturas na Agenda. Revise possíveis recorrências antes de cadastrá-las.',
    'No Saldo Livre, escolha entre reservar as faturas do mês e a dívida total dos cartões. A conta inclui fiados e assinaturas pendentes.',
    'Simule compras em até 36 parcelas sem criar lançamentos. O cálculo considera os compromissos conhecidos e exclui juros e receitas futuras.',
    'Veja movimentos realizados e previstos separadamente no Extrato. Corrigimos categorias de receitas, datas de vencimento, traduções e valores visíveis no modo privacidade.',
    'Limpe a central e ative avisos com o app fechado. Essa opção requer o servidor KRONO atualizado, sincronização, HTTPS e permissão no dispositivo.'
   ]
  },
  {
   version: '1.9.1',
   date: '2026-12-11',
   title: 'Cadastros mais visíveis e conta padrão para despesas fixas',
   items: [
    'Encontre os botões de cadastro no topo das seções de carteiras, categorias, despesas fixas e assinaturas.',
    'Abra direto o formulário de fiado ou de parcelamento e use filtros separados nas listas de contas a pagar e a receber.',
    'Salve a conta padrão de cada despesa fixa para usar ao marcar a cobrança como paga.',
    'Use um único controle no Safe-Spend para incluir o USDT de todas as carteiras no Saldo Livre.',
    'Escolha no Fast Pad entre as moedas disponíveis na conta selecionada.'
   ]
  },
  {
   version: '1.9.0',
   date: '2026-12-11',
   title: 'Contas a pagar, contas a receber e assinaturas',
   items: [
    'Organize carteiras e cartões por instituição.',
    'Acompanhe contas a pagar, parcelas, valores a receber e assinaturas com lançamentos vinculados ao extrato.',
    'Configure lembretes de vencimento e de registro diário.',
    'Abra o app offline após o primeiro acesso e proteja o cofre local e suas cópias de recuperação com PIN em navegadores compatíveis.'
   ]
  },
  {
   version: '1.8.11',
   date: '2026-12-11',
   title: 'Alinhamento perfeito de botões, busca em Configurações e micro-CTAs em Carteiras',
   items: [
    'Botões "Conferir saldo" e "Editar" alinhados na mesma altura (40px) com ícone SVG nítido sem deslocamento de linha de base.',
    'Filtro rápido no topo de Configurações para localizar opções (PIN, backup, idioma, etc.) instantaneamente.',
    'Micro-CTAs diretos nos grupos vazios de Carteiras (Fiat, Cripto e Cartões) abrindo o cadastro já pré-selecionado no tipo escolhido.',
    'Resumo de período do Extrato ajustado para telas estreitas (≤ 380px) sem compressão.'
   ]
  },
  {
   version: '1.8.10',
   date: '2026-12-11',
   title: 'Configurações em blocos, onboarding guiado, Safe-Spend 2×2 e Extrato mais claro',
   items: [
    'Menu de Configurações reorganizado em 4 blocos (Geral & App, Segurança & Nuvem, Cadastros, Importação/Auditoria/Backup) + Zona de Perigo separada e barra de rolagem escura.',
    'Onboarding guiado no Fast Pad e em Carteiras quando ainda não há contas cadastradas, além de dica contextual para Cartão de Crédito.',
    'Grade 2×2 equilibrada no Safe-to-Spend e cards de Cartão de Crédito mais limpos sem repetição de "Livre".',
    'Extrato exibe a categoria de cada lançamento, mantém o resumo de entradas/saídas visível em "Todos" e remove menções a #tag.'
   ]
  },
  {
   version: '1.8.9',
   date: '2026-12-10',
   title: 'Início limpo, novidades traduzidas e Switch de Liquidez no Saldo Livre',
   items: [
    'Novidades do app agora seguem o idioma escolhido em Configurações (Português, Español ou English).',
    'Novos usuários começam com o app 100% zerado (0 contas, 0 categorias e sem valores de demonstração).',
    'Removida a barra de #tags da interface mantendo compatibilidade com backups antigos.',
    'Switch de Liquidez movido para a aba Saldo Livre (Safe-Spend), onde altera o cálculo na hora.'
   ]
  },
  {
   version: '1.8.8',
   date: '2026-12-10',
   title: 'Moeda nativa nas carteiras e histórico individual por conta/cartão',
   items: [
    'O seletor PYG / USD / BRL / BTC em Carteiras agora converte apenas o Patrimônio Líquido Total e as carteiras Cripto; contas bancárias e cartões exibem sempre seus valores na própria moeda.',
    'Toque em qualquer conta ou cartão em Carteiras para abrir seu histórico exclusivo com filtro por mês e totais de entradas e saídas.'
   ]
  },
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
    'Unifica compras internacionais em 2 linhas (LOC.: MOUNTAIN VIEW / LIQ.MARCA GS), lê parcelas (02/02, 08/12) na data do fechamento e classifica tarifas e estornos automaticamente.'
   ]
  },
  {
   version: '1.8.0',
   date: '2026-12-06',
   title: 'Importação de extrato em PDF e Perfis por Banco (Atlas, GNB e custom)',
   items: [
    'Leitura nativa de extratos em PDF (incluindo PDFs protegidos por senha) direto no app, além de CSV e OFX.',
    'Perfis pré-configurados para Banco Atlas, Banco GNB, Itaú PY, Ueno, Nubank e Itaú BR com detecção automática ao carregar o arquivo.',
    'Gerenciador "Perfis de Banco (PDF/Extrato)" para criar ou personalizar regras de qualquer banco.'
   ]
  },
  {
   version: '1.7.0',
   date: '2026-12-06',
   title: 'Instalação direta no celular e isolamento multiusuário para VPS',
   items: [
    'Aviso central no celular para instalar o KRONO em 1 toque (ou com passo a passo automático no iPhone/Android).',
    'Isolamento multiusuário (VPS): dados locais separados por dispositivo e sincronização opcional por Chave Pessoal.'
   ]
  },
  {
   version: '1.6.1',
   date: '2026-12-06',
   title: 'Correção da barra inferior após atualização no celular',
   items: [
    'Corrigido o bug no PWA Android onde a barra inferior ficava cortada ou deslocada abaixo da tela logo após atualizar o app.'
   ]
  },
  {
   version: '1.6.0',
   date: '2026-12-06',
   title: 'Automação, Fast Pad inteligente e novidades por versão',
   items: [
    'Fast Pad: categorias organizadas automaticamente das mais usadas para as menos usadas e atalho ×1.000 em PYG.',
    'Automações via MacroDroid, Gmail e importação de extrato CSV/OFX, além do filtro mensal no Extrato e pagamento em 1 toque nas Fixas.'
   ]
  },
  {
   version: '1.5.0',
   date: '2026-11-30',
   title: 'Base multi-moeda, carteiras e PWA offline',
   items: [
    'Fast Pad em tela única com suporte multi-moeda (PYG, BRL, USD e cripto).',
    'Controle de contas, cartões, compras parceladas e Safe-to-Spend.',
    'Instalável como PWA offline com atualização manual em Configurações.'
   ]
  }
 ],
 es: [
  { version: APP_VERSION, date:'2026-12-22', title:'Inicio y sincronización', items:['Organiza el inicio y revisa vencimientos, cobros por moneda, sincronización y copias de seguridad.'] },
  { version: '2.8.5', date:'2026-12-22', title:'Actualización automática', items:['KRONO busca actualizaciones al abrir y al volver a la aplicación. Espera a que termines de editar y sincronizar.'] },
  { version: '2.8.4', date:'2026-12-22', title:'Primeros pasos', items:['Configura tu cuenta y revisa tu primer movimiento. Accede a bienes y favoritos desde el menú.'] },
  { version: '2.8.3', date:'2026-12-22', title:'Integraciones e IA', items:['Crea enlaces por espacio, usa alias y aprueba operaciones en lote.'] },
  {
   version: '2.8.1', date: '2026-12-22', title:'Autor en el historial', items:['Consulta el autor y el origen de cada registro.']
  },
  {
   version: '2.8.0', date: '2026-12-22', title:'Inicio personalizado', items:['Elige tu pantalla inicial y accesos directos. Recupera movimientos por 30 días y administra sesiones de Google.']
  },
  {
   version: '2.6.0',
   date: '2026-12-22',
   title: 'Saldo disponible y sincronización',
   items: ['Planifica hasta el próximo ingreso y revisa solo los saldos distintos.']
  },
  {
   version: '2.5.2',
   date: '2026-12-21',
   title: 'Planificación financiera',
   items: ['Metas, proyección a 90 días y revisión de extractos.']
  },
  {
   version: '2.4.0',
   date: '2026-12-21',
   title: 'Mover dinero',
   items: ['Transferencias, cambio con referencia de Yrendague de Nueva Esperanza y criptomonedas.']
  },
  {
   version: '2.3.0',
   date: '2026-12-21',
   items: ['Consulta gastos por bien y persona, y el historial de cambios.'],
   title: 'Bienes y actividad'
  },
  {
   version: '2.2.0',
   date: '2026-12-21',
   title: 'Mis espacios',
   items: ['Toca el logo para cambiar de espacio, invitar a un administrador o crear un espacio separado.']
  },
  {
   version: '2.1.1',
   date: '2026-12-20',
   title: 'Formularios en el móvil',
   items: ['Los campos de fecha y moneda se adaptan a la pantalla. Los botones de sincronización caben incluso con correos largos.']
  },
  {
   version: '2.1.0',
   date: '2026-12-20',
   title: 'Espacio familiar y personas',
   items: ['En Configuración > Espacio familiar, invita por correo de Google y selecciona las cuentas para compartir.', 'En Agenda > Cuentas > Por cobrar, vincula cobros a personas y consulta su historial por moneda. Divide suscripciones en partes iguales para generar cobros al confirmar.']
  },
  {
   version: '2.0.0',
   date: '2026-12-15',
   title: 'Agenda financiera y simulador de compras',
   items: [
    'Consulta vencimientos, cuentas, cuotas, gastos fijos y suscripciones en la Agenda. Revisa posibles pagos recurrentes antes de guardarlos.',
    'En Saldo libre, reserva las facturas del mes o toda la deuda de las tarjetas. El cálculo incluye fiados y suscripciones pendientes.',
    'Simula compras en hasta 36 cuotas sin registrar movimientos. El cálculo considera los compromisos conocidos y excluye intereses e ingresos futuros.',
    'Consulta movimientos realizados y previstos por separado. Corregimos las categorías de ingresos, las fechas de vencimiento, las traducciones y los importes visibles en modo privado.',
    'Vacía el centro de avisos y activa notificaciones con la aplicación cerrada. Esta opción requiere el servidor KRONO actualizado, sincronización, HTTPS y permiso en el dispositivo.'
   ]
  },
  {
   version: '1.9.1',
   date: '2026-12-11',
   title: 'Altas más visibles y cuenta predeterminada para gastos fijos',
   items: [
    'Encuentra las acciones de alta en la parte superior de las secciones de billeteras, categorías, gastos fijos y suscripciones.',
    'Abre directamente el formulario de fiado o de compra en cuotas y usa filtros separados en las listas de cuentas por pagar y por cobrar.',
    'Guarda la cuenta de pago predeterminada de cada gasto fijo para usarla al marcar el pago.',
    'Usa un solo control en Safe-Spend para incluir el USDT de todas las billeteras en el saldo libre.',
    'Elige en Fast Pad entre las monedas disponibles en la cuenta seleccionada.'
   ]
  },
  {
   version: '1.9.0',
   date: '2026-12-11',
   title: 'Cuentas por pagar, cuentas por cobrar y suscripciones',
   items: [
    'Organiza tus cuentas y tarjetas por institución.',
    'Controla tus cuentas por pagar, cuotas, cobros y suscripciones con movimientos vinculados al historial.',
    'Configura recordatorios de vencimiento y de registro diario.',
    'Abre la aplicación sin conexión después del primer acceso y protege la bóveda local y sus copias de recuperación con un PIN en navegadores compatibles.'
   ]
  },
  {
   version: '1.8.11',
   date: '2026-12-11',
   title: 'Alineación de botones, filtro en Configuración y micro-CTAs en Billeteras',
   items: [
    'Botones "Conciliar saldo" y "Editar" alineados a la misma altura (40px) con ícono SVG limpio sin desfase vertical.',
    'Filtro rápido en la parte superior de Configuración para encontrar opciones al instante.',
    'Accesos directos en grupos vacíos de Billeteras (Fiat, Cripto y Tarjetas) que abren el formulario preseleccionado.',
    'Resumen de período del Extracto optimizado para pantallas estrechas (≤ 380px).'
   ]
  },
  {
   version: '1.8.10',
   date: '2026-12-11',
   title: 'Configuración en bloques, guía inicial, Saldo Libre 2×2 y Extracto más claro',
   items: [
    'Menú de Configuración reorganizado en 4 bloques (General & App, Seguridad & Nube, Registros, Importación/Auditoría/Respaldo) + Zona de Peligro separada y barra de desplazamiento oscura.',
    'Guía de primeros pasos en Fast Pad y Billeteras cuando aún no hay cuentas creadas, además de ayuda contextual en Tarjeta de Crédito.',
    'Cuadrícula 2×2 equilibrada en Saldo Libre y tarjetas de crédito más limpias sin repetir "Libre".',
    'El Extracto muestra la categoría de cada movimiento, mantiene visible el resumen de ingresos/gastos en "Todos" y elimina referencias a #etiquetas.'
   ]
  },
  {
   version: '1.8.9',
   date: '2026-12-10',
   title: 'Inicio limpio, novedades traducidas y Switch de Liquidez en Saldo Libre',
   items: [
    'Las novedades de la app ahora cambian automáticamente al idioma elegido en Configuración (Português, Español o English).',
    'Los nuevos usuarios comienzan con la app 100% limpia (0 cuentas, 0 categorías y sin datos de demostración).',
    'Se quitó la barra de #etiquetas de la interfaz manteniendo compatibilidad con respaldos anteriores.',
    'Switch de Liquidez movido a la pestaña Saldo Libre, donde afecta el cálculo al instante.'
   ]
  },
  {
   version: '1.8.8',
   date: '2026-12-10',
   title: 'Moneda nativa en billeteras e historial individual por cuenta/tarjeta',
   items: [
    'El selector PYG / USD / BRL / BTC en Billeteras ahora convierte solo el Patrimonio Neto Total y las billeteras Cripto; bancos y tarjetas muestran siempre su propia moneda.',
    'Toca cualquier cuenta o tarjeta en Billeteras para abrir su historial exclusivo con filtro por mes y totales de ingresos y gastos.'
   ]
  },
  {
   version: '1.8.7',
   date: '2026-12-10',
   title: 'Fusión automática en conflictos de sincronización (2+ celulares)',
   items: [
    'Cuando dos celulares conectados a la misma clave registran al mismo tiempo (o vuelven del modo sin conexión), KRONO fusiona automáticamente los nuevos movimientos y cuentas sin perder datos.'
   ]
  },
  {
   version: '1.8.6',
   date: '2026-12-09',
   title: 'Selector de idioma: Português, Español y English',
   items: [
    'Nuevo selector rápido de idioma en Configuración (🇧🇷 PT / 🇪🇸 ES / 🇺🇸 EN) con cambio instantáneo sin recargar la app.',
    'Traducción completa de navegación, Fast Pad, Billeteras, Saldo Libre, Extracto, Configuración y formato de fechas.'
   ]
  },
  {
   version: '1.8.5',
   date: '2026-12-09',
   title: 'Edición completa y eliminación segura de cuentas y tarjetas',
   items: [
    'Nuevo botón ✏️ Editar directo en cada tarjeta de la pestaña Billeteras (bancos, cripto y tarjetas).',
    'Ahora puedes corregir el tipo de custodia (ej. Cuenta a Tarjeta de Crédito) y la moneda cuando la cuenta aún no tiene movimientos.',
    'Eliminación permanente con respaldo automático, reversión de transferencias y limpieza de perfiles vinculados.'
   ]
  },
  {
   version: '1.8.4',
   date: '2026-12-06',
   title: 'Blindaje multiusuario (VPS), seguridad y estabilidad en importación',
   items: [
    'Aislamiento estricto en memoria entre bóvedas en modo multiusuario, límite de tasa, cabeceras de seguridad y protección contra URLs malformadas.',
    'Mejoras en importación de extractos Bancard, detección de monedas y sincronización offline resiliente.'
   ]
  },
  {
   version: '1.8.3',
   date: '2026-12-06',
   title: 'MCP remoto por URL para usar Claude en el celular',
   items: [
    'Soporte para URL privada (/mcp/<tu-clave-personal>) para conectar KRONO en los Custom Connectors de Claude.ai desde Android/iOS.',
    'Botón "🤖 Copiar enlace MCP (Claude celular)" en Configuración → Sincronización & Aislamiento.'
   ]
  },
  {
   version: '1.8.2',
   date: '2026-12-06',
   title: 'Corrección del extracto PDF multi-columna (Banco GNB Cuenta Corriente)',
   items: [
    'Corrige la lectura de extractos PDF de Banco GNB (Cuenta Corriente Payroll) con dos fechas y columnas separadas de Débitos, Créditos y Saldo Diario.'
   ]
  },
  {
   version: '1.8.1',
   date: '2026-12-06',
   title: 'Lectura exacta de facturas Bancard (Banco Atlas y Banco GNB)',
   items: [
    'Soporte nativo al formato Bancard Paraguay (Atlas Visa Clasica Sol y GNB Mastercard Clasica), incluyendo compras en el exterior, cuotas y comisiones.'
   ]
  },
  {
   version: '1.8.0',
   date: '2026-12-06',
   title: 'Importación de extractos PDF y Perfiles por Banco',
   items: [
    'Lectura nativa de extractos PDF (incluso con contraseña), CSV y OFX directo en la app.',
    'Perfiles listos para Banco Atlas, Banco GNB, Itaú PY, Ueno, Nubank e Itaú BR con detección automática y reglas personalizables.'
   ]
  },
  {
   version: '1.7.0',
   date: '2026-12-06',
   title: 'Instalación directa en celular y aislamiento multiusuario para VPS',
   items: [
    'Aviso central en celular para instalar KRONO en 1 toque o con guía automática en iPhone/Android.',
    'Aislamiento multiusuario (VPS): datos locales por dispositivo y sincronización opcional con Clave Personal.'
   ]
  },
  {
   version: '1.6.1',
   date: '2026-12-06',
   title: 'Corrección de la barra inferior tras actualizar en celular',
   items: [
    'Corregido el problema en PWA Android donde la barra inferior quedaba desplazada tras actualizar la app.'
   ]
  },
  {
   version: '1.6.0',
   date: '2026-12-06',
   title: 'Automatización, Fast Pad inteligente y novedades por versión',
   items: [
    'Fast Pad: categorías ordenadas por uso y atajo ×1.000 en PYG.',
    'Automatizaciones con MacroDroid, Gmail e importación CSV/OFX, filtro mensual en Extracto y pago en 1 toque en Gastos Fijos.'
   ]
  },
  {
   version: '1.5.0',
   date: '2026-11-30',
   title: 'Base multi-moneda, billeteras y PWA sin conexión',
   items: [
    'Fast Pad en pantalla única con soporte multi-moneda (PYG, BRL, USD y cripto).',
    'Control de cuentas, tarjetas, compras en cuotas y Saldo Libre.'
   ]
  }
 ],
 en: [
  { version: APP_VERSION, date:'2026-12-22', title:'Home and sync', items:['Arrange Home sections and check bills, receivables by currency, sync status and backups.'] },
  { version: '2.8.5', date:'2026-12-22', title:'Automatic updates', items:['KRONO checks for updates on launch and resume. Pending edits and sync delay the reload.'] },
  { version: '2.8.4', date:'2026-12-22', title:'First steps', items:['Set up an account and review your first entry. Find assets and favorites in the new menu.'] },
  { version: '2.8.3', date:'2026-12-22', title:'AI integrations', items:['Connect spaces, use aliases and review batch entries.'] },
  {
   version: '2.8.1', date: '2026-12-22', title:'Transaction authors', items:['See who recorded each entry and where it came from.']
  },
  {
   version: '2.8.0', date: '2026-12-22', title:'Personalized home', items:['Choose shortcuts and a starting screen, recover deleted entries for 30 days and manage Google sessions.']
  },
  {
   version: '2.6.0',
   date: '2026-12-22',
   title: 'Available balance and sync',
   items: ['Plan until payday and review only the balances that differ.']
  },
  {
   version: '2.5.2',
   date: '2026-12-21',
   title: 'Financial planning',
   items: ['Savings goals, 90-day outlook and statement review.']
  },
  {
   version: '2.4.0',
   date: '2026-12-21',
   title: 'Move money',
   items: ['Transfers, exchange with Yrendague Nueva Esperanza quotes and crypto.']
  },
  {
   version: '2.3.0',
   date: '2026-12-21',
   items: ['Track expenses by asset and person, and view recent changes.'],
   title: 'Assets and activity'
  },
  {
   version: '2.2.0',
   date: '2026-12-21',
   title: 'My spaces',
   items: ['Tap the logo to switch spaces, invite an administrator or create a separate space.']
  },
  {
   version: '2.1.1',
   date: '2026-12-20',
   title: 'Mobile forms',
   items: ['Date and currency fields fit narrower screens. Sync buttons stay inside their card even with long email addresses.']
  },
  {
   version: '2.1.0',
   date: '2026-12-20',
   title: 'Family space and people',
   items: ['Open Espaço Familiar in Settings to invite a Google account, choose shared accounts or accept an invitation.', 'In Planner > Bills > Receivables, link receipts to people and review their history by currency. Split subscriptions equally to create receivables on confirmation.']
  },
  {
   version: '2.0.0',
   date: '2026-12-15',
   title: 'Financial calendar and purchase simulator',
   items: [
    'Review upcoming bills, installments, fixed expenses and subscriptions in Calendar. Check suggested recurring expenses before saving them.',
    'Reserve this month’s card statements or all card debt in Available. The calculation includes unpaid tabs and subscriptions.',
    'Simulate purchases in up to 36 installments without recording transactions. The estimate accounts for known commitments and excludes interest and future income.',
    'View recorded and upcoming entries separately in History. We fixed income categories, due dates, translations and amounts visible in privacy mode.',
    'Clear the reminder center and enable alerts while the app is closed. This option requires the updated KRONO server, sync, HTTPS and device permission.'
   ]
  },
  {
   version: '1.9.1',
   date: '2026-12-11',
   title: 'Easier-to-find add buttons and default accounts for fixed expenses',
   items: [
    'Find add buttons at the top of the Wallets, Categories, Fixed Expenses, and Subscriptions sections.',
    'Open the credit purchase or installment form directly, and use separate filters for bills and receivables.',
    'Save a default payment account for each fixed expense to use when marking it as paid.',
    'Use one Safe-Spend switch to include USDT from all wallets in the available balance.',
    'Choose from the currencies available in the selected account when using Fast Pad.'
   ]
  },
  {
   version: '1.9.0',
   date: '2026-12-11',
   title: 'Bills, receivables, and subscriptions',
   items: [
    'Organize wallets and cards by institution.',
    'Track bills, installments, receivables, and subscriptions with linked entries in your transaction history.',
    'Set due-date and daily logging reminders.',
    'Open the app offline after the first visit and protect the local vault and its recovery copies with a PIN in supported browsers.'
   ]
  },
  {
   version: '1.8.11',
   date: '2026-12-11',
   title: 'Aligned action buttons, Settings quick filter & empty-group CTAs',
   items: [
    'Aligned "Reconcile" and "Edit" buttons at an identical 40px height with a crisp inline SVG pencil icon.',
    'Added a live quick-filter search bar at the top of Settings to jump straight to any option.',
    'Added empty-group quick-add buttons in Wallets (Bank, Crypto, Credit Card) that pre-select the account type.',
    'Refined History period summary layout for narrow mobile screens (≤ 380px).'
   ]
  },
  {
   version: '1.8.10',
   date: '2026-12-11',
   title: 'Grouped Settings, guided onboarding, 2×2 Safe-Spend & cleaner History',
   items: [
    'Settings reorganized into 4 clean sections (General & App, Security & Cloud, Accounts & Catalogs, Import/Audit/Backup) plus a separate Danger Zone and dark custom scrollbar.',
    'Guided onboarding banner in Fast Pad and Wallets when no accounts exist yet, plus contextual helper text for Credit Cards.',
    'Balanced 2×2 breakdown grid in Safe-to-Spend and streamlined Credit Card cards without repeated "Free" labels.',
    'History now shows the category on every entry, keeps the inflow/outflow summary visible under "All", and removes #tag search hints.'
   ]
  },
  {
   version: '1.8.9',
   date: '2026-12-10',
   title: 'Clean start, translated release notes and Liquidity Switch in Safe-Spend',
   items: [
    'Release notes now follow the selected app language (Português, Español, or English).',
    'New users start with a 100% clean workspace (0 accounts, 0 categories, and no demo values).',
    'Removed #hashtag tags from the UI while keeping backwards compatibility with older backups.',
    'Moved Liquidity Switch to the Safe-Spend tab, right where it updates the free balance calculation.'
   ]
  },
  {
   version: '1.8.8',
   date: '2026-12-10',
   title: 'Native currency on wallets and per-account history',
   items: [
    'The PYG / USD / BRL / BTC selector in Wallets now converts only Total Net Worth and Crypto Wallets; bank accounts and credit cards always display their own native currency.',
    'Tap any account or card in Wallets to open its dedicated history with a month filter and inflow/outflow totals.'
   ]
  },
  {
   version: '1.8.7',
   date: '2026-12-10',
   title: 'Automatic sync merge on 409 conflicts (2+ devices)',
   items: [
    'When two phones using the same key log entries at the same time (or reconnect from offline), KRONO automatically merges new transactions and accounts without losing data.'
   ]
  },
  {
   version: '1.8.6',
   date: '2026-12-09',
   title: 'Language switcher: Português, Español & English',
   items: [
    'New quick language switcher in Settings (🇧🇷 PT / 🇪🇸 ES / 🇺🇸 EN) with instant live UI updates.',
    'Full translation for navigation, Fast Pad, Wallets, Safe-Spend, History, Settings, and date formatting.'
   ]
  },
  {
   version: '1.8.5',
   date: '2026-12-09',
   title: 'Full account & card editing and safe deletion',
   items: [
    'New ✏️ Edit button directly on every Wallets card (banks, crypto, and credit cards).',
    'Change custody type (e.g., Bank Account to Credit Card) and currency whenever the account has 0 movements (locked once movements exist to protect history).',
    'Permanent deletion with automatic backup, transfer balance reversal, and bank profile cleanup.'
   ]
  },
  {
   version: '1.8.4',
   date: '2026-12-06',
   title: 'Multi-tenant VPS hardening, security & import stability',
   items: [
    'Strict in-memory vault isolation and mutex in multi-user mode, rate limiting, security headers, and malformed URL protection.',
    'Statement import fixes (Import button, currency detection, Bancard installments, rollback on error) and resilient offline sync.'
   ]
  },
  {
   version: '1.8.3',
   date: '2026-12-06',
   title: 'Remote MCP URL for Claude mobile app',
   items: [
    'Isolated secret MCP endpoint (/mcp/<your-personal-key>) for Claude.ai Custom Connectors on Android/iOS.',
    'One-tap "🤖 Copy MCP link (Claude mobile)" button in Settings → Cloud Sync.'
   ]
  },
  {
   version: '1.8.2',
   date: '2026-12-06',
   title: 'Multi-column PDF fix (Banco GNB Checking Account)',
   items: [
    'Fixes parsing of Banco GNB Cuenta Corriente Payroll PDF statements with dual dates and separate Debit, Credit, and Daily Balance columns.'
   ]
  },
  {
   version: '1.8.1',
   date: '2026-12-06',
   title: 'Accurate Bancard statement parsing (Banco Atlas & Banco GNB)',
   items: [
    'Native support for Paraguay Bancard credit card PDFs (Atlas Visa Clasica Sol & GNB Mastercard Clasica), including foreign purchases, installments, fees, and refunds.'
   ]
  },
  {
   version: '1.8.0',
   date: '2026-12-06',
   title: 'PDF statement import & customizable Bank Profiles',
   items: [
    'Native PDF statement reading (including password-protected PDFs), plus CSV and OFX.',
    'Built-in profiles for Banco Atlas, Banco GNB, Itaú PY, Ueno, Nubank, and Itaú BR with automatic detection and custom rules.'
   ]
  },
  {
   version: '1.7.0',
   date: '2026-12-06',
   title: 'Mobile PWA install prompt & multi-user VPS isolation',
   items: [
    'Centered mobile install overlay for one-tap PWA installation on Android and guided setup on iOS.',
    'Multi-user VPS isolation: local-first per device with optional Personal Key cloud sync.'
   ]
  },
  {
   version: '1.6.1',
   date: '2026-12-06',
   title: 'Bottom nav fix after mobile PWA update',
   items: [
    'Fixed an Android PWA layout issue where the bottom navigation bar shifted off-screen right after updating.'
   ]
  },
  {
   version: '1.6.0',
   date: '2026-12-06',
   title: 'Automation, smart Fast Pad & release notes',
   items: [
    'Fast Pad: usage-sorted categories and quick ×1,000 shortcut for PYG.',
    'MacroDroid, Gmail, and CSV/OFX import automations, monthly History filter, and 1-tap Fixed Bill payments.'
   ]
  },
  {
   version: '1.5.0',
   date: '2026-11-30',
   title: 'Multi-currency core, wallets & offline PWA',
   items: [
    'Single-screen Fast Pad with multi-currency support (PYG, BRL, USD, and crypto).',
    'Accounts, credit cards, installments, Safe-to-Spend, and offline PWA updates.'
   ]
  }
 ]
};

export function getReleaseNotes(lang = 'pt-BR') {
 if (RELEASE_NOTES_BY_LANG[lang]) return RELEASE_NOTES_BY_LANG[lang];
 const lower = String(lang || '').toLowerCase();
 if (lower.startsWith('es')) return RELEASE_NOTES_BY_LANG.es;
 if (lower.startsWith('en')) return RELEASE_NOTES_BY_LANG.en;
 return RELEASE_NOTES_BY_LANG['pt-BR'];
}

export const APP_RELEASE_NOTES = RELEASE_NOTES_BY_LANG['pt-BR'];
