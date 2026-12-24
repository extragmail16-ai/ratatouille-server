// One room of up to ten rats: the gates, the cheese, the votes and the rounds.
const WORLD = require('./world.json'), filter = require('./filter');
const rooms = new Map();
const MAPS = WORLD.maps, G = WORLD.origin;          // every map stands in the same place; the game only loads one at a time
const T = process.env.FAST ? { map: 3, mode: 2, travel: +process.env.TRAVEL || 1, over: 2, fuse: [3, 4], gap: 1, zone: 8, wave: .25, infect: [+process.env.LONG || 6, 0], rush: +process.env.LONG || 6, crown: +process.env.LONG || 6 }
  : { map: 20, mode: 15, travel: 3, over: 7, fuse: [22, 34], gap: 3, zone: 180, wave: 1, infect: [45, 15], rush: 120, crown: 150 };
const MODES = ['bomb', 'infect', 'rush', 'crown', 'zone'], PAY = { play: 40, win: 150, tag: 10 };
const modes = map => [...MODES, ...(MAPS[map].special || [])];                     // the flood belongs to the sewers
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const inside = (p, b) => p && [0, 1, 2].every(i => p[i] >= b.min[i] && p[i] <= b.max[i]);
const num = v => Number.isFinite(v) ? v : 0;
const pick = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

class Room {
  constructor(code, open) { this.code = code; this.open = open; this.players = new Map(); this.bites = []; this.gates = WORLD.gates.map(() => 0); this.office = false; this.idle(); rooms.set(code, this); }
  idle() { this.phase = 'lobby'; this.left = 0; this.votes = new Map(); this.game = null; this.in_vote = -1; }

  // ------------------------------------------------------------ people
  all(o, but) { const s = JSON.stringify(o); for (const p of this.players.values()) if (p !== but && p.ws.readyState === 1) p.ws.send(s); }
  join(p) {
    let s = 0; while (this.players.has(s)) s++;
    p.slot = s; p.room = this; p.head = p.left = p.right = null; p.in_vote = false; p.where = 'hub'; p.hammer = '';
    this.all({ t: 'join', ...p.card() });
    this.players.set(s, p);
    p.send({ t: 'room', code: this.code, open: this.open, slot: s, players: [...this.players.values()].map(q => ({ ...q.card(), where: q.where })), bites: this.bites, gates: this.gates.map(g => g > 0), office: this.office });
    p.send(this.state());
  }
  leave(p) {
    if (p.room !== this) return;
    this.players.delete(p.slot); p.room = null;
    this.all({ t: 'gone', slot: p.slot });
    if (this.game) this.lost(p.slot);
    if (this.office && ![...this.players.values()].some(q => q.profile.extra.staff)) this.door(false);   // nobody left who could close it
    if (!this.players.size) rooms.delete(this.code);          // everyone left: next time the cheese is whole again
  }

  // ------------------------------------------------------------ positions and voices
  binary(p, d) {
    if (d[0] === 1 && d.length >= 45) {                       // a pose: remember where the rat is, pass it on
      const at = o => [d.readInt16LE(o) / 400, d.readInt16LE(o + 2) / 400, d.readInt16LE(o + 4) / 400];
      p.head = at(1); p.left = at(15); p.right = at(29); p.seen = Date.now();
      p.in_vote = p.where === 'hub' && inside(p.head, WORLD.vote_room);
    } else if (d[0] !== 2) return;                            // 2 is voice
    if (d[0] === 1) {                                         // a hammer in the hand is only shown to others if the server gave it out
      const held = d[44] >> 2 & 15; if (held >= 5 && !(p.where === 'hub' && p.hammer === (held < 7 ? 'kick' : 'ban'))) { d = Buffer.from(d); d[44] &= 3; }
    }
    const out = Buffer.concat([Buffer.from([p.slot]), d]);
    for (const q of this.players.values()) if (q !== p) q.raw(out);
  }

