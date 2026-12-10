import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = {
  getItem: k => mem.get(k) ?? null,
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: k => mem.delete(k)
};
Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });

const { SUPPORTED_LANGUAGES, TRANSLATIONS, normalizeLanguage, setLanguage, getLanguage, getLocale, t } = await import('../js/utils/i18n.js');
const { formatTimelineDate } = await import('../js/utils/formatters.js');
const { validateBackup } = await import('../js/utils/backup.js');
const { store } = await import('../js/store.js');

test('normalizeLanguage maps supported variants and falls back to pt-BR', () => {
  assert.equal(normalizeLanguage('pt-BR'), 'pt-BR');
  assert.equal(normalizeLanguage('pt'), 'pt-BR');
  assert.equal(normalizeLanguage('es'), 'es');
  assert.equal(normalizeLanguage('es-PY'), 'es');
  assert.equal(normalizeLanguage('en'), 'en');
  assert.equal(normalizeLanguage('en-US'), 'en');
  assert.equal(normalizeLanguage('fr-FR'), 'pt-BR');
  assert.equal(normalizeLanguage(''), 'pt-BR');
});

test('all supported languages share 100% identical translation keys and interpolate variables', () => {
  const baseKeys = Object.keys(TRANSLATIONS['pt-BR']).sort();
  for (const lang of SUPPORTED_LANGUAGES) {
    assert.deepEqual(Object.keys(TRANSLATIONS[lang]).sort(), baseKeys, `Missing/extra keys in ${lang}`);
  }

  setLanguage('pt-BR');
  assert.equal(t('vaults.free_pct', { pct: 80 }), '80% Livre');
  setLanguage('es');
  assert.equal(getLocale(), 'es-PY');
  assert.equal(t('vaults.free_pct', { pct: 80 }), '80% Libre');
  setLanguage('en');
  assert.equal(getLocale(), 'en-US');
  assert.equal(t('vaults.free_pct', { pct: 80 }), '80% Free');
  setLanguage('pt-BR');
});

test('formatTimelineDate localizes today/yesterday labels across pt-BR, es and en', () => {
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  setLanguage('pt-BR');
  assert.equal(formatTimelineDate(now), 'Hoje');
  assert.equal(formatTimelineDate(yesterday), 'Ontem');

  setLanguage('es');
  assert.equal(formatTimelineDate(now), 'Hoy');
  assert.equal(formatTimelineDate(yesterday), 'Ayer');

  setLanguage('en');
  assert.equal(formatTimelineDate(now), 'Today');
  assert.equal(formatTimelineDate(yesterday), 'Yesterday');

  setLanguage('pt-BR');
});

test('store.setLanguage persists in settings, localStorage and passes validateBackup', () => {
  mem.clear();
  store.clearAllData('PYG');

  store.setLanguage('es');
  assert.equal(store.settings.language, 'es');
  assert.equal(getLanguage(), 'es');
  assert.equal(mem.get('krono_lang'), 'es');
  assert.equal(validateBackup(JSON.parse(store.exportJSON())), true);

  store.setLanguage('en');
  assert.equal(store.settings.language, 'en');
  assert.equal(validateBackup(JSON.parse(store.exportJSON())), true);

  const exported = store.exportJSON();
  store.setLanguage('pt-BR');
  assert.equal(store.importJSON(exported), true);
  assert.equal(store.settings.language, 'en');
  assert.equal(getLanguage(), 'en');

  store.setLanguage('pt-BR');
});
