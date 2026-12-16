const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const rooms = new Map();
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const randomId = () => Math.random().toString(36).slice(2, 11);
function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do { code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join(''); }
  while (rooms.has(code));
  return code;
}
function send(ws, data) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); }
function snapshot(room) {
  return { type: 'state', code: room.code, started: room.started, scores: room.scores,
    possession: room.possession, lastEvent: room.lastEvent,
    players: [...room.players.values()].map(({ id, name, slot, x, y, facing, stamina }) => ({ id, name, slot, x, y, facing, stamina })) };
}
function broadcast(room, data) { for (const p of room.players.values()) send(p.ws, data); }
function publish(room) { broadcast(room, snapshot(room)); }
function leave(ws) {
  const room = ws.room;
  if (!room) return;
  const player = room.players.get(ws.playerId);
  if (player) {
    room.players.delete(ws.playerId);
    broadcast(room, { type: 'notice', text: `${player.name} left the party.` });
  }
  if (!room.players.size) rooms.delete(room.code);
  else {
    if (room.hostId === ws.playerId) room.hostId = room.players.keys().next().value;
    room.started = false;
    room.possession = 0;
    publish(room);
  }
  ws.room = null;
  ws.playerId = null;
}
const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent((req.url || '/').split('?')[0]); } catch { res.writeHead(400).end('Bad request'); return; }
  if (pathname === '/') pathname = '/index.html';
  const file = path.resolve(PUBLIC, '.' + pathname);
  if (!file.startsWith(PUBLIC + path.sep) && file !== path.join(PUBLIC, 'index.html')) { res.writeHead(403).end('Forbidden'); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end('Not found'); return; }
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});
const wss = new WebSocketServer({ server, perMessageDeflate: false });

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'create') {
      if (ws.room) leave(ws);
      const code = makeCode(), id = randomId();
      const player = { id, name: String(msg.name || 'Player 1').trim().slice(0, 16) || 'Player 1', slot: 0,
        x: 300, y: 270, facing: 1, stamina: 100, input: { x: 0, y: 0, sprint: false }, ws, lastSteal: 0 };
      const room = { code, hostId: id, players: new Map([[id, player]]), started: false, scores: [0, 0], possession: 0, lastEvent: null, lastShotAt: 0 };
      rooms.set(code, room); ws.room = room; ws.playerId = id;
      send(ws, { type: 'joined', you: id, host: true }); publish(room); return;
    }
    if (msg.type === 'join') {
      if (ws.room) leave(ws);
      const room = rooms.get(String(msg.code || '').toUpperCase());
      if (!room) return send(ws, { type: 'error', message: 'Party code not found. Check the code and try again.' });
      if (room.players.size >= 2) return send(ws, { type: 'error', message: 'This party is full. Each match is 1v1.' });
      if (room.started) return send(ws, { type: 'error', message: 'That game has already started.' });
      const id = randomId();
      const player = { id, name: String(msg.name || 'Player 2').trim().slice(0, 16) || 'Player 2', slot: 1,
        x: 650, y: 270, facing: -1, stamina: 100, input: { x: 0, y: 0, sprint: false }, ws, lastSteal: 0 };
      room.players.set(id, player); ws.room = room; ws.playerId = id;
      send(ws, { type: 'joined', you: id, host: false }); publish(room);
      broadcast(room, { type: 'notice', text: `${player.name} joined. Tip off is ready.` }); return;
    }

    const room = ws.room;
    if (!room) return;
    const player = room.players.get(ws.playerId);
    if (!player) return;
    if (msg.type === 'start') {
      if (room.hostId !== player.id) return send(ws, { type: 'error', message: 'Only the party host can start.' });
      if (room.players.size !== 2) return send(ws, { type: 'error', message: 'You need 2 players to start.' });
      room.started = true; room.scores = [0, 0]; room.possession = 0; room.lastEvent = { kind: 'tipoff', at: Date.now() };
      for (const p of room.players.values()) { p.x = p.slot === 0 ? 300 : 650; p.y = 270; p.stamina = 100; p.input = { x: 0, y: 0, sprint: false }; }
      broadcast(room, { type: 'gameStart' }); publish(room); return;
    }
    if (!room.started) return;
    if (msg.type === 'input') {
      const x = Number(msg.x), y = Number(msg.y);
      player.input.x = clamp(Number.isFinite(x) ? x : 0, -1, 1);
      player.input.y = clamp(Number.isFinite(y) ? y : 0, -1, 1);
      player.input.sprint = !!msg.sprint;
      return;
    }
    if (msg.type === 'steal') {
      const now = Date.now();
      if (now - player.lastSteal < 650) return;
      player.lastSteal = now;
      const holder = [...room.players.values()].find(p => p.slot === room.possession);
      if (!holder || holder.id === player.id) return;
      const distance = Math.hypot(player.x - holder.x, player.y - holder.y);
      if (distance < 57 && Math.random() < 0.62) {
        room.possession = player.slot;
        room.lastEvent = { kind: 'steal', by: player.slot, at: now };
        broadcast(room, { type: 'play', kind: 'steal', slot: player.slot });
        publish(room);
      } else send(ws, { type: 'play', kind: 'missedSteal' });
      return;
    }
    if (msg.type === 'shoot') {
      const now = Date.now();
      if (room.possession !== player.slot || now - room.lastShotAt < 900) return;
      room.lastShotAt = now;
      const hoopX = player.slot === 0 ? 860 : 100;
      const distance = Math.hypot(player.x - hoopX, player.y - 270);
      const defender = [...room.players.values()].find(p => p.slot !== player.slot);
      const contest = defender ? Math.hypot(player.x - defender.x, player.y - defender.y) : 300;
      const timing = clamp(Number(msg.timing) || 0, 0, 1);
      const green = timing >= 0.43 && timing <= 0.57;
      const rangePenalty = clamp((distance - 120) / 420, 0, 0.55);
      const contestPenalty = clamp((105 - contest) / 105, 0, 0.48);
      let chance = (green ? 0.91 : 0.30) - rangePenalty - contestPenalty;
      chance = clamp(chance, 0.04, green ? 0.96 : 0.72);
      const made = Math.random() < chance;
      const points = distance > 300 ? 3 : 2;
      if (made) room.scores[player.slot] += points;
      room.possession = 1 - player.slot;
      const won = room.scores[player.slot] >= 11;
      room.lastEvent = { kind: 'shot', shooter: player.slot, made, green, points: made ? points : 0, at: now };
      broadcast(room, { type: 'shotResult', shooter: player.slot, made, points: made ? points : 0, green, won, scores: room.scores, possession: room.possession });
      if (won) { room.started = false; broadcast(room, { type: 'gameOver', winner: player.slot }); }
      publish(room); return;
    }
  });
  ws.on('close', () => leave(ws));
  ws.on('error', () => leave(ws));
});

