// Server-authoritative game engine — the Display and Controller pages share
// this single source of truth over WebSocket.

const PLAYER_COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c'];
const ROUNDS        = ['quickstarter', 'factOrFiction', 'grabBag', 'estimation', 'bucketSort', 'cluePyramid', 'sequentialScale', 'quickClick'];
const QUICK_CLICK_MS = 4000;
const QUICK_CLICK_CARDS = 5; // cards dealt per play, out of however many the question lists
const ROUND_META    = {
  quickstarter: {
    name: 'Quickstarter',
    desc: 'Each player privately picks an answer in turn. Once everyone has answered, the TV reveals who got it right.',
  },
  factOrFiction: {
    name: 'Fact or Fiction',
    desc: 'Each player privately decides Fact or Fiction in turn. Once everyone has answered, the TV reveals the truth.',
  },
  grabBag: {
    name: 'Grab Bag',
    desc: 'Players take turns picking tiles from the board. Correct picks earn points, wrong ones lock that player out.',
  },
  estimation: {
    name: 'Estimation',
    desc: 'Each player privately enters a number guess in turn. Exact guesses score 200, guesses within range score 100.',
  },
  bucketSort: {
    name: 'Bucket Sort',
    desc: 'Each player privately sorts all 6 items into the correct bucket in turn. 25 points per item sorted correctly.',
  },
  cluePyramid: {
    name: 'Clue Pyramid',
    desc: 'Each player privately reveals clues one at a time before answering in turn. Fewer clues revealed means more points if correct.',
  },
  sequentialScale: {
    name: 'Sequential Scale',
    desc: 'Each player privately arranges 5 items into the correct order in turn. 30 points per item placed in its correct spot.',
  },
  quickClick: {
    name: 'Quick Click',
    desc: 'Each player privately races through a stack of cards in turn, tapping Yes or No before a 4-second timer runs out. 30 points per correct card.',
  },
};

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Copy of a multiple-choice question with its options shuffled and `correct`
// remapped to match. Never mutates the question bank.
function shuffleOptions(q) {
  const order = shuffle(q.options.map((_, i) => i));
  return { ...q, options: order.map(i => q.options[i]), correct: order.indexOf(q.correct) };
}

// Deals one play's cards from a Quick Click question. The number of YES cards
// is itself random, so seeing some answers never gives away the rest.
function dealQuickClick(cards) {
  const yes = shuffle(cards.filter(c => c.correctButton === 'YES'));
  const no = shuffle(cards.filter(c => c.correctButton === 'NO'));
  const total = Math.min(QUICK_CLICK_CARDS, cards.length);
  const minYes = Math.max(0, total - no.length);
  const maxYes = Math.min(total, yes.length);
  const yesCount = minYes + Math.floor(Math.random() * (maxYes - minYes + 1));
  return shuffle([...yes.slice(0, yesCount), ...no.slice(0, total - yesCount)]);
}

function estPoints(guess, correctAnswer, range) {
  if (guess === null || guess === undefined) return 0;
  if (guess === correctAnswer) return 200;
  if (guess >= range[0] && guess <= range[1]) return 100;
  return 0;
}

// Item indices sorted ascending by value — position j holds the item index
// that truly belongs in position j.
function correctOrderFor(q) {
  return q.items.map((_, i) => i).sort((a, b) => q.items[a].value - q.items[b].value);
}