  // ------------------------------------------------------------ the hub
  gate(p, m) {
    const i = m.i | 0, g = WORLD.gates[i];
    if (!g || !p.head || dist(p.head, g) > 3.2) return;
    if (this.gates[i] <= 0) this.all({ t: 'gate', i, up: true });
    this.gates[i] = 4;
  }
  bite(p, m) {
    const b = [m.x, m.y, m.z].map(v => Math.round(num(v) * 100) / 100), r = Math.max(.12, Math.min(.34, num(m.r))), now = Date.now();
    if (!p.head || dist(p.head, b) > 2.2 || now - (p.bit || 0) < 140) return;
    p.bit = now; b.push(Math.round(r * 100) / 100);
    if (this.bites.length < 5000) this.bites.push(b);
    this.all({ t: 'bite', b, slot: p.slot });
  }

  // ------------------------------------------------------------ the owner's office
  door(open) { this.office = open; this.all({ t: 'office', open }); }
  office_door(p, m) { if (p.profile.extra.staff && p.where === 'hub' && inside(p.head, WORLD.office)) this.door(!!m.open); }
  // Only the owner, and only standing at the glass cases. Moderators can open the door, nothing more.
  take_hammer(p, m) {
    if (p.profile.extra.staff !== 'owner' || p.where !== 'hub') return p.send({ t: 'hammer', what: p.hammer = '', no: true });
    const what = Object.hasOwn(WORLD.hammers, m.what) ? m.what : '';
    if (what && !(p.head && dist(p.head, WORLD.hammers[what]) < 2.6)) return;
    p.hammer = what; p.send({ t: 'hammer', what });
  }
  whack(p, m) {
    const q = this.players.get(m.slot), now = Date.now();
    if (p.profile.extra.staff !== 'owner' || !p.hammer || !q || q === p || p.where !== 'hub' || q.where !== 'hub' || !p.head || !q.head) return;
    if (now - (p.swing || 0) < 750 || Math.min(dist(p.right, q.head), dist(p.left, q.head)) > 1.9 || dist(p.head, q.head) > 2.8) return;
    p.swing = now; const d = [q.head[0] - p.head[0], q.head[2] - p.head[2]], l = Math.hypot(...d) || 1;
    this.all({ t: 'bonk', slot: q.slot, by: p.slot, v: [d[0] / l * 4.2, 2.6, d[1] / l * 4.2] });
    if (p.hammer !== 'kick') return;                          // banning is not built yet
    console.log(`KICK ${new Date().toISOString()} room=${this.code} "${q.profile.name}" (${q.profile.id}) by "${p.profile.name}"`);
    this.all({ t: 'kicked', slot: q.slot, name: q.profile.name, by: p.slot });
    setTimeout(() => { this.leave(q); q.ws.close(); }, 400);
  }

  // ------------------------------------------------------------ votes
  vote(p, m) {
    if (!p.in_vote || !(this.phase === 'map' || this.phase === 'mode')) return;
    const i = m.i | 0; if (i < 0 || i >= this.choices()) return;
    this.votes.set(p.slot, i); this.tell();
  }
  choices() { return this.phase === 'mode' ? modes(this.map).length : MAPS.length; }
  tally() { const n = Array(this.choices()).fill(0); for (const [s, i] of this.votes) { const p = this.players.get(s); if (p && p.in_vote) n[i]++; } return n; }
  winner() { const n = this.tally(), top = Math.max(...n); return pick(n.map((_, i) => i).filter(i => n[i] === top)); }
  state() {
    const g = this.game;
    return { t: 'state', phase: this.phase, left: Math.max(0, Math.round(this.left * 10) / 10), votes: this.tally(), here: this.voters().length, map: this.map || 0, modes: this.phase === 'mode' ? modes(this.map) : [],
      game: g && { mode: g.mode, map: g.map, players: g.in, alive: [...g.alive], hearts: g.hearts, score: g.score, bomb: g.bomb, king: g.king, winner: g.winner, winners: g.winners, sick: g.sick, cheese: g.cheese, crown: g.crown, round: g.round, clock: Math.max(0, Math.round(g.clock * 10) / 10), water: g.water, rise: g.rise } };
  }
  tell() { this.all(this.state()); }
  voters() { return [...this.players.values()].filter(p => p.in_vote); }
  go(phase, time) { this.phase = phase; this.left = time; this.votes.clear(); this.tell(); }