let last = Date.now(), accumulator = 0, snapshotAccumulator = 0;
setInterval(() => {
  const now = Date.now();
  accumulator += Math.min(100, now - last); last = now;
  const dt = 1 / 30;
  while (accumulator >= 1000 / 30) {
    for (const room of rooms.values()) if (room.started) {
      for (const p of room.players.values()) {
        const input = p.input;
        const magnitude = Math.hypot(input.x, input.y) || 1;
        const sprinting = input.sprint && p.stamina > 1 && magnitude > 0;
        const speed = sprinting ? 5.2 : 3.75;
        p.x = clamp(p.x + input.x / magnitude * speed, 55, 905);
        p.y = clamp(p.y + input.y / magnitude * speed, 75, 465);
        p.facing = input.x === 0 ? p.facing : Math.sign(input.x);
        p.stamina = clamp(p.stamina + (sprinting ? -0.85 : 0.42), 0, 100);
      }
    }
    accumulator -= 1000 / 30;
  }
  snapshotAccumulator += 1;
  if (snapshotAccumulator >= 1) {
    for (const room of rooms.values()) if (room.started) broadcast(room, { type: 'tick', players: [...room.players.values()].map(({ id, slot, x, y, facing, stamina }) => ({ id, slot, x, y, facing, stamina })) });
    snapshotAccumulator = 0;
  }
}, 1000 / 30);
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
  }
}, 30000);
server.listen(PORT, () => console.log(`COURTSIDE Online listening on ${PORT}`));
