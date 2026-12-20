import { generateUUID } from './utils/formatters.js';
import { roundForAsset } from './finance.js';

function fields({ name, alias = '' }) {
  name = String(name || '').trim();
  alias = String(alias || '').trim();
  if (!name || name.length > 80 || alias.length > 40) throw new Error('Nome ou apelido inválido.');
  return { name, alias };
}

export const peopleMethods = {
  activePerson(id) {
    const person = this.people.find(p => p.id === id && !p.archived);
    if (!person) throw new Error('Pessoa indisponível ou arquivada.');
    return person;
  },

  createPerson(input) {
    const person = { id: generateUUID(), ...fields(input), archived: false };
    this.people.push(person);
    this.save();
    return person;
  },

  updatePerson(id, patch) {
    const person = this.people.find(p => p.id === id);
    if (!person) throw new Error('Pessoa não encontrada.');
    if (patch.archived && this.subscriptions?.some(s => s.shared_members?.includes(id) || s.agreements?.some(r => r.person_id === id))) {
      throw new Error('Retire a pessoa do rateio das assinaturas antes de arquivar.');
    }
    const changes = fields({ ...person, ...patch });
    if (typeof patch.archived === 'boolean') changes.archived = patch.archived;
    Object.assign(person, changes);
    this.save();
    return person;
  },

  getPeople() {
    const rows = new Map(this.people.map(p => [p.id, { ...p, totals: new Map() }]));
    for (const r of this.getReceivables()) {
      const person = rows.get(r.person_id);
      if (!person) continue;
      const currency = r.currency;
      const sums = person.totals.get(currency) || { currency, pending: 0, received: 0, overdue: 0 };
      if (r.status !== 'cancelled' && r.status !== 'received') {
        sums.pending = roundForAsset(sums.pending + r.remaining_amount, currency);
        if (r.has_overdue) sums.overdue = roundForAsset(sums.overdue + r.remaining_amount, currency);
      }
      for (const payment of r.payments) {
        sums.received = roundForAsset(sums.received + Number(payment.amount || 0), currency);
      }
      person.totals.set(currency, sums);
    }
    return Array.from(rows.values(), p => ({ ...p, totals: [...p.totals.values()] }))
      .sort((a, b) => Number(!!a.archived) - Number(!!b.archived) || a.name.localeCompare(b.name));
  }
};
