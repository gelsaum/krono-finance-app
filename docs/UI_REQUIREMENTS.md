# Requisitos de UI/UX Mobile-First — KRONO Finance

Este documento define os requisitos obrigatórios de interface, geometria de layout e usabilidade para todas as telas do KRONO (`Fast Pad`, `Carteiras`, `Safe-Spend`, `Extrato` e modais) em dispositivos móveis (`360×800`, `390×844`) e desktop (`1280×800`).

---

## 1. Requisitos Visuais e de Geometria

| ID | Requisito | Critério de Aceite Verificável |
| :--- | :--- | :--- |
| **R1** | **Zero estouro horizontal** | `document.documentElement.scrollWidth <= window.innerWidth` em todas as abas e nenhum card ou texto ultrapassa a borda direita do seu container pai (`rect.right <= parentRect.right + 1`). |
| **R2** | **Legibilidade de títulos** | Títulos de transações (`.tx-title`), nomes de contas e despesas fixas (`.fixed-name`) devem ter largura útil adequada (`>= 140px` em telas `>= 360px`) e quebrar apenas entre palavras (`overflow-wrap: break-word; word-break: normal`), nunca empilhando 1–3 letras por linha. |
| **R3** | **Valores numéricos intactos** | Quantias monetárias (`.tx-amount`, `.tx-base-val`, `.fixed-amount`, `.safe-spend-amount`) usam `font-variant-numeric: tabular-nums`, ficam em uma única linha (`white-space: nowrap`), alinhadas à direita e nunca sofrem corte por `overflow: hidden`. |
| **R4** | **Tags e cotações horizontais** | Badges de `#tag` e snapshot cambial (`⚡ 1 USD = ...`) ficam em linhas dedicadas com `flex-wrap: wrap`, altura compacta (`<= 32px` por pill simples) e nunca comprimem o título ou a data. |
| **R5** | **Ações alinhadas em linha única** | Os botões de ação de cada lançamento (editar, duplicar, excluir, parcelas) devem ficar alinhados em **uma única linha horizontal** (`flex-wrap: nowrap`), com área clicável mínima de `34×34px` (e `40×40px` para checkboxes principais). |
| **R6** | **Cabeçalho e barra inferior fixos** | `.top-header` permanece fixo no topo (`top ≈ 0`) e `.bottom-nav` permanece fixo no rodapé (`bottom ≈ viewportHeight`) durante a rolagem de qualquer aba, sem textos estáticos enganosos. |
| **R7** | **Fast Pad em tela única** | Todos os controles do Fast Pad (`Despesa/Receita/Troca`, barra IA, visor, conta/nota, tags, categorias, teclado e botão de registrar) cabem dentro de `844px` de altura sem exigir rolagem vertical. |

---

## 2. Requisitos de Usabilidade (Adicionar & Verificar — Zero Friction)

| ID | Fluxo | Critério de Aceite |
| :--- | :--- | :--- |
| **R8** | **Adicionar lançamento (< 3s)** | Digitar valor + selecionar conta/categoria/nota + tocar em **Registrar Lançamento** cria a transação, exibe feedback imediato (toast) e zera o visor para o próximo lançamento. |
| **R9** | **Verificar e gerenciar no Extrato** | Busca textual e filtros (`Todos`, `Despesas`, `Receitas`, `Troca/Swaps`) atualizam em tempo real; excluir oferece **Desfazer**; editar abre o modal com os dados preenchidos. |
| **R10** | **Despesas Fixas em 1 toque** | Marcar/desmarcar a caixinha paga ou estorna imediatamente sem confirmação bloqueante; o botão `🗑️` remove definitivamente (inclusive duplicadas/arquivadas) com opção **Desfazer** no toast. |
| **R11** | **Carteiras e Safe-Spend legíveis** | Saldo livre, breakdown, Resumo do Mês, Próximos Compromissos e cards de bancos/cartões/cripto exibem saldos e ações sem corte lateral ou sobreposição. |
