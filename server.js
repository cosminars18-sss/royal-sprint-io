const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const PORT = process.env.PORT || 3000;
const ARENA_RADIUS = 23.0;
const TICK_RATE = 20; // 20 updates per second

app.use(express.static(path.join(__dirname, 'public')));

const players = {};

function randomSpawn() {
  const angle = Math.random() * Math.PI * 2;
  const dist = 6 + Math.random() * (ARENA_RADIUS - 10);
  return { x: Math.cos(angle) * dist, z: Math.sin(angle) * dist };
}

function getTierFromKills(kills) {
  return Math.min(19, Math.floor(kills / 3)); // 3 kills per tier, 20 tiers total
}

function getLeaderboard() {
  return Object.values(players)
    .map(p => ({
      id: p.id,
      name: p.name,
      kills: p.kills,
      tier: p.tier,
      alive: p.alive
    }))
    .sort((a, b) => b.kills - a.kills || a.name.localeCompare(b.name))
    .slice(0, 10);
}

io.on('connection', (socket) => {
  console.log(`[+] Connected: ${socket.id}`);

  socket.on('join', (rawName) => {
    const cleanName = String(rawName || 'Knight').trim().slice(0, 14) || 'Knight';
    const spawn = randomSpawn();

    players[socket.id] = {
      id: socket.id,
      name: cleanName,
      x: spawn.x,
      z: spawn.z,
      rotY: 0,
      hp: 100,
      maxHp: 100,
      kills: 0,
      tier: 0,
      alive: true,
      isSprinting: false,
      isSwinging: false,
      swordPitch: 0,
      swordYaw: 0,
      swordSpeed: 0,
      lastUpdate: Date.now()
    };

    socket.emit('joined', {
      id: socket.id,
      player: players[socket.id],
      arenaRadius: ARENA_RADIUS
    });

    io.emit('leaderboard', getLeaderboard());
  });

  socket.on('state', (data) => {
    const p = players[socket.id];
    if (!p || !p.alive) return;

    const x = Number(data.x) || 0;
    const z = Number(data.z) || 0;
    const dist = Math.hypot(x, z);
    const maxR = ARENA_RADIUS - 0.8;
    if (dist > maxR) {
      p.x = (x / dist) * maxR;
      p.z = (z / dist) * maxR;
    } else {
      p.x = x;
      p.z = z;
    }

    p.rotY = Number(data.rotY) || 0;
    p.isSprinting = Boolean(data.isSprinting);
    p.isSwinging = Boolean(data.isSwinging);
    p.swordPitch = Number(data.swordPitch) || 0;
    p.swordYaw = Number(data.swordYaw) || 0;
    p.swordSpeed = Number(data.swordSpeed) || 0;
    p.lastUpdate = Date.now();
  });

  socket.on('hit', (payload) => {
    const attacker = players[socket.id];
    const target = players[payload?.targetId];
    if (!attacker || !target || !attacker.alive || !target.alive) return;

    const damage = Math.max(0, Math.min(100, Number(payload.damage) || 34));
    const dismemberPart = payload.part || 'torso';
    const hitDir = payload.hitDir || { x: 0, y: 1, z: 0 };

    target.hp = Math.max(0, target.hp - damage);

    io.emit('dismember', {
      attackerId: attacker.id,
      targetId: target.id,
      part: dismemberPart,
      hitDir,
      lethal: target.hp <= 0
    });

    if (target.hp <= 0) {
      target.alive = false;
      attacker.kills += 1;
      const nextTier = getTierFromKills(attacker.kills);
      const evolved = nextTier > attacker.tier;
      attacker.tier = nextTier;

      io.emit('kill', {
        killerId: attacker.id,
        killerName: attacker.name,
        victimId: target.id,
        victimName: target.name,
        killerKills: attacker.kills,
        killerTier: attacker.tier,
        evolved
      });

      io.emit('leaderboard', getLeaderboard());
    }
  });

  socket.on('respawn', () => {
    const p = players[socket.id];
    if (!p) return;
    const spawn = randomSpawn();
    p.x = spawn.x;
    p.z = spawn.z;
    p.hp = p.maxHp;
    p.kills = 0;
    p.tier = 0;
    p.alive = true;
    p.isSprinting = false;
    p.isSwinging = false;

    socket.emit('respawned', p);
    io.emit('leaderboard', getLeaderboard());
  });

  socket.on('disconnect', () => {
    console.log(`[-] Disconnected: ${socket.id}`);
    delete players[socket.id];
    io.emit('playerLeft', socket.id);
    io.emit('leaderboard', getLeaderboard());
  });
});

setInterval(() => {
  const snapshot = Object.values(players).map(p => ({
    id: p.id,
    name: p.name,
    x: +p.x.toFixed(2),
    z: +p.z.toFixed(2),
    rotY: +p.rotY.toFixed(2),
    hp: p.hp,
    kills: p.kills,
    tier: p.tier,
    alive: p.alive,
    isSprinting: p.isSprinting,
    isSwinging: p.isSwinging,
    swordPitch: +p.swordPitch.toFixed(2),
    swordYaw: +p.swordYaw.toFixed(2),
    swordSpeed: +p.swordSpeed.toFixed(1)
  }));
  io.emit('snapshot', snapshot);
}, 1000 / TICK_RATE);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Royal Sprint .io server running on port ${PORT}`);
});
