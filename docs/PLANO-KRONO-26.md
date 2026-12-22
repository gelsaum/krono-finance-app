# KRONO Finance · Plano de evolução
22 de dezembro de 2026

## Entrega 2.6.0

**Família.** Idioma, privacidade, pesquisas e leitura dos avisos ficam no dispositivo. Os horários dos lembretes continuam no espaço. A comparação automática de revisões ignora metadados, preços de referência e avisos. Compara lançamentos, contas, moedas cadastradas e demais dados financeiros antes de aceitar uma cópia equivalente. Para divergências que precisam de revisão, o painel mostra somente os saldos diferentes. Evitar sair da conta com gravações pendentes. A atualização manual do PWA avisa sobre pendências.

**Saldo Livre.** App e MCP usam cashPlan com modos month (fim do mês), all (dívida total do cartão) e payday (até a véspera da próxima renda, de 1 a 366 dias). Sem uma data válida, vale o fim do mês. A seleção do app é local. No MCP informar mode para sair do padrão month. Para comparar, usar mesmo espaço, data, moeda, modo e cotações. Entradas previstas ficam fora do disponível. Contas sem data são indicadas separadamente.

**Uso diário.** Simulador à vista com impacto diário, caixinhas com prazo opcional e sugestão de aporte mensal desde o mês atual, multiplicador de guaranis configurável e sinalização de revisão nos bens. A sugestão de aporte não cria lançamentos. Para veículos, o alerta aparece a até 500 km ou 14 dias da revisão informada.

## Próximas entregas

| Versão | Trabalho | Como validar |
|---|---|---|
| 2.6.x | Registrar operações pendentes por espaço, gravar a versão de cada registro, separar preferências de lembretes por usuário e conservar histórico de reenvios | Dois dispositivos offline, uma compra em cada e edições concorrentes sem perda de vínculos ou duplicação |
| 2.7 | PostgreSQL, permissões por espaço, backups externos, restauração, lixeira e controle de sessões | Restaurar uma cópia de teste, comparar contas, saldos por moeda, parcelas e identificadores e ensaiar reversão |
| 2.8 | Tela inicial opcional, atalhos configuráveis, logos e acessibilidade | Percursos por teclado, toque e texto ampliado entre 320 e 430 px |
| 2.9 | Favoritos, divisão por categorias, comprovantes, movimentações programadas e tarifa em terceira moeda | Uma única saída bancária e distribuição exata, inclusive arredondamentos |
| 3.0 | Projeções com várias rendas, reserva mínima, calendário diário e cenários de compra | A previsão deixa de contar quando a receita entra. Verificar virada do mês e moedas |
| 3.1 | Faturas, estornos, encargos e antecipação | Conferir limite, fechamento e totais antes e depois de uma antecipação |
| 3.2 | Conciliação de Atlas, GNB, Sicredi e Sudameris, pareamento de transferências e reversão de lote | Reimportar amostras anonimizadas sem duplicar e desfazer uma importação |
| 3.3 | Cobrança variável, agrupamento de IVA e comissão, permutas, isenções e cobrança por pessoa | Google AI Pro com Lucas e Emerson em PYG, Duda em BRL, Fer isenta e Kevin por permuta, com baixa independente |
| 3.4 | Leitor, colaborador e administrador, auditoria ampliada, transferências e consolidação de espaços | Revogação imediata e transferências internas sem dupla contagem |
| 3.5 | Tanques parciais, custos por km, documentos, rendimentos e custo médio de ativos | Conferir dois tanques completos com parcial intermediário e distinguir transferências de vendas |
| 3.6 | Fechamento, saúde financeira, relatórios por pessoa e exportações | Reproduzir totais mensais por moeda, comprovante e autor |
| 3.7 | CodeArt com contratos, custos de infraestrutura e MRR. Ateliê com estoque, kits, margem e vendas | Conferir retirada do titular e custo de kit sem misturar espaços |
| 3.8 | MCP por espaço, consultas de rateio, metas e agenda, prévia das escritas | Comparar com o app e verificar troca e revogação de permissões |
| 4.0 | Android opcional com caixa de entrada para notificações bancárias | Consentimento, processamento local, revisão, descarte e revogação antes de automatizar |

## Publicação e recuperação

1. Antes da migração de armazenamento, restaurar um backup em ambiente isolado e testar os critérios da 2.7.
2. Importar os arquivos preservando os originais e conferir contagens, identificadores, vínculos e saldos por espaço. Manter uma única fonte de escrita por vez.
3. Durante a transição, bloquear gravações de clientes incompatíveis com uma indicação de atualização. Reverter apenas após reconciliar gravações posteriores ao corte.
4. Para a 2.6.0, o armazenamento permanece em JSON. Validar a versão publicada pelo conteúdo do pacote. Conferir o estado de sincronização no aparelho antes de descartar qualquer backup.
