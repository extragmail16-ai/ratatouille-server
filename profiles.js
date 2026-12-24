// Bottle caps and cosmetics. The server is the only thing that can change them: it hands
// the game a signed copy to keep, and only believes copies carrying its own signature.
// That way everything saves even though a free server forgets its files when it sleeps.
const crypto = require('crypto');
const ITEMS = require('./items.json'), filter = require('./filter'), gifts = require('./gifts');
// Best: a SAVE_SECRET of your own. Without one, saves are tied to this Render service, which stays the same
// when it sleeps or updates. Only on a plain computer do saves end with the server.
const SECRET = process.env.SAVE_SECRET || (process.env.RENDER_SERVICE_ID && crypto.createHash('sha256').update('ratatouille:' + process.env.RENDER_SERVICE_ID).digest('hex'))
  || (console.warn('SAVE_SECRET is not set: saves only last until the server restarts'), crypto.randomBytes(32).toString('hex'));
const START = 500, LOGIN = 150, DAILY = 250, LOGIN_GAP = 10 * 60e3, SPOTS = ['head', 'face', 'body', 'hold', 'badge', 'badge2', 'badge3'];
const mac = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const color = c => Array.isArray(c) && c.length === 3 && c.every(Number.isFinite) ? c.map(v => Math.max(0, Math.min(9, v | 0))) : [5, 5, 5];
const spot = i => ITEMS[i].spot || ITEMS[i].slot;
const has = (p, i) => p.owned.includes(i) || p.extra.items.includes(i);
// The 7 digit player ID. The same device always gets the same one, even after deleting the game, and it can't be
// worked out without the secret. It is only ever sent to the player it belongs to.
const player_id = device => /^[0-9a-f]{64}$/.test(device || '') ? String(1000000 + Number(BigInt('0x' + crypto.createHmac('sha256', SECRET).update('player id:' + device).digest('hex')) % 9000000n)) : '';

function open(save, name, col, device) {
  let p = null;
  if (typeof save === 'string') {
    const [body, sig] = save.split('.');
    const want = Buffer.from(mac(body || '')), got = Buffer.from(sig || '');
    if (want.length === got.length && crypto.timingSafeEqual(want, got)) try { p = JSON.parse(Buffer.from(body, 'base64url')); } catch {}
  }
  if (!p) p = { id: crypto.randomBytes(9).toString('base64url'), name: filter.name(name) || 'RAT' + crypto.randomInt(1000, 9999), color: color(col), caps: START, owned: [], worn: {}, last: 0, day: '' };
  p.owned = p.owned.filter(i => ITEMS[i] && !ITEMS[i].gift);
  // presents from gifts.txt: special items only while the line is there, shop items for good, money once per line
  const pid = player_id(device), g = gifts.for(pid), fresh = [], told = p.told || [], claimed = p.claimed || [];
  p.extra = { pid, items: g.items.filter(i => ITEMS[i].gift), fresh, staff: g.staff };
  for (const i of g.items) { if (ITEMS[i].gift ? !told.includes(i) : !p.owned.includes(i)) fresh.push(ITEMS[i].name); if (!ITEMS[i].gift && !p.owned.includes(i)) p.owned.push(i); }
  p.told = [...p.extra.items];
  for (const m of g.money) if (!claimed.includes(m.key)) { claimed.push(m.key); p.caps += m.n; fresh.push(m.n + ' BOTTLECAPS'); }
  p.claimed = claimed;
  if (fresh.length) console.log(`GIFT ${pid} "${p.name}": ${fresh.join(', ')}`);
  for (const s of Object.keys(p.worn)) if (!(SPOTS.includes(s) && ITEMS[p.worn[s]] && has(p, p.worn[s]) && spot(p.worn[s]) === s)) delete p.worn[s];
  return p;
}
const sign = ({ extra, ...p }) => { const b = Buffer.from(JSON.stringify(p)).toString('base64url'); return b + '.' + mac(b); };
const view = p => ({ id: p.id, name: p.name, color: p.color, caps: p.caps, owned: [...p.owned, ...p.extra.items], worn: p.worn });
function login(p) {
  const now = Date.now(), day = new Date(now).toISOString().slice(0, 10); let got = 0;
  if (now - p.last > LOGIN_GAP) got += LOGIN;
  if (p.day !== day) { got += DAILY; p.day = day; }
  if (got) p.last = now;
  p.caps += got; return got;
}
function buy(p, id) {
  const it = Object.hasOwn(ITEMS, id) && ITEMS[id];
  if (!it || it.price < 0) return 'NOT FOR SALE';
  if (has(p, id)) return 'YOU ALREADY OWN THIS';
  if (p.caps < it.price) return 'NOT ENOUGH BOTTLECAPS';
  p.caps -= it.price; p.owned.push(id, ...(it.gives || []).filter(g => !has(p, g))); return null;
}
function wear(p, slot, id) {
  if (!SPOTS.includes(slot)) return;
  if (!id) delete p.worn[slot]; else if (Object.hasOwn(ITEMS, id) && has(p, id) && spot(id) === slot) p.worn[slot] = id;
}
module.exports = { open, sign, view, login, buy, wear, color, START, LOGIN, DAILY };
