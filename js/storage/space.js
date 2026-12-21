const selectionKey = 'krono_active_space_v1';

// Freeze the target per tab. A selection in a different tab must never redirect a pending write.
function selected() {
  if (typeof window === 'undefined') return null;
  try {
    const current = JSON.parse(globalThis.localStorage.getItem(selectionKey));
    if (/^[a-f0-9-]{36}$/.test(current?.id) && /^[\w-]{1,128}$/.test(current.sub)) return current;
  } catch {}
  return null;
}
export const activeSpace = selected();
export const storagePrefix = activeSpace ? `krspace:${activeSpace.sub}:${activeSpace.id}:` : '';
export const ledgerStorage = {
  getItem: key => globalThis.localStorage?.getItem(storagePrefix + key) ?? null,
  setItem: (key,value) => globalThis.localStorage.setItem(storagePrefix + key,value),
  removeItem: key => globalThis.localStorage.removeItem(storagePrefix + key)
};
export const scopedHeaders = () => ({
  'X-Krono-Space':activeSpace.id, 'X-Krono-Member':activeSpace.sub
});
export function switchSpace(space, sub) {
  if (!space || space.home) globalThis.localStorage.removeItem(selectionKey);
  else globalThis.localStorage.setItem(selectionKey, JSON.stringify({id:space.id,sub}));
  location.reload();
}
export async function spaces(action='list', extra={}) {
  const res = await fetch('/api/auth/spaces', {
    method:'POST', cache:'no-store', signal:AbortSignal.timeout(12000),
    headers:{'Content-Type':'application/json','X-Krono-Spaces':'1'},
    body:JSON.stringify({action,...extra})
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(Error(data.error),{status:res.status});
  return data;
}