  tick(dt) {
    this.gates.forEach((g, i) => {
      if (g <= 0) return;
      g -= dt;
      if (g <= 0) {
        const a = WORLD.gates[i];
        const blocked = [...this.players.values()].some(p => p.head && Math.abs(p.head[0] - a[0]) < .85 && Math.abs(p.head[2] - a[2]) < .5 && p.head[1] < 1.9 && p.head[1] > -.3);
        if (blocked) g = .5; else this.all({ t: 'gate', i, up: false });
      }
      this.gates[i] = g;
    });
    const n = this.voters().length;
    if (n !== this.in_vote && !this.game) { this.in_vote = n; this.tell(); }
    this.left -= dt;
    if (this.phase === 'lobby') { if (n >= 2) this.go('map', T.map); }
    else if (this.phase === 'map' || this.phase === 'mode') {
      if (n < 2) return this.go('lobby', 0);
      if (this.tally().reduce((a, b) => a + b) >= n && this.left > 3) { this.left = 3; this.tell(); }        // everyone voted
      if (this.left <= 0) {
        if (this.phase === 'map') { this.map = this.winner(); this.go('mode', T.mode); }
        else this.begin(modes(this.map)[this.winner()]);
      }
    } else if (this.game) this.play(dt);
  }

  // ------------------------------------------------------------ rounds
  begin(mode) {
    const who = this.voters().slice(0, 10);
    const M = this.where = MAPS[this.map || 0];
    this.game = { mode, map: this.map || 0, in: who.map(p => p.slot), alive: new Set(who.map(p => p.slot)), hearts: {}, score: {}, bomb: -1, king: -1, winner: -1, winners: [], sick: [], cheese: [], crown: null, next: 0, round: 0, clock: 0, water: M.water || 0, rise: '', wet: {}, wave: 0, part: 0 };
    const spots = shuffle(M.spots); this.spots = {};
    who.forEach((p, i) => { this.game.hearts[p.slot] = 3; this.game.score[p.slot] = 0; p.where = 'map'; p.in_vote = false; this.spots[p.slot] = spots[i].map((v, k) => v + G[k] + (k === 1 ? .6 : 0)); p.hammer = ''; p.swing = p.hurt = 0; p.zone_since = 0; });
    this.go('travel', T.travel);
    this.all({ t: 'travel', to: 'map', spots: this.spots });
  }
  start() {
    const g = this.game; this.go('play', 0);
    ({ bomb: () => this.next_bomb(), zone: () => { g.clock = T.zone; }, flood: () => this.next_wave(), infect: () => this.outbreak(),
      rush: () => { g.clock = T.rush; for (let i = 0; i < 6 + g.in.length * 2; i++) this.drop_cheese(); },
      crown: () => { g.clock = T.crown; this.crown_home(); } })[g.mode]();
    this.tell();
  }
  play(dt) {
    const g = this.game;
    if (this.phase === 'travel') { if (this.left <= 0) this.go('count', 3); return; }
    if (this.phase === 'count') { if (this.left <= 0) this.start(); return; }
    if (this.phase === 'over') { if (this.left <= 0) this.home(); return; }
    const was = g.clock; g.clock -= dt;
    this['tick_' + g.mode](dt);
    if (this.phase === 'play' && Math.floor(was) !== Math.floor(g.clock)) this.tell();
  }
  give(p, n) { if (!p) return; p.profile.caps += n; p.saved({ earned: n }); }
  // somebody is out (or left)
  lost(slot, quiet) {
    const g = this.game; if (!g) return;
    const p = this.players.get(slot);
    if (g.alive.delete(slot) && p && !quiet) { this.all({ t: 'out', slot }); this.home_one(p); }
    if (!p) g.in = g.in.filter(s => s !== slot);
    if (g.bomb === slot) g.bomb = -1;
    if (g.king === slot) g.king = -1;
    if (g.crown && g.crown.slot === slot) this.crown_home();
    g.sick = g.sick.filter(s => g.alive.has(s));
    if (this.phase === 'over') return;
    if (g.alive.size <= 1) this.finish([...g.alive][0]);
    else if (this.phase === 'play' && g.mode === 'infect') { if (!g.sick.length) this.outbreak(); else this.check_sick(); }
    else if (this.phase === 'play' && g.mode === 'bomb' && g.bomb < 0) { g.clock = T.gap; this.tell(); }
  }
  finish(slot) {                                                // one winner, several, or nobody
    const g = this.game; g.winners = slot === undefined ? [] : [].concat(slot); g.winner = g.winners.length ? g.winners[0] : -1; g.bomb = -1; g.rise = '';
    for (const s of g.in) this.give(this.players.get(s), PAY.play + (g.winners.includes(s) ? PAY.win : 0) + (g.tags && g.tags[s] || 0) * PAY.tag);
    this.go('over', T.over);
  }
  home_one(p) { p.where = 'hub'; const i = p.slot % WORLD.vote_spawns.length; this.all({ t: 'travel', to: 'hub', spots: { [p.slot]: WORLD.vote_spawns[i] } }); }
  home() { for (const s of [...this.game.alive]) { const p = this.players.get(s); if (p) this.home_one(p); } this.idle(); this.tell(); }

