const path = require('path');
const fs = require('fs');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

app.use(express.static(__dirname));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/health', (req, res) => {
  res.status(200).send('OK');
});

// Optional single-file upload endpoint so one client can upload a packed bundle to the room
app.post('/api/upload-bundle', express.json({ limit: '5mb' }), (req, res) => {
  const { roomCode, filename, content } = req.body || {};
  if (!roomCode || !filename || typeof content !== 'string') {
    return res.status(400).json({ ok: false, error: 'Invalid bundle payload' });
  }
  const safeRoom = String(roomCode).toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'RBX-263';
  const safeName = path.basename(String(filename)).replace(/[^a-zA-Z0-9._-]/g, '_') || 'bundle.txt';
  const dir = path.join(__dirname, 'uploads', safeRoom);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, safeName);
  fs.writeFileSync(target, content, 'utf8');
  return res.json({ ok: true, roomCode: safeRoom, filename: safeName });
});

const rooms = new Map();

function getRoomState(roomCode) {
  if (!rooms.has(roomCode)) {
    rooms.set(roomCode, {
      code: roomCode,
      players: new Map(),
      customMapCode: null
    });
  }
  return rooms.get(roomCode);
}

io.on('connection', (socket) => {
  let currentRoomCode = null;

  socket.on('join_room', (payload = {}) => {
    const rawCode = String(payload.roomCode || 'RBX-263').trim().toUpperCase();
    const roomCode = rawCode.replace(/[^A-Z0-9_-]/g, '') || 'RBX-263';

    if (currentRoomCode && currentRoomCode !== roomCode) {
      socket.leave(currentRoomCode);
      const prevRoom = rooms.get(currentRoomCode);
      if (prevRoom) {
        prevRoom.players.delete(socket.id);
        io.to(currentRoomCode).emit('player_left', { id: socket.id });
      }
    }

    currentRoomCode = roomCode;
    socket.join(roomCode);

    const room = getRoomState(roomCode);
    const playerInfo = {
      id: socket.id,
      username: String(payload.username || 'بازیکن').slice(0, 16),
      colors: payload.colors || { head: '#facc15', torso: '#2563eb', arms: '#facc15', legs: '#16a34a' },
      x: Number(payload.x) || 0,
      y: Number(payload.y) || 2,
      z: Number(payload.z) || 0,
      rotY: Number(payload.rotY) || 0,
      grounded: payload.grounded !== false,
      hasWeapon: Boolean(payload.hasWeapon),
      hp: Number(payload.hp) || 100,
      coins: Number(payload.coins) || 0,
      mode: String(payload.mode || 'squid')
    };
    room.players.set(socket.id, playerInfo);

    const existingPlayers = Array.from(room.players.values()).filter((p) => p.id !== socket.id);
    socket.emit('room_joined', {
      roomCode,
      myId: socket.id,
      players: existingPlayers,
      customMapCode: room.customMapCode
    });

    socket.to(roomCode).emit('player_joined', playerInfo);
  });

  socket.on('player_state', (data = {}) => {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    if (!room) return;
    const existing = room.players.get(socket.id) || { id: socket.id };
    const updated = Object.assign(existing, {
      username: String(data.username || existing.username || 'بازیکن').slice(0, 16),
      colors: data.colors || existing.colors,
      x: Number(data.x) || 0,
      y: Number(data.y) || 2,
      z: Number(data.z) || 0,
      rotY: Number(data.rotY) || 0,
      grounded: data.grounded !== false,
      hasWeapon: Boolean(data.hasWeapon),
      hp: Number(data.hp) || 100,
      coins: Number(data.coins) || 0,
      mode: String(data.mode || existing.mode || 'squid')
    });
    room.players.set(socket.id, updated);
    socket.to(currentRoomCode).emit('player_state', updated);
  });

  socket.on('chat_msg', (data = {}) => {
    if (!currentRoomCode) return;
    const text = String(data.text || '').trim().slice(0, 80);
    if (!text) return;
    io.to(currentRoomCode).emit('chat_msg', {
      senderId: socket.id,
      senderName: String(data.senderName || 'بازیکن').slice(0, 16),
      text
    });
  });

  socket.on('hit_player', (data = {}) => {
    if (!currentRoomCode || !data.targetId) return;
    io.to(data.targetId).emit('take_hit', {
      attackerId: socket.id,
      dmg: Number(data.dmg) || 25
    });
  });

  socket.on('sync_c_map', (data = {}) => {
    if (!currentRoomCode || !data.code) return;
    const room = getRoomState(currentRoomCode);
    room.customMapCode = String(data.code).slice(0, 12000);
    socket.to(currentRoomCode).emit('sync_c_map', {
      code: room.customMapCode,
      senderName: String(data.senderName || 'دوست')
    });
  });

  socket.on('disconnect', () => {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    if (room) {
      room.players.delete(socket.id);
      io.to(currentRoomCode).emit('player_left', { id: socket.id });
      if (room.players.size === 0 && !room.customMapCode) {
        rooms.delete(currentRoomCode);
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`RobHub Render server running on port ${PORT}`);
});
