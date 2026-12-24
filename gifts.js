// Reads gifts.txt: the owner's list of who gets what. Edit it on GitHub; Render restarts the server
// with the new list and everyone's game reconnects by itself.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ITEMS = require('./items.json');
const SHORT = { youtuber: ['video_badge'], youtube: ['video_badge'], tiktok: ['clips_badge'], tiktoker: ['clips_badge'], camera: ['camera_hat'],
  moderator: ['mod_shirt'], mod: ['mod_shirt'], owner: ['owner_shirt', 'owner_stick'], beta: ['beta_badge'], 'beta tester': ['beta_badge'] };
const MONEY = ['money', 'caps', 'bottlecaps'], MOST = 1e12;
const plain = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const NAMES = {}; for (const [id, it] of Object.entries(ITEMS)) NAMES[plain(it.name)] = NAMES[plain(id)] = id;

function read(text) {
  const list = new Map(), seen = {}, problems = [];
  for (const raw of String(text).split(/[\r\n;]+/)) {
    const line = raw.replace(/#.*/, '').trim().toLowerCase().replace(/\s+/g, ' '); if (!line) continue;
    const [id, ...rest] = line.split(' '), what = rest.join(' ');
    if (!/^\d{7}$/.test(id)) { problems.push(`"${line}": a player ID is 7 digits`); continue; }
    const g = list.get(id) || { items: [], money: [], staff: '' };
    if (MONEY.includes(rest[0])) {
      const n = Number((rest[1] || '').replace(/,/g, ''));
      if (!Number.isInteger(n) || n <= 0) { problems.push(`"${line}": how much?`); continue; }
      const same = `${n}`, nth = seen[id + same] = (seen[id + same] || 0) + 1;            // the same line twice = twice the money
      g.money.push({ n: Math.min(n, MOST), key: crypto.createHash('sha256').update(`${same}#${nth}`).digest('base64url').slice(0, 8) });
    } else {
      const got = SHORT[what] || (NAMES[plain(what)] && [NAMES[plain(what)]]);
      if (!got) { problems.push(`"${line}": no item called that`); continue; }
      if (what === 'owner') g.staff = 'owner'; else if ((what === 'moderator' || what === 'mod') && !g.staff) g.staff = 'mod';      // who may open the office
      for (const i of got.flatMap(i => [i, ...(ITEMS[i].gives || [])])) if (!g.items.includes(i)) g.items.push(i);
    }
    list.set(id, g);
  }
  return { list, problems };
}
let now = { list: new Map(), problems: [] };
try { now = read(fs.readFileSync(process.env.GIFTS_FILE || path.join(__dirname, 'gifts.txt'), 'utf8') + '\n' + (process.env.GIFTS || '')); } catch (e) { console.warn('gifts.txt could not be read:', e.message); }
console.log(`gifts.txt: ${now.list.size} players`); for (const p of now.problems) console.warn('gifts.txt problem, line skipped:', p);
module.exports = { read, for: pid => now.list.get(pid) || { items: [], money: [], staff: '' } };
