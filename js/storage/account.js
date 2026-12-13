// Connected tabs never read or mirror the device's offline financial database.
export const cloudMode = typeof window !== 'undefined'
  && new URLSearchParams(window.location?.search).get('cloud') === '1';
const memory = new Map();
export const accountStorage = {
  getItem(key) {
    return cloudMode ? memory.get(key) ?? null : globalThis.localStorage?.getItem(key) ?? null;
  },
  setItem(key, value) {
    if (cloudMode) memory.set(key, String(value));
    else globalThis.localStorage?.setItem(key, value);
  },
  removeItem(key) {
    if (cloudMode) memory.delete(key);
    else globalThis.localStorage?.removeItem?.(key);
  }
};
export let sessionBinding = null;
export function bindSession(value) {
  if (!cloudMode || !value || sessionBinding) throw new Error('Sessão indisponível');
  sessionBinding = value;
}

export const familyId = cloudMode ? new URLSearchParams(window.location.search).get('family') : null;
export function cloudHeaders() {
  return { 'X-Krono-Session': sessionBinding || 'unbound', ...(familyId ? { 'X-Krono-Family': familyId } : {}) };
}