// `notify` is called when the game changes state on its own (i.e. a Quick
// Click timer expiring), so the caller can broadcast outside the normal
// client-message → action → broadcast flow every other round uses.
function createGame(questions, notify = () => {}, opts = {}) {
  const NORMALIZED = !!opts.normalizedScoring;

  // In normalized-scoring mode, every question is worth 1 point total —
  // round types with several independently-scored sub-answers (bucket
  // items, sequence positions, quick click cards, grab bag tiles) split
  // that 1 point evenly across `max`. Rounded to 4dp so repeated fractional
  // additions (e.g. 0.125 × 8) never accumulate float noise.
  function scaled(raw, max) {
    if (!NORMALIZED) return raw;
    return Math.round((raw / max) * 10000) / 10000;
  }

  let G = {
    phase: 'setup', // setup | round_select | category_select | round_intro | question | leaderboard | game_over
    players: [],    // [{name, score, color}]
    selectedRounds: [],
    categoryCounts: {}, // {category: questions to play from it in EACH round}
    deck: {},           // {round: [questions drawn for this game]}, built by beginGame
    roundIndex: -1,
    questionIndex: -1,
    ms: null,       // mode-specific state for the current question
  };

  // Every category in the bank, in the order it first appears.
  const CATEGORIES = [...new Set(ROUNDS.flatMap(r => questions[r].map(q => q.category)))];

  function currentRound() {
    return G.selectedRounds[G.roundIndex];
  }

  // ─── Setup / Round Select ─────────────────────────────────────────────────

  const HEX_COLOR = /^#[0-9a-f]{6}$/i;

  function setupPlayers(entries) {
    const players = (entries || [])
      .map(e => ({ name: ((e && e.name) || '').trim(), color: e && e.color }))
      .filter(e => e.name)
      .map((e, i) => ({
        name: e.name,
        score: 0,
        color: HEX_COLOR.test(e.color) ? e.color : PLAYER_COLORS[i % PLAYER_COLORS.length],
      }));
    if (players.length === 0) throw new Error('At least one player name is required');
    G.players = players;
    G.selectedRounds = [...ROUNDS];
    G.categoryCounts = Object.fromEntries(CATEGORIES.map(c => [c, 1]));
    G.phase = 'round_select';
  }

  function selectRounds(rounds) {
    if (G.phase !== 'round_select') throw new Error('Not in round select');
    const valid = rounds.filter(r => ROUNDS.includes(r));
    valid.sort((a, b) => ROUNDS.indexOf(a) - ROUNDS.indexOf(b));
    G.selectedRounds = valid;
  }

  function confirmRounds() {
    if (G.phase !== 'round_select') throw new Error('Not in round select');
    if (G.selectedRounds.length === 0) throw new Error('No rounds selected');
    G.phase = 'category_select';
    adjustCategory(null, 0); // re-clamp, in case the round choice changed what's available
  }

  function backToRounds() {
    if (G.phase !== 'category_select') throw new Error('Not in category select');
    G.phase = 'round_select';
  }

  // ─── Category Select ──────────────────────────────────────────────────────

  function available(round, category) {
    return questions[round].filter(q => q.category === category).length;
  }

  // Most questions any one selected round can offer from this category. A
  // round with fewer than the chosen count just plays all it has.
  function maxFor(category) {
    return Math.max(0, ...G.selectedRounds.map(r => available(r, category)));
  }

  // Changes are sent as +/- steps rather than absolute counts, so rapid taps
  // add up even if they outrun the state broadcasts. null = every category.
  function adjustCategory(category, delta) {
    if (G.phase !== 'category_select') throw new Error('Not in category select');
    if (category !== null && !CATEGORIES.includes(category)) throw new Error('Unknown category');
    if (!Number.isInteger(delta)) throw new Error('Invalid amount');
    (category === null ? CATEGORIES : [category]).forEach(c => {
      G.categoryCounts[c] = Math.min(maxFor(c), Math.max(0, G.categoryCounts[c] + delta));
    });
  }

  function plannedCount(round) {
    return CATEGORIES.reduce((sum, c) => sum + Math.min(G.categoryCounts[c], available(round, c)), 0);
  }

  // Random questions from each chosen category, with the categories mixed together.
  function drawQuestions(round) {
    return shuffle(CATEGORIES.flatMap(c =>
      shuffle(questions[round].filter(q => q.category === c)).slice(0, G.categoryCounts[c])));
  }

  function beginGame() {
    if (G.phase !== 'category_select') throw new Error('Not in category select');
    const playable = G.selectedRounds.filter(r => plannedCount(r) > 0);
    if (playable.length === 0) throw new Error('No questions selected');
    G.selectedRounds = playable;
    G.deck = Object.fromEntries(playable.map(r => [r, drawQuestions(r)]));
    G.roundIndex = 0;
    G.questionIndex = -1;
    advanceToNext();
  }

  // ─── Progression ────────────────────────────────────────────────────────

  function advanceToNext() {
    const pool = G.deck[currentRound()];
    G.questionIndex++;

    if (G.questionIndex >= pool.length) {
      G.phase = (G.roundIndex + 1 >= G.selectedRounds.length) ? 'game_over' : 'leaderboard';
      G.ms = null;
      return;
    }

    if (G.questionIndex === 0) {
      G.phase = 'round_intro';
      return;
    }

    G.phase = 'question';
    loadQuestion();
  }

  function beginRoundQuestions() {
    if (G.phase !== 'round_intro') throw new Error('Not in round intro');
    G.phase = 'question';
    loadQuestion();
  }

  function loadQuestion() {
    const round = currentRound();
    const q = G.deck[round][G.questionIndex];
    G.ms = null;

    if (round === 'grabBag') {
      initGB(q);
    } else if (round === 'quickClick') {
      initQC({ ...q, rounds: dealQuickClick(q.rounds) });
    } else {
      // Sequential Scale and Bucket Sort items are stored in a fixed authored
      // order — shuffle the copy players actually see, or the correct-answer
      // pattern would repeat identically every time the question is played.
      // Multiple-choice options get the same treatment. Fact or Fiction keeps
      // its fixed Fact/Fiction button order.
      let qForPlay = q;
      if (round === 'sequentialScale' || round === 'bucketSort') {
        qForPlay = { ...q, items: shuffle(q.items) };
      } else if (round === 'quickstarter' || round === 'cluePyramid') {
        qForPlay = shuffleOptions(q);
      }
      G.ms = { type: round, q: qForPlay, phase: 'collecting', turnIdx: 0, answers: G.players.map(() => undefined) };
      if (round === 'cluePyramid') G.ms.revealedCount = 1;
    }
  }

  function nextRound() {
    if (G.phase !== 'leaderboard') throw new Error('Not at leaderboard');
    G.roundIndex++;
    G.questionIndex = -1;
    advanceToNext();
  }

  function next() {
    if (G.phase !== 'question') throw new Error('Not in a question');
    const round = currentRound();
    if (round === 'grabBag') {
      const s = G.ms;
      if (!(s.done || s.foundCount >= s.totalCorrect)) throw new Error('Grab Bag round not finished');
    } else {
      if (G.ms.phase !== 'revealed') throw new Error('Answers not revealed yet');
    }
    advanceToNext();
  }

  // ─── Quickstarter / Fact or Fiction / Estimation / Bucket Sort / Clue Pyramid ──

  function parseAnswer(s, answer) {
    if (s.type === 'estimation') {
      return Number.isFinite(parseFloat(answer)) ? parseFloat(answer) : null;
    }
    if (s.type === 'bucketSort') {
      const items = s.q.items;
      if (!Array.isArray(answer) || answer.length !== items.length) {
        return items.map(() => null);
      }
      return answer.map(b => (Number.isInteger(b) ? b : null));
    }
    if (s.type === 'sequentialScale') {
      const items = s.q.items;
      if (!Array.isArray(answer) || answer.length !== items.length) {
        return items.map(() => null);
      }
      return answer.map(v => (Number.isInteger(v) ? v : null));
    }
    if (s.type === 'cluePyramid') {
      const choice = Number.isInteger(answer) ? answer : null;
      return { choice, points: s.q.clues[s.revealedCount - 1].points, cluesTaken: s.revealedCount };
    }
    return Number.isInteger(answer) ? answer : null;
  }

  function submitAnswer(answer) {
    if (G.phase !== 'question') throw new Error('Not in a question');
    const s = G.ms;
    if (!s || s.phase !== 'collecting') throw new Error('Not collecting answers');

    s.answers[s.turnIdx] = parseAnswer(s, answer);

    const nextIdx = s.answers.findIndex(a => a === undefined);
    if (nextIdx === -1) {
      s.phase = 'revealed';
      G.players.forEach((p, i) => {
        p.score += scoreFor(s, i);
      });
    } else {
      s.turnIdx = nextIdx;
      if (s.type === 'cluePyramid') s.revealedCount = 1;
    }
  }

  function revealClue() {
    if (G.phase !== 'question' || currentRound() !== 'cluePyramid') throw new Error('Not in a Clue Pyramid question');
    const s = G.ms;
    if (s.phase !== 'collecting') throw new Error('Not collecting answers');
    if (s.revealedCount < s.q.clues.length) s.revealedCount++;
  }

  function scoreFor(s, i) {
    const guess = s.answers[i];
    if (s.type === 'estimation') return scaled(estPoints(guess, s.q.correctAnswer, s.q.acceptableRange), 200);
    if (s.type === 'bucketSort') {
      const max = 25 * s.q.items.length;
      return s.q.items.reduce((sum, item, j) => sum + (guess[j] === item.bucketIndex ? scaled(25, max) : 0), 0);
    }
    if (s.type === 'sequentialScale') {
      const correctOrder = correctOrderFor(s.q);
      const max = 30 * s.q.items.length;
      return correctOrder.reduce((sum, itemIdx, pos) => sum + (guess[pos] === itemIdx ? scaled(30, max) : 0), 0);
    }
    if (s.type === 'cluePyramid') {
      const maxTier = Math.max(...s.q.clues.map(c => c.points));
      return guess.choice === s.q.correct ? scaled(guess.points, maxTier) : 0;
    }
    return guess === s.q.correct ? scaled(100, 100) : 0;
  }

  // ─── Grab Bag ───────────────────────────────────────────────────────────

  function initGB(q) {
    const board = shuffle(q.answers).map(a => ({
      text: a.text, correct: a.correct, selected: false, claimedBy: null,
    }));
    G.ms = {
      type: 'grabBag', q, board,
      // Rotate who picks first each Grab Bag question so the same player
      // doesn't always go first (and get first crack at every tile).
      turnIdx: G.questionIndex % G.players.length,
      locked: new Set(),
      foundCount: 0,
      totalCorrect: q.answers.filter(a => a.correct).length,
      done: false,
      revealed: false,
    };
    skipLockedGB();
  }

  function skipLockedGB() {
    const s = G.ms;
    const start = s.turnIdx;
    for (let i = 0; i < G.players.length; i++) {
      const idx = (start + i) % G.players.length;
      if (!s.locked.has(idx)) { s.turnIdx = idx; return; }
    }
    s.done = true;
  }

  function pickTile(tileIndex) {
    if (G.phase !== 'question' || currentRound() !== 'grabBag') throw new Error('Not in a Grab Bag question');
    const s = G.ms;
    if (s.done || !s.board[tileIndex] || s.board[tileIndex].selected) throw new Error('Invalid tile');

    const tile = s.board[tileIndex];
    tile.selected = true;
    tile.claimedBy = s.turnIdx;

    if (tile.correct) {
      G.players[s.turnIdx].score += scaled(50, 50 * s.totalCorrect);
      s.foundCount++;
      if (s.foundCount >= s.totalCorrect) { s.done = true; return; }
      s.turnIdx = (s.turnIdx + 1) % G.players.length;
    } else {
      s.locked.add(s.turnIdx);
      s.turnIdx = (s.turnIdx + 1) % G.players.length;
    }
    skipLockedGB();
  }

  function reveal() {
    if (G.phase !== 'question' || currentRound() !== 'grabBag') throw new Error('Not in a Grab Bag question');
    G.ms.revealed = true;
  }

  // ─── Quick Click ────────────────────────────────────────────────────────

  function initQC(q) {
    G.ms = {
      type: 'quickClick', q,
      phase: 'collecting',
      turnIdx: 0,
      cardIdx: 0,
      ready: false,          // has the current player tapped "Go!" yet (device passed, ready to start)
      currentResults: [],    // raw YES/NO/null answers built up during the current player's run
      answers: G.players.map(() => undefined), // completed answer arrays once a player finishes
      cardStartedAt: null,
      timer: null,
    };
    // No timer yet — the first card only starts once this player taps "Go!".
  }

  function quickClickReady() {
    if (G.phase !== 'question' || currentRound() !== 'quickClick') throw new Error('Not in a Quick Click question');
    const s = G.ms;
    if (s.phase !== 'collecting' || s.ready) throw new Error('Not waiting to start');
    s.ready = true;
    s.cardStartedAt = Date.now();
    scheduleQCTimeout();
  }

  function scheduleQCTimeout() {
    const s = G.ms;
    const turnAtSchedule = s.turnIdx;
    const cardAtSchedule = s.cardIdx;
    s.timer = setTimeout(() => {
      // Guard against a stale timer firing after reset/advance replaced state.
      if (G.ms !== s || s.turnIdx !== turnAtSchedule || s.cardIdx !== cardAtSchedule) return;
      quickClickAnswer(null); // timed out = auto-incorrect
      notify();
    }, QUICK_CLICK_MS);
  }

  function quickClickAnswer(answer) {
    if (G.phase !== 'question' || currentRound() !== 'quickClick') throw new Error('Not in a Quick Click question');
    const s = G.ms;
    if (s.phase !== 'collecting') throw new Error('Not collecting answers');
    if (!s.ready) throw new Error('Not ready yet');
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }

    s.currentResults.push(answer);
    s.cardIdx++;

    if (s.cardIdx >= s.q.rounds.length) {
      s.answers[s.turnIdx] = s.currentResults;
      const nextIdx = s.answers.findIndex(a => a === undefined);
      if (nextIdx === -1) {
        s.phase = 'revealed';
        G.players.forEach((p, i) => { p.score += scoreForQC(s, i); });
        return;
      }
      s.turnIdx = nextIdx;
      s.cardIdx = 0;
      s.currentResults = [];
      s.ready = false; // next player must tap "Go!" before their own timer starts
      return;
    }

    s.cardStartedAt = Date.now();
    scheduleQCTimeout();
  }

  function scoreForQC(s, i) {
    const max = 30 * s.q.rounds.length;
    return s.answers[i].reduce((sum, ans, j) => sum + (ans === s.q.rounds[j].correctButton ? scaled(30, max) : 0), 0);
  }

  // ─── Reset ──────────────────────────────────────────────────────────────

  function reset() {
    if (G.ms && G.ms.timer) clearTimeout(G.ms.timer);
    G = {
      phase: 'setup',
      players: [],
      selectedRounds: [],
      categoryCounts: {},
      deck: {},
      roundIndex: -1,
      questionIndex: -1,
      ms: null,
    };
  }

  // ─── Snapshot (privacy-filtered public state) ──────────────────────────────

  function snapshot(role) {
    const round = G.phase === 'question' || G.phase === 'round_intro' ? currentRound() : null;
    const base = {
      phase: G.phase,
      players: G.players.map(p => ({ name: p.name, score: p.score, color: p.color })),
      selectedRounds: G.selectedRounds,
      roundIndex: G.roundIndex,
      questionIndex: G.questionIndex,
      round,
      roundMeta: round ? ROUND_META[round] : null,
      totalInRound: round ? G.deck[round].length : null,
      // Question count for each entry in selectedRounds.
      roundSizes: G.phase === 'category_select' ? G.selectedRounds.map(plannedCount)
        : G.selectedRounds.map(r => (G.deck[r] ? G.deck[r].length : 0)),
      categories: G.phase === 'category_select'
        ? CATEGORIES.map(c => ({ name: c, count: G.categoryCounts[c], max: maxFor(c) }))
        : null,
      question: null,
      view: null,
    };

    if (G.phase !== 'question' || !G.ms) return base;

    const s = G.ms;

    if (s.type === 'grabBag') {
      base.question = { category: s.q.category, prompt: s.q.prompt };
      base.view = {
        type: 'grabBag',
        turnIdx: s.turnIdx,
        done: s.done,
        revealed: s.revealed,
        foundCount: s.foundCount,
        totalCorrect: s.totalCorrect,
        locked: [...s.locked],
        board: s.board.map(t => {
          const shown = t.selected || s.revealed;
          return {
            text: t.text,
            selected: t.selected,
            claimedBy: t.claimedBy,
            correct: shown ? t.correct : undefined,
          };
        }),
      };
      return base;
    }

    if (s.type === 'quickClick') {
      base.question = { category: s.q.category, prompt: s.q.prompt, totalCards: s.q.rounds.length };
      base.view = {
        type: 'quickClick',
        phase: s.phase,
        turnIdx: s.turnIdx,
        submitted: s.answers.map(a => a !== undefined),
        ready: s.ready,
      };
      if (role === 'control' && s.phase === 'collecting' && s.ready) {
        // Only the controller sees the live card — the display must not show
        // it, or the next player (who picks up the same controller) would
        // already know every card's answer before their own turn starts.
        base.view.cardIdx = s.cardIdx;
        base.view.card = s.q.rounds[s.cardIdx].item;
        base.view.cardStartedAt = s.cardStartedAt;
        base.view.timeLimitMs = QUICK_CLICK_MS;
        base.view.currentResults = s.currentResults;
      }
      if (s.phase === 'revealed') {
        base.view.answers = s.answers;
        base.view.points = G.players.map((_, i) => scoreForQC(s, i));
        base.view.cards = s.q.rounds.map(r => r.item);
        base.view.correctButtons = s.q.rounds.map(r => r.correctButton);
      }
      return base;
    }

    // quickstarter / factOrFiction / estimation / bucketSort / cluePyramid
    if (s.type === 'bucketSort') {
      base.question = {
        category: s.q.category,
        question: s.q.question,
        buckets: s.q.buckets,
        items: s.q.items.map(item => ({ text: item.text })),
      };
    } else if (s.type === 'cluePyramid') {
      base.question = {
        category: s.q.category,
        question: s.q.question,
        options: s.q.options,
        totalClues: s.q.clues.length,
      };
    } else if (s.type === 'sequentialScale') {
      base.question = {
        category: s.q.category,
        question: s.q.question,
        items: s.q.items.map(item => ({ text: item.text })),
      };
    } else {
      base.question = {
        category: s.q.category,
        question: s.q.question,
        options: s.type !== 'estimation' ? s.q.options : undefined,
      };
    }

    if (s.phase === 'collecting') {
      base.view = {
        type: s.type,
        phase: 'collecting',
        turnIdx: s.turnIdx,
        submitted: s.answers.map(a => a !== undefined),
      };
      if (s.type === 'cluePyramid' && role === 'control') {
        // Only the controller sees live clue progress — the display must not
        // leak clue text/points to the room, or a later player could answer
        // for full points having already overheard an earlier clue.
        base.view.cluesRevealed = s.q.clues.slice(0, s.revealedCount).map(c => c.text);
        base.view.currentPoints = scaled(s.q.clues[s.revealedCount - 1].points, Math.max(...s.q.clues.map(c => c.points)));
        base.view.canRevealMore = s.revealedCount < s.q.clues.length;
      }
    } else {
      base.view = {
        type: s.type,
        phase: 'revealed',
        answers: s.answers,
        points: G.players.map((_, i) => scoreFor(s, i)),
        correct: s.type === 'estimation'
          ? { correctAnswer: s.q.correctAnswer, acceptableRange: s.q.acceptableRange }
          : s.type === 'bucketSort'
          ? s.q.items.map(item => item.bucketIndex)
          : s.type === 'sequentialScale'
          ? correctOrderFor(s.q)
          : s.q.correct,
      };
    }

    return base;
  }

  return {
    setupPlayers, selectRounds, confirmRounds, backToRounds, adjustCategory, beginGame, beginRoundQuestions,
    submitAnswer, pickTile, reveal, revealClue, quickClickReady, quickClickAnswer, next, nextRound, reset,
    snapshot,
  };
}

module.exports = { createGame, ROUNDS, ROUND_META };
