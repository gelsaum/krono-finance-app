/* ==========================================================================
   SHARED DOM HELPERS
   ========================================================================== */

import { escapeHtml as h } from './formatters.js';

export const el = id => document.getElementById(id);

export const optionsHtml = rows => rows.map(([id, name]) => `<option value="${h(id)}">${h(name)}</option>`).join('');

export const fieldHtml = (id, title, type = 'text', extra = '') =>
  `<label class="form-group"><span class="form-label">${title}</span><input class="form-input" id="${id}" type="${type}" ${extra}></label>`;

export const sheetHtml = (id, title, body) =>
  `<div id="${id}" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true"><div class="sheet-header"><h3>${title}</h3><button type="button" class="sheet-close-btn" aria-label="Fechar">×</button></div>${body}</div>`;
