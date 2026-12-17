import { store } from '../store.js';
import { tr } from '../utils/i18n.js';
import { escapeHtml as h, formatCurrency as money } from '../utils/formatters.js';

function label(p) {
  return p.name + (p.alias ? ' · ' + p.alias : '');
}

export function personOptions(selected, empty) {
  return `<option value="">${empty}</option>` + store.people
    .filter(p => !p.archived || p.id === selected)
    .sort((a,b) => a.name.localeCompare(b.name))
    .map(p => `<option value="${h(p.id)}" ${p.id === selected ? 'selected' : ''}>${h(label(p))}</option>`).join('');
}

export class PeopleView {
  constructor(view) {
    this.view = view;
    this.selected = '';
    this.root = document.createElement('section');
    this.root.className = 'people-panel';
    document.getElementById('receivables-filter-bar').before(this.root);
    this.root.innerHTML = `
      <details>
        <summary>${tr('Central de Pessoas','Personas','People')}</summary>
        <div class="people-row">
          <input type="search" class="form-input" placeholder="${tr('Buscar pessoa','Buscar persona','Find person')}" aria-label="${tr('Buscar pessoa','Buscar persona','Find person')}">
          <button type="button" class="btn-secondary" data-add>+ ${tr('Pessoa','Persona','Person')}</button>
        </div>
        <form hidden>
          <input class="form-input" name="fullName" aria-label="${tr('Nome','Nombre','Name')}" maxlength="80" placeholder="${tr('Nome','Nombre','Name')}" required pattern=".*[^ ].*">
          <input class="form-input" name="alias" aria-label="${tr('Apelido','Apodo','Nickname')}" maxlength="40" placeholder="${tr('Apelido opcional','Apodo opcional','Optional nickname')}">
          <div class="people-row">
            <button type="submit" class="btn-primary">${tr('Salvar','Guardar','Save')}</button>
            <button type="button" class="btn-secondary" data-back>${tr('Cancelar','Cancelar','Cancel')}</button>
            <button type="button" class="btn-secondary" data-archive></button>
          </div>
        </form>
        <div class="people-list"></div>
      </details>
      <button type="button" class="btn-secondary" data-clear hidden></button>`;
    this.form = this.root.querySelector('form');
    this.search = this.root.querySelector('input[type=search]');
    this.search.oninput = () => this.render();
    this.root.querySelector('[data-add]').onclick = () => this.edit();
    this.root.querySelector('[data-back]').onclick = () => { this.form.hidden = true; };
    this.root.querySelector('[data-clear]').onclick = () => this.select('');
    this.root.querySelector('[data-archive]').onclick = () => this.save({ archived: !this.editing.archived });
    this.form.onsubmit = e => {
      e.preventDefault();
      this.save({ name: this.form.elements.fullName.value, alias: this.form.elements.alias.value });
    };
    this.root.querySelector('.people-list').onclick = e => {
      const button = e.target.closest('button');
      if (!button) return;
      if (button.dataset.edit) this.edit(store.people.find(p => p.id === button.dataset.edit));
      else this.select(button.dataset.person);
    };
    document.getElementById('receivables-list').addEventListener('change', e => {
      const id = e.target.dataset.linkPerson;
      if (!id) return;
      try {
        store.updateReceivable(id, { person_id: e.target.value || null });
      } catch (error) {
        view.app.showToast(error.message, 'error');
      }
      view.renderReceivables();
    });
  }

  select(id) {
    this.selected = id;
    this.root.querySelector('details').open = false;
    document.querySelector('[data-receivable-filter="all"]').click();
  }

  edit(person = null) {
    this.editing = person;
    this.form.hidden = false;
    this.form.elements.fullName.value = person?.name || '';
    this.form.elements.alias.value = person?.alias || '';
    const archive = this.form.querySelector('[data-archive]');
    archive.hidden = !person;
    archive.textContent = person?.archived ? tr('Restaurar','Restaurar','Restore') : tr('Arquivar','Archivar','Archive');
    this.form.elements.fullName.focus();
  }

  save(fields) {
    try {
      if (this.editing) store.updatePerson(this.editing.id, fields);
      else store.createPerson(fields);
      this.form.hidden = true;
      this.search.value = '';
      this.view.renderReceivables();
    } catch (error) {
      this.view.app.showToast(error.message, 'error');
    }
  }

  render() {
    const people = store.getPeople();
    const current = people.find(p => p.id === this.selected);
    if (!current) this.selected = '';
    const clear = this.root.querySelector('[data-clear]');
    clear.hidden = !current;
    clear.textContent = current ? label(current) + '  ×' : '';
    const query = this.search.value.trim().toLowerCase();
    this.root.querySelector('.people-list').innerHTML = people.filter(p => label(p).toLowerCase().includes(query)).map(p => `
      <div class="people-row">
        <button type="button" data-person="${h(p.id)}">
          <strong>${h(label(p))} ${p.archived ? tr('(arquivada)','(archivada)','(archived)') : ''}</strong>
          ${p.totals.map(s => `<small class="sensitive-data">
            ${tr('Pendente','Pendiente','Pending')} <b class="text-emerald">${h(money(s.pending,s.currency))}</b>
            · ${tr('Recebido','Cobrado','Received')} ${h(money(s.received,s.currency))}
            ${s.overdue ? ` · ${tr('Vencido','Vencido','Overdue')} ${h(money(s.overdue,s.currency))}` : ''}
          </small>`).join('')}
        </button>
        <button type="button" class="btn-secondary" data-edit="${h(p.id)}">${tr('Editar','Editar','Edit')}</button>
      </div>`).join('') || `<p class="payable-meta">${query ? tr('Sem resultados','Sin resultados','No results') : tr('Cadastre alguém para acompanhar os recebimentos.','Agrega personas para seguir los cobros.','Add someone to track receipts.')}</p>`;
  }
}