  // ---- bomb tag: whoever holds it when the fuse runs out is out
  next_bomb() { const g = this.game; g.round++; g.bomb = pick([...g.alive]); g.from = -1; g.lock = 1.5; const k = Math.max(.55, 1 - g.round * .08); g.clock = (T.fuse[0] + Math.random() * (T.fuse[1] - T.fuse[0])) * k; g.len = g.clock; this.all({ t: 'bomb', slot: g.bomb, new: true }); this.tell(); }
  tick_bomb(dt) {
    const g = this.game;
    if (g.bomb < 0) { if (g.clock <= 0) this.next_bomb(); return; }
    g.lock -= dt;
    if (g.clock <= 0) { const s = g.bomb; this.all({ t: 'boom', slot: s }); g.bomb = -1; this.lost(s); }
  }
  touch(p, m) {
    const g = this.game, q = this.players.get(m.slot);
    if (g && g.mode === 'infect') return this.infect(p, q);
    if (!g || this.phase !== 'play' || g.mode !== 'bomb' || g.bomb !== p.slot || !q || q === p || !g.alive.has(q.slot) || !p.head || !q.head) return;
    if (g.lock > (q.slot === g.from ? 0 : .9)) return;                       // you can't hand it straight back
    if (!this.near(p, q)) return;
    g.from = p.slot; g.bomb = q.slot; g.lock = 1.5; this.all({ t: 'bomb', slot: q.slot, from: p.slot }); this.tell();
  }

  near(p, q) { const belly = [q.head[0], q.head[1] - .25, q.head[2]]; return Math.min(...[p.left, p.right].flatMap(h => [dist(h, q.head), dist(h, belly), dist(h, q.left), dist(h, q.right)])) <= 1.0; }

  // ---- infection: whoever a sick rat touches is sick too. The last clean rat wins, or everyone clean when time is up
  outbreak() {
    const g = this.game, all = [...g.alive]; g.sick = shuffle(all).slice(0, all.length >= 7 ? 2 : 1); g.tags = g.tags || {}; g.lock = 2.5; g.was_sick = Date.now();
    if (!g.round) g.clock = Math.min(180, T.infect[0] + T.infect[1] * all.length); g.round++; g.sick.forEach(s => this.all({ t: 'sick', slot: s, first: true })); this.tell();
  }
  infect(p, q) {
    const g = this.game;
    if (this.phase !== 'play' || g.lock > 0 || !q || q === p || !g.sick.includes(p.slot) || g.sick.includes(q.slot) || !g.alive.has(q.slot) || !p.head || !q.head || !this.near(p, q)) return;
    g.sick.push(q.slot); g.tags[p.slot] = (g.tags[p.slot] || 0) + 1; this.all({ t: 'sick', slot: q.slot, from: p.slot }); if (!this.check_sick()) this.tell();
  }
  check_sick() {
    const g = this.game, clean = [...g.alive].filter(s => !g.sick.includes(s));
    if (!clean.length) { this.finish(g.sick.slice().sort((a, b) => (g.tags[b] || 0) - (g.tags[a] || 0))[0]); return true; }     // two rats: the sick one got the other
    if (clean.length === 1 && g.in.length > 2) { this.finish(clean[0]); return true; }
  }
  tick_infect(dt) { const g = this.game; g.lock -= dt; if (g.clock <= 0) this.finish([...g.alive].filter(s => !g.sick.includes(s))); }

