const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer, WebSocket } = require("ws");

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, "public");
const rooms = new Map();

function code5() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = Array.from({length:5}, () => chars[Math.floor(Math.random()*chars.length)]).join("");
  } while (rooms.has(code));
  return code;
}
function send(ws, obj) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}
function roomState(room) {
  return {
    type: "room",
    code: room.code,
    started: room.started,
    scores: room.scores,
    possession: room.possession,
    players: [...room.players.values()].map(p => ({
      id:p.id, name:p.name, slot:p.slot, x:p.x, y:p.y, connected:true
    }))
  };
}
function broadcast(room, obj) {
  for (const p of room.players.values()) send(p.ws, obj);
}
function updateRoom(room) { broadcast(room, roomState(room)); }
function leave(ws) {
  const room = ws.room;
  if (!room) return;
  const p = room.players.get(ws.playerId);
  if (p) {
    room.players.delete(ws.playerId);
    broadcast(room, {type:"notice", text:`${p.name} left the party.`});
  }
  if (room.players.size === 0) rooms.delete(room.code);
  else {
    if (room.hostId === ws.playerId) room.hostId = room.players.keys().next().value;
    room.started = false;
    updateRoom(room);
  }
  ws.room = null;
}
const server = http.createServer((req,res) => {
  let pathname = decodeURIComponent((req.url || "/").split("?")[0]);
  if (pathname === "/") pathname = "/index.html";
  const file = path.join(PUBLIC, pathname);
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    const ext = path.extname(file);
    const types = {".html":"text/html; charset=utf-8",".js":"text/javascript",".css":"text/css"};
    res.writeHead(200, {"Content-Type":types[ext] || "application/octet-stream"});
    res.end(data);
  });
});
const wss = new WebSocketServer({server});

wss.on("connection", ws => {
  ws.on("message", raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === "create") {
      if (ws.room) leave(ws);
      const code = code5();
      const id = Math.random().toString(36).slice(2,10);
      const player = {id, name:String(msg.name || "Player 1").slice(0,16), slot:0, x:260, y:270, ws};
      const room = {code, hostId:id, players:new Map([[id,player]]), started:false, scores:[0,0], possession:0};
      rooms.set(code, room); ws.room=room; ws.playerId=id;
      send(ws,{type:"joined",you:id,host:true}); updateRoom(room);
    }
    if (msg.type === "join") {
      if (ws.room) leave(ws);
      const room = rooms.get(String(msg.code || "").toUpperCase());
      if (!room) return send(ws,{type:"error",message:"Party code not found. Check the code and try again."});
      if (room.players.size >= 2) return send(ws,{type:"error",message:"This party is full. Each match is 1v1."});
      if (room.started) return send(ws,{type:"error",message:"That game has already started."});
      const id = Math.random().toString(36).slice(2,10);
      const player = {id, name:String(msg.name || "Player 2").slice(0,16), slot:1, x:430, y:270, ws};
      room.players.set(id,player); ws.room=room; ws.playerId=id;
      send(ws,{type:"joined",you:id,host:false}); updateRoom(room);
      broadcast(room,{type:"notice",text:`${player.name} joined the party.`});
    }
    if (!ws.room) return;
    const room = ws.room, player = room.players.get(ws.playerId);
    if (!player) return;
    if (msg.type === "start") {
      if (room.hostId !== player.id) return send(ws,{type:"error",message:"Only the party host can start."});
      if (room.players.size !== 2) return send(ws,{type:"error",message:"You need 2 players to start."});
      room.started=true; room.scores=[0,0]; room.possession=0;
      for (const p of room.players.values()) { p.x=p.slot===0?260:430; p.y=270; }
      broadcast(room,{type:"gameStart"}); updateRoom(room);
    }
    if (msg.type === "move" && room.started) {
      player.x = Math.max(55,Math.min(760,Number(msg.x)||player.x));
      player.y = Math.max(70,Math.min(470,Number(msg.y)||player.y));
    }
    if (msg.type === "shoot" && room.started) {
      if (room.possession !== player.slot) return;
      const d = Math.hypot(player.x-830, player.y-270);
      const other = [...room.players.values()].find(p=>p.slot!==player.slot);
      const contest = other ? Math.hypot(player.x-other.x,player.y-other.y) : 300;
      const charge = Math.max(0,Math.min(1,Number(msg.charge)||0));
      const green = charge >= .68 && charge <= .84;
      let chance = (green?.88:.22) + Math.max(0,1-d/600)*.13 - Math.max(0,145-contest)/230;
      chance = Math.max(.04,Math.min(.94,chance));
      const made = Math.random() < chance;
      const points = d > 205 ? 3 : 2;
      if (made) room.scores[player.slot] += points;
      else room.possession = 1-player.slot;
      const won = room.scores[player.slot] >= 11;
      broadcast(room,{type:"shotResult",shooter:player.slot,made,points:made?points:0,green,won,scores:room.scores,possession:room.possession});
      if (won) room.started=false;
    }
  });
  ws.on("close",()=>leave(ws));
});
setInterval(() => {
  for (const room of rooms.values()) if (room.started) {
    broadcast(room,{type:"tick",players:[...room.players.values()].map(p=>({id:p.id,slot:p.slot,x:p.x,y:p.y}))});
  }
},50);
server.listen(PORT,()=>console.log(`COURTSIDE Online listening on ${PORT}`));
