import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { withFileLock } from './storage.js';

// Each pair gets a fresh vault. A later invitation never grants access to a former pair.
export function households(directory, clock) {
  const file = path.join(directory, 'households.json');
  const invites = new Map();
  const read = () => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  const find = (rows, id) => rows.find(row => row.members.some(m => m.id === id));
  function describe(row, actor) {
    return row && { id: row.id, partner: row.members.find(m => m.id !== actor.id).name };
  }
  return {
    current: actor => describe(find(read(), actor.id), actor),
    async change(action, actor, code) {
      return withFileLock(file, async () => {
        const rows = read();
        const current = find(rows, actor.id);
        for (const [key, invite] of invites) if (invite.expires <= clock()) invites.delete(key);
        if (action === 'invite' && !current) {
          for (const [key, invite] of invites) if (invite.actor.id === actor.id) invites.delete(key);
          const token = randomBytes(16).toString('hex');
          invites.set(token, { actor, expires: clock() + 600000 });
          return { code: token };
        }
        if (action === 'leave' && current && current.id === code) {
          rows.splice(rows.indexOf(current), 1);
        } else if (action === 'join' && !current) {
          const invite = invites.get(code);
          if (!invite || invite.actor.id === actor.id || find(rows, invite.actor.id)) return null;
          for (const [key, item] of invites) {
            if (item.actor.id === actor.id || item.actor.id === invite.actor.id) invites.delete(key);
          }
          rows.push({ id: randomBytes(16).toString('hex'), members: [invite.actor, actor] });
        } else return null;
        const temp = file + '.' + randomBytes(10).toString('hex');
        fs.writeFileSync(temp, JSON.stringify(rows), { flag: 'wx', mode: 0o600 });
        fs.renameSync(temp, file);
        return { family: describe(find(rows, actor.id), actor) || null };
      });
    }
  };
}