  // ---- cheese rush: grab the most. A bat makes you drop some
  drop_cheese(at, from) {
    const g = this.game; if (g.cheese.length > 60) return;
    if (!at) { const free = this.where.spots.filter(s => !g.cheese.some(c => Math.hypot(c.at[0] - s[0], c.at[1] - G[1] - s[1], c.at[2] - s[2]) < 1.5)); at = pick(free.length ? free : this.where.spots).map((v, k) => v + G[k] + (k === 1 ? .3 : 0)); }
    const c = { id: g.next++, at: at.map(v => Math.round(v * 100) / 100), gold: !from && Math.random() < .12, from: from ? from.slot : -1, t: Date.now() }; g.cheese.push(c); this.all({ t: 'cheese', id: c.id, at: c.at, gold: c.gold, slot: c.from });
  }
  grab(p, m) {
    const g = this.game; if (!g || this.phase !== 'play' || !g.alive.has(p.slot) || !p.head) return; const near = at => Math.min(dist(p.left, at), dist(p.right, at), dist(p.head, at) - .4);
    if (g.mode === 'rush') {
      const c = g.cheese.find(c => c.id === m.id); if (!c || near(c.at) > 1.3 || (c.from === p.slot && Date.now() - c.t < 900)) return;
      g.cheese = g.cheese.filter(x => x !== c); g.score[p.slot] += c.gold ? 5 : 1; this.all({ t: 'got', id: c.id, slot: p.slot, gold: c.gold, score: g.score[p.slot] }); this.tell();
    } else if (g.mode === 'crown' && g.crown && g.crown.slot < 0 && near(g.crown.at) <= 1.3 && !(g.crown.from === p.slot && Date.now() - g.crown.t < 1200)) {
      g.crown = { slot: p.slot, at: g.crown.at, from: -1 }; this.all({ t: 'crown', slot: p.slot }); this.tell();
    }
  }
  tick_rush(dt) {
    const g = this.game; g.more = (g.more || 0) + dt; if (g.more > 1.6 && g.cheese.length < 6 + g.in.length * 2) { g.more = 0; this.drop_cheese(); }
    if (g.clock <= 0) this.top();
  }
  top() { const g = this.game, best = Math.max(...[...g.alive].map(s => g.score[s])); this.finish(best > 0 ? [...g.alive].filter(s => g.score[s] === best) : undefined); }

  // ---- crown chase: every second you wear it counts
  crown_home() { const g = this.game, z = this.where.zone.center; g.crown = { slot: -1, at: [z[0] + G[0], z[1] + G[1] + .5, z[2] + G[2]], from: -1 }; this.all({ t: 'crown', slot: -1, at: g.crown.at }); this.tell(); }
  tick_crown(dt) {
    const g = this.game, c = g.crown, p = c && this.players.get(c.slot);
    if (p) { g.score[c.slot] = Math.round((g.score[c.slot] + dt) * 1000) / 1000; if (p.head && p.head[1] < G[1] + this.where.min[1]) this.crown_home(); }
    if (g.clock <= 0) this.top();
  }

