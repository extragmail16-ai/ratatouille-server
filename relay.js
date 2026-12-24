// The original gorilla-tag-server, word for word the same to the games that use it: every client
// sends its own state, everyone else receives it. It lives at the plain address; Ratatouille is at /ratatouille.
const MAX = 32, TIMEOUT = 15000;
const clients = new Map();
let next = 1;
function admit(ws) {
  if (clients.size >= MAX) return ws.close(1013, 'full');
  const id = next++, c = { ws, seen: Date.now() };
  clients.set(id, c);
  const others = (d, bin) => { for (const [k, o] of clients) if (k !== id && o.ws.readyState === 1) o.ws.send(d, { binary: bin }); };
  const drop = () => { if (clients.delete(id)) others(JSON.stringify({ t: 'left', id }), false); };
  ws.send(JSON.stringify({ t: 'hello', id }));
  ws.on('message', (d, binary) => {
    c.seen = Date.now();
    if (binary) {                                             // voice: [1, pcm...] becomes [1, id, pcm...]
      if (d.length < 3 || d.length > 4000 || d[0] !== 1) return;
      const h = Buffer.alloc(5); h[0] = 1; h.writeUInt32LE(id, 1); return others(Buffer.concat([h, d.subarray(1)]), true);
    }
    if (d.length > 2000) return;
    let m; try { m = JSON.parse(d); } catch { return; }
    if (!m || typeof m !== 'object' || m.t !== 's') return;
    m.id = id; others(JSON.stringify(m), false);
  });
  ws.on('close', drop); ws.on('error', () => {});
}
setInterval(() => { for (const c of clients.values()) if (Date.now() - c.seen > TIMEOUT) c.ws.terminate(); }, 3000).unref();
module.exports = { admit, clients };
