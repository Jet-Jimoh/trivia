const express = require('express');
const path = require('path');
const http = require('http');
const { WebSocketServer } = require('ws');
const questions = require('./questions');
const { createGame } = require('./game');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/display', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'display.html')));
app.get('/control', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'control.html')));
app.get('/quiz', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'quiz.html')));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });
// Quick Click's per-card timers fire on their own schedule, outside any
// client message — `notify` lets the engine trigger a broadcast for those.
// The party game and the solo quiz are two fully independent instances, each
// with its own `notify` closure, so a quiz-game timeout can never misroute
// into the party game's broadcast (or vice versa).
const game = createGame(questions, () => broadcast());
const quizGame = createGame(questions, () => broadcastQuiz(), { normalizedScoring: true });

function broadcast() {
  // Snapshots differ per role (e.g. Clue Pyramid hides live clue progress
  // from the display), so each role gets its own serialized payload.
  const payloads = {
    control: JSON.stringify({ type: 'state', state: game.snapshot('control') }),
    display: JSON.stringify({ type: 'state', state: game.snapshot('display') }),
  };
  wss.clients.forEach(client => {
    if (client.readyState === client.OPEN && payloads[client.role]) client.send(payloads[client.role]);
  });
}

function broadcastQuiz() {
  // Quiz is one player on one device, so it reuses the 'control' snapshot's
  // full visibility (live Quick Click card, in-progress Clue Pyramid text) —
  // there's no second device to hide anything from.
  const payload = JSON.stringify({ type: 'state', state: quizGame.snapshot('control') });
  wss.clients.forEach(client => {
    if (client.readyState === client.OPEN && client.role === 'quiz') client.send(payload);
  });
}

function buildActions(g) {
  return {
    setupPlayers: msg => g.setupPlayers(msg.players),
    selectRounds: msg => g.selectRounds(msg.rounds),
    confirmRounds: () => g.confirmRounds(),
    backToRounds: () => g.backToRounds(),
    adjustCategory: msg => g.adjustCategory(msg.category, msg.delta),
    beginGame: () => g.beginGame(),
    beginRoundQuestions: () => g.beginRoundQuestions(),
    submitAnswer: msg => g.submitAnswer(msg.answer),
    pickTile: msg => g.pickTile(msg.tileIndex),
    reveal: () => g.reveal(),
    revealClue: () => g.revealClue(),
    quickClickReady: () => g.quickClickReady(),
    quickClickAnswer: msg => g.quickClickAnswer(msg.answer),
    next: () => g.next(),
    nextRound: () => g.nextRound(),
    reset: () => g.reset(),
  };
}
const mainActions = buildActions(game);
const quizActions = buildActions(quizGame);

wss.on('connection', ws => {
  ws.role = null;
  // Without a listener, a corrupt frame from one client would crash the server.
  ws.on('error', err => console.warn('Client connection error:', err.message));

  ws.on('message', raw => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    // Valid JSON can still be null or a bare value, which has no `type`.
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'hello') {
      ws.role = msg.role === 'display' ? 'display' : msg.role === 'quiz' ? 'quiz' : 'control';
      const snapshotRole = ws.role === 'quiz' ? 'control' : ws.role;
      const g = ws.role === 'quiz' ? quizGame : game;
      ws.send(JSON.stringify({ type: 'state', state: g.snapshot(snapshotRole) }));
      return;
    }

    const isQuiz = ws.role === 'quiz';
    const action = (isQuiz ? quizActions : mainActions)[msg.type];
    if (!action) return;

    if (ws.role !== 'control' && ws.role !== 'quiz') {
      ws.send(JSON.stringify({ type: 'error', message: 'Only the controller can do that' }));
      return;
    }

    try {
      action(msg);
      isQuiz ? broadcastQuiz() : broadcast();
    } catch (err) {
      ws.send(JSON.stringify({ type: 'error', message: err.message }));
    }
  });
});

const PORT = 3000;
server.listen(PORT, () => {
  console.log(`Trivia! → http://localhost:${PORT}`);
  console.log(`  Display   → http://localhost:${PORT}/display`);
  console.log(`  Controller→ http://localhost:${PORT}/control`);
  console.log(`  Quiz      → http://localhost:${PORT}/quiz`);
});