  // ---- bats (everything except bomb tag and infection)
  hit(p, m) {
    const g = this.game, q = this.players.get(m.slot), now = Date.now();
    if (!g || this.phase !== 'play' || g.mode === 'bomb' || g.mode === 'infect' || !q || q === p || !g.alive.has(p.slot) || !g.alive.has(q.slot) || !p.head || !q.head) return;
    if (now - p.swing < 750 || now - q.hurt < 500) return;                    // no spamming, no juggling
    if (Math.min(dist(p.right, q.head), dist(p.left, q.head)) > 1.9 || dist(p.head, q.head) > 2.8) return;
    p.swing = q.hurt = now;
    let d = [q.head[0] - p.head[0] + num(m.x) * .25, 0, q.head[2] - p.head[2] + num(m.z) * .25]; const l = Math.hypot(d[0], d[2]) || 1;
    const power = Math.max(.75, Math.min(1.25, num(m.power) || 1)) * (g.mode === 'zone' ? 5.0 : 4.2);
    this.all({ t: 'bonk', slot: q.slot, by: p.slot, v: [d[0] / l * power, 2.6, d[2] / l * power] });
    if (g.mode === 'rush' && g.score[q.slot] > 0) {
      const n = Math.min(4, Math.max(1, Math.ceil(g.score[q.slot] * .34))); g.score[q.slot] -= n;
      for (let i = 0; i < n; i++) { const a = i * 2.1 + Math.random(); this.drop_cheese([q.head[0] + Math.cos(a) * .55, q.head[1] - .1, q.head[2] + Math.sin(a) * .55], q); } this.tell();
    }
    if (g.mode === 'crown' && g.crown && g.crown.slot === q.slot) { g.crown = { slot: -1, at: [q.head[0] + d[0] / l * .5, q.head[1] - .1, q.head[2] + d[2] / l * .5], from: q.slot, t: now }; this.all({ t: 'crown', slot: -1, at: g.crown.at, from: q.slot }); this.tell(); }
  }
  // ---- zone takeover: first in owns the zone until they get knocked off it
  on_zone(p) { const z = this.where.zone; return p.head && Math.hypot(p.head[0] - G[0] - z.center[0], p.head[2] - G[2] - z.center[2]) < z.radius && p.head[1] - G[1] > z.min && p.head[1] - G[1] < z.max; }
  tick_zone(dt) {
    const g = this.game, now = Date.now(); let king = -1, since = Infinity;
    for (const s of g.alive) { const p = this.players.get(s); if (this.on_zone(p)) { p.zone_since = p.zone_since || now; if (p.zone_since < since) { since = p.zone_since; king = s; } } else p.zone_since = 0; }
    if (king >= 0) g.score[king] = Math.round((g.score[king] + dt) * 1000) / 1000;
    if (king !== g.king) { g.king = king; this.tell(); }
    if (g.clock <= 0) { const best = [...g.alive].sort((a, b) => g.score[b] - g.score[a])[0]; this.finish(g.score[best] > 0 ? best : undefined); }
  }
  // ---- sewer flood: the water keeps coming back higher. Three hearts, last dry rat wins
  next_wave() { const g = this.game; g.wave++; g.round = g.wave; g.part = 0; g.rise = 'warn'; g.clock = 6 * T.wave; g.top = Math.min(7, .5 + g.wave * .62); this.tell(); }
  tick_flood(dt) {
    const g = this.game, v = 1 / T.wave;
    if (g.rise === 'warn') { if (g.clock <= 0) { g.rise = 'up'; g.clock = 60; this.tell(); } }
    else if (g.rise === 'up') { g.water = Math.min(g.top, g.water + dt * .8 * v); if (g.water >= g.top) { g.rise = 'hold'; g.clock = (7 + g.wave) * T.wave; this.tell(); } }
    else if (g.rise === 'hold') { if (g.clock <= 0) { g.rise = 'down'; g.clock = 60; this.tell(); } }
    else { g.water = Math.max(this.where.water, g.water - dt * 1.3 * v); if (g.water <= this.where.water) this.next_wave(); }
    if (g.rise === 'up' || g.rise === 'hold') for (const s of [...g.alive]) {
      const p = this.players.get(s); if (!p || !p.head || this.phase !== 'play') continue;
      const wet = p.head[1] - G[1] - .25 < g.water;
      g.wet[s] = wet ? (g.wet[s] || 0) + dt * v : 0;
      if (g.wet[s] > 2.0) { g.wet[s] = -1.2; g.hearts[s]--; this.all({ t: 'splash', slot: s, hearts: g.hearts[s] }); if (g.hearts[s] <= 0) this.lost(s); this.tell(); }
    }
  }
}
Room.MAX = 10;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function findPublic(not) {
  const open = [...rooms.values()].filter(r => r.open && r !== not && r.players.size < Room.MAX);
  if (open.length) return open.sort((a, b) => b.players.size - a.players.size)[0];
  let code; do code = Array.from({ length: 4 }, () => pick([...LETTERS])).join(''); while (rooms.has(code) || filter.bad(code));
  return new Room(code, true);
}
module.exports = { Room, rooms, findPublic, modes };
