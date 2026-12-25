const express = require('express');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const questions = require('./questions');
const { createGame } = require('./game');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/display', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'display.html')));
app.get('/control', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'control.html')));
app.get('/play', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'play.html')));
app.get('/quiz', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'quiz.html')));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, maxPayload: 64 * 1024 });

// ─── Rooms ────────────────────────────────────────────────────────────────────
//
// Every party game is a room with a short code. The host's controller creates
// it; the TV and players' phones join it by typing the code. Each solo quiz is
// a private room of its own, found again by an id its browser remembers.

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O, too easily misread
const MAX_PLAYERS = 12;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const rooms = new Map();   // code → room
const quizzes = new Map(); // quiz id → room

function newCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function createRoom({ quiz = false } = {}) {
  const room = {
    code: quiz ? null : newCode(),
    hostKey: crypto.randomUUID(), // proves a controller is this game's host
    clients: new Set(),
    multi: false,                 // host's choice: players answer on their own phones
    lobby: [],                    // phones that joined during setup: [{id, name, color}]
    playerIds: [],                // once started in multi mode: game player index → id ('host' = 0)
    lastActive: Date.now(),
  };
  // Quick Click timers fire on their own schedule, outside any client message,
  // so the engine calls back to broadcast those.
  room.game = createGame(questions, () => broadcast(room), quiz ? { normalizedScoring: true } : {});
  return room;
}

// Rooms nobody has been connected to for a while are dropped.
const IDLE_MS = 3 * 60 * 60 * 1000;
setInterval(() => {
  const cutoff = Date.now() - IDLE_MS;
  for (const map of [rooms, quizzes]) {
    for (const [key, room] of map) {
      if (room.clients.size === 0 && room.lastActive < cutoff) {
        room.game.reset(); // stops any running timers
        map.delete(key);
      }
    }
  }
}, 10 * 60 * 1000).unref();

function attach(ws, room) {
  if (ws.room && ws.room !== room) ws.room.clients.delete(ws);
  ws.room = room;
  room.clients.add(ws);
  room.lastActive = Date.now();
}

// Which private details this connection may see (see snapshot() in game.js).
function viewerFor(ws) {
  const room = ws.room;
  if (ws.role === 'quiz') return 'turn';
  if (ws.role === 'control') return room.playerIds.length ? 0 : 'turn';
  if (ws.role === 'player') {
    const idx = room.playerIds.indexOf(ws.playerId);
    return idx >= 0 ? idx : 'display';
  }
  return 'display';
}

function roomInfo(ws) {
  const room = ws.room;
  const me = ws.role === 'player' ? room.playerIds.indexOf(ws.playerId) : -1;
  return {
    code: room.code,
    multi: room.multi,
    lobby: room.lobby.map(p => ({ name: p.name, color: p.color })),
    me: ws.role === 'control' && room.playerIds.length ? 0 : (me >= 0 ? me : null),
    joined: ws.role === 'player' && room.lobby.some(p => p.id === ws.playerId),
  };
}

function sendState(ws) {
  if (ws.readyState !== ws.OPEN || !ws.room) return;
  const state = ws.room.game.snapshot(viewerFor(ws));
  state.room = roomInfo(ws);
  ws.send(JSON.stringify({ type: 'state', state }));
}

function broadcast(room) {
  room.clients.forEach(sendState);
}

function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

// ─── Messages ─────────────────────────────────────────────────────────────────

function hello(ws, msg) {
  ws.role = ['control', 'display', 'player', 'quiz'].includes(msg.role) ? msg.role : 'display';
  const code = typeof msg.code === 'string' ? msg.code.toUpperCase() : '';

  if (ws.role === 'quiz') {
    const id = typeof msg.quizId === 'string' && msg.quizId.length <= 64 ? msg.quizId : crypto.randomUUID();
    if (!quizzes.has(id)) quizzes.set(id, createRoom({ quiz: true }));
    attach(ws, quizzes.get(id));
    return sendState(ws);
  }

  if (ws.role === 'control') {
    // Rejoin as host with the key from the earlier visit; otherwise start a new game.
    let room = rooms.get(code);
    if (!room || room.hostKey !== msg.hostKey) {
      room = createRoom();
      rooms.set(room.code, room);
    }
    attach(ws, room);
    send(ws, { type: 'room', code: room.code, hostKey: room.hostKey });
    return sendState(ws);
  }

  if (ws.role === 'player') {
    ws.playerId = typeof msg.playerId === 'string' ? msg.playerId.slice(0, 64) : null;
    const room = rooms.get(code);
    const known = room && ws.playerId &&
      (room.lobby.some(p => p.id === ws.playerId) || room.playerIds.includes(ws.playerId));
    if (!known) return send(ws, { type: 'notJoined' });
    attach(ws, room);
    return sendState(ws);
  }

  // display
  const room = rooms.get(code);
  if (!room) return send(ws, { type: 'noRoom', message: code ? `No game with the code ${code}` : '' });
  attach(ws, room);
  sendState(ws);
}

