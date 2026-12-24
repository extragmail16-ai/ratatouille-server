// Ratatouille game server. The server decides everything that matters: who is in which
// room, what the votes come to, who has the bomb, whose bat landed, how many bottle caps
// everyone has. The game only says what a player is trying to do.
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const { Room, rooms, findPublic } = require('./room');
const profiles = require('./profiles');
const filter = require('./filter'), relay = require('./relay');
const PORT = process.env.PORT || 10000, VERSION = 2;

const web = http.createServer((q, r) => {
  const players = [...rooms.values()].reduce((n, x) => n + x.players.size, 0);
  r.writeHead(200, { 'content-type': 'application/json' });
  r.end(JSON.stringify({ game: 'Ratatouille', ok: true, rooms: rooms.size, players, other_game: relay.clients.size }));
});
const wss = new WebSocketServer({ server: web, maxPayload: 4096 });
const mine = new Set();              // Ratatouille connections
const online = new Map();             // player id -> connection

class Player {
  constructor(ws) { this.ws = ws; this.slot = -1; this.room = null; this.profile = null; this.head = null; this.left = null; this.right = null;
    this.in_vote = false; this.budget = 120; this.told = Date.now(); this.alive = true; this.friends = new Set(); }
  send(o) { if (this.ws.readyState === 1 && this.ws.bufferedAmount < 400000) this.ws.send(JSON.stringify(o)); }
  raw(b) { if (this.ws.readyState === 1 && this.ws.bufferedAmount < 60000) this.ws.send(b); }
  card() { const p = this.profile; return { slot: this.slot, id: p.id, name: p.name, color: p.color, worn: p.worn }; }
  saved(extra) { this.send({ t: 'profile', profile: profiles.view(this.profile), save: profiles.sign(this.profile), ...extra }); }
}

const say = {
  hello(p, m) {
    if (p.profile) return;
    if (m.v !== VERSION) { p.send({ t: 'error', why: 'UPDATE THE GAME TO PLAY ONLINE' }); return p.ws.close(); }
    p.profile = profiles.open(m.save, m.name, m.color, m.device);
    const old = online.get(p.profile.id);
    if (old) { old.send({ t: 'error', why: 'YOU JOINED FROM SOMEWHERE ELSE' }); if (old.room) old.room.leave(old); old.ws.close(); }
    online.set(p.profile.id, p);
    p.send({ t: 'welcome', you: p.profile.id });
    const { pid, fresh, staff } = p.profile.extra;
    p.saved({ bonus: profiles.login(p.profile), player_id: pid, gifts: fresh, staff });      // the ID goes to its owner and nobody else
    if (Array.isArray(m.friends)) say.friends(p, { ids: m.friends });
    if (m.code) say.join(p, m); else if (m.code !== null) say.public(p);
  },
  join(p, m) {
    const code = String(m.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    if (!code) return p.send({ t: 'error', why: 'TYPE A ROOM CODE FIRST' });
    if (filter.bad(code)) return p.send({ t: 'error', why: 'TRY A DIFFERENT CODE' });
    if (p.room && p.room.code === code) return;
    const r = rooms.get(code) || new Room(code, false);
    if (r.players.size >= Room.MAX) return p.send({ t: 'error', why: 'THAT ROOM IS FULL' });
    if (p.room) p.room.leave(p);
    r.join(p);
  },
  public(p) { const r = findPublic(p.room); if (p.room) p.room.leave(p); r.join(p); },
  leave(p) { if (p.room) p.room.leave(p); p.send({ t: 'left' }); },
  name(p, m) {
    const n = filter.name(m.name);
    if (!n) return p.send({ t: 'error', why: 'TRY A DIFFERENT NAME' });
    p.profile.name = n; p.saved(); if (p.room) p.room.all({ t: 'card', ...p.card() });
  },
  color(p, m) { p.profile.color = profiles.color(m.color); p.saved(); if (p.room) p.room.all({ t: 'card', ...p.card() }, p); },
  wear(p, m) { profiles.wear(p.profile, m.slot, m.item); p.saved(); if (p.room) p.room.all({ t: 'card', ...p.card() }, p); },
  buy(p, m) { const why = profiles.buy(p.profile, m.item); p.saved({ bought: why ? null : m.item, why }); },
  friends(p, m) { p.friends = new Set((m.ids || []).slice(0, 100).map(String)); say.who(p); },
  who(p) {                            // only friends who added you back can see where you are
    const on = {};
    for (const id of p.friends) { const f = online.get(id); if (f && f.profile && f.friends.has(p.profile.id)) on[id] = { name: f.profile.name, code: f.room ? f.room.code : '', count: f.room ? f.room.players.size : 0 }; }
    p.send({ t: 'friends', on });
  },
  report(p, m) {
    const q = p.room && [...p.room.players.values()].find(x => x.profile.id === m.id);
    if (q && q !== p) console.log(`REPORT ${new Date().toISOString()} room=${p.room.code} "${q.profile.name}" (${q.profile.id}) by "${p.profile.name}" (${p.profile.id}): ${String(m.why || '').replace(/[^A-Z ]/gi, '').slice(0, 20)}`);
  },
  ping(p, m) { p.send({ t: 'pong', at: m.at }); },
};
for (const k of ['gate', 'bite', 'vote', 'touch', 'hit', 'grab', 'whack', 'take_hammer', 'office_door']) say[k] = (p, m) => p.room && p.room[k](p, m);

wss.on('connection', (ws, req) => {
  if (!req.url.startsWith('/ratatouille')) return relay.admit(ws);
  mine.add(ws); ws.on('close', () => mine.delete(ws));
  const p = new Player(ws); ws.seen = Date.now();
  ws.on('message', (d, binary) => {
    const now = Date.now(); ws.seen = now;
    p.budget = Math.min(160, p.budget + (now - p.told) * .09); p.told = now;   // about 90 messages a second at most
    if (--p.budget < 0) return;
    if (binary) { if (p.room && d.length > 1) p.room.binary(p, d); return; }
    let m; try { m = JSON.parse(d); } catch { return; }
    if (!m || typeof m !== 'object' || (!p.profile && m.t !== 'hello')) return;
    if (Object.hasOwn(say, m.t)) try { say[m.t](p, m); } catch (e) { console.error('message', m.t, e.message); }
  });
  ws.on('close', () => { if (p.room) p.room.leave(p); if (p.profile && online.get(p.profile.id) === p) online.delete(p.profile.id); });
  ws.on('error', () => {});
});
setInterval(() => { for (const ws of mine) if (Date.now() - ws.seen > 20000) ws.terminate(); }, 5000);
let last = Date.now();
setInterval(() => { const now = Date.now(), dt = Math.min(.25, (now - last) / 1000); last = now; for (const r of [...rooms.values()]) r.tick(dt); }, 50);
web.listen(PORT, () => console.log('Ratatouille server on port ' + PORT));
