// Keeps names and room codes clean. The word list is stored scrambled so nobody has to read it.
const crypto = require('crypto');
const BLOCKED = new Set(require('./blocked.json'));          // bad on their own
const INSIDE = new Set(require('./blocked_inside.json'));    // bad anywhere, because no normal word contains them
const hash = s => crypto.createHash('sha256').update('rat:' + s).digest('hex').slice(0, 12);
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's', '!': 'i' };
function bad(text) {
  const raw = String(text).toLowerCase();
  for (const s of new Set([raw, raw.replace(/[01345789@$!]/g, c => LEET[c])])) {
    if (s.split(/[^a-z0-9]+/).some(w => w.length > 2 && BLOCKED.has(hash(w)))) return true;
    const t = s.replace(/[^a-z0-9]/g, ''), u = t.replace(/(.)\1+/g, '$1');
    if (BLOCKED.has(hash(t)) || BLOCKED.has(hash(u))) return true;
    for (let i = 0; i < t.length; i++) for (let n = 4; n <= Math.min(12, t.length - i); n++) if (INSIDE.has(hash(t.slice(i, i + n)))) return true;
  }
  return false;
}
function name(n) {
  const s = String(n || '').toUpperCase().replace(/[^A-Z0-9 _-]/g, '').replace(/ +/g, ' ').trim().slice(0, 12);
  return s && !bad(s) ? s : null;
}
module.exports = { bad, name };