function join(ws, msg) {
  const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
  const room = rooms.get(code);
  if (!room) throw new Error(`No game with the code ${code || '(blank)'}`);
  const playerId = typeof msg.playerId === 'string' ? msg.playerId.slice(0, 64) : '';
  const name = typeof msg.name === 'string' ? msg.name.trim().slice(0, 20) : '';
  if (!playerId) throw new Error('Missing player id');
  if (!name) throw new Error('Enter your name');

  const existing = room.lobby.find(p => p.id === playerId);
  if (!existing) {
    if (!room.multi) throw new Error('This game is pass-and-play — the host has not turned on phones');
    if (room.game.snapshot('display').phase !== 'setup') throw new Error('This game has already started');
    if (room.lobby.length >= MAX_PLAYERS - 1) throw new Error('This game is full');
  }
  const color = HEX_COLOR.test(msg.color) ? msg.color : '#3498db';
  if (existing) Object.assign(existing, { name, color });
  else room.lobby.push({ id: playerId, name, color });

  ws.role = 'player';
  ws.playerId = playerId;
  attach(ws, room);
}

// Moves only the host may make.
const hostActions = {
  setMulti: (room, msg) => {
    if (room.game.snapshot('display').phase !== 'setup') throw new Error('Choose this before the game starts');
    room.multi = !!msg.on;
    if (!room.multi) room.lobby = []; // their phones go back to the join screen
  },
  kick: (room, msg) => {
    if (room.game.snapshot('display').phase !== 'setup') throw new Error('Players can only be removed before the game starts');
    room.lobby.splice(msg.index, 1);
  },
  setupPlayers: (room, msg) => {
    if (room.multi) {
      // The host plays too, as player 0, alongside everyone who joined.
      const host = msg.host || {};
      if (!host.name || !host.name.trim()) throw new Error('Enter your name');
      room.game.setupPlayers([host, ...room.lobby], true);
      room.playerIds = ['host', ...room.lobby.map(p => p.id)];
    } else {
      room.game.setupPlayers(msg.players, false);
      room.playerIds = [];
    }
  },
  selectRounds: (room, msg) => room.game.selectRounds(msg.rounds),
  confirmRounds: room => room.game.confirmRounds(),
  backToRounds: room => room.game.backToRounds(),
  adjustCategory: (room, msg) => room.game.adjustCategory(msg.category, msg.delta),
  beginGame: room => room.game.beginGame(),
  beginRoundQuestions: room => room.game.beginRoundQuestions(),
  reveal: room => room.game.reveal(),
  next: room => room.game.next(),
  nextRound: room => room.game.nextRound(),
  skipWaiting: room => room.game.skipWaiting(),
  reset: room => {
    room.game.reset();
    room.playerIds = []; // phones stay in the lobby for the next game
  },
};

// Answers, made by the host (pass-and-play, or as player 0) or by a player's phone.
const answerActions = {
  submitAnswer: (g, msg, p) => g.submitAnswer(msg.answer, p),
  pickTile: (g, msg, p) => g.pickTile(msg.tileIndex, p),
  revealClue: (g, _msg, p) => g.revealClue(p),
  quickClickReady: (g, _msg, p) => g.quickClickReady(p),
  quickClickAnswer: (g, msg, p) => g.quickClickAnswer(msg.answer, p),
};

function handle(ws, msg) {
  if (msg.type === 'hello') return hello(ws, msg);
  if (msg.type === 'join') {
    join(ws, msg);
    return broadcast(ws.room);
  }

  const room = ws.room;
  if (!room) throw new Error('Not connected to a game');
  room.lastActive = Date.now();

  const isHost = ws.role === 'control' || ws.role === 'quiz';
  if (hostActions[msg.type]) {
    if (!isHost) throw new Error('Only the host can do that');
    hostActions[msg.type](room, msg);
  } else if (answerActions[msg.type]) {
    const viewer = viewerFor(ws);
    if (!isHost && !Number.isInteger(viewer)) throw new Error('You are not a player in this game');
    answerActions[msg.type](room.game, msg, Number.isInteger(viewer) ? viewer : undefined);
  } else {
    return;
  }
  broadcast(room);
}

wss.on('connection', ws => {
  ws.role = null;
  ws.room = null;
  // Without a listener, a corrupt frame from one client would crash the server.
  ws.on('error', err => console.warn('Client connection error:', err.message));
  ws.on('close', () => { if (ws.room) ws.room.clients.delete(ws); });

  ws.on('message', raw => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    // Valid JSON can still be null or a bare value, which has no `type`.
    if (!msg || typeof msg !== 'object') return;

    try {
      handle(ws, msg);
    } catch (err) {
      send(ws, { type: 'error', message: err.message });
    }
  });
});

// Hosting services pick the port and pass it in; 3000 when run locally.
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Trivia! → http://localhost:${PORT}`);
  console.log(`  Host a game → http://localhost:${PORT}/control`);
  console.log(`  TV display  → http://localhost:${PORT}/display`);
  console.log(`  Join (phone)→ http://localhost:${PORT}/play`);
  console.log(`  Solo quiz   → http://localhost:${PORT}/quiz`);
});
