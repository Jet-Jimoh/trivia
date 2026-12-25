// Shared helpers for the Display and Controller pages.

const PLAYER_COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c'];
const ROUND_META = {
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
const ROUNDS = ['quickstarter', 'factOrFiction', 'grabBag', 'estimation', 'bucketSort', 'cluePyramid', 'sequentialScale', 'quickClick'];
const OPT_LABELS = ['A', 'B', 'C', 'D'];

function esc(s) {
  if (!s) return '';
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// The category list with a question count for each. With `interactive`, adds
// +/- buttons that call the page's own stepCategory / toggleCategory.
function categoryListHTML(state, interactive) {
  const step = (i, delta, disabled, label) => interactive
    ? `<button class="cat-step" ${disabled ? 'disabled' : ''} onclick="stepCategory(${i}, ${delta})" aria-label="${esc(label)}">${delta > 0 ? '+' : '−'}</button>`
    : '';

  const rows = state.categories.map((c, i) => `
    <div class="cat-row ${c.count > 0 ? 'cat-on' : 'cat-off'}">
      <div class="cat-name" ${interactive ? `onclick="toggleCategory(${i})"` : ''}>${esc(c.name)}</div>
      ${step(i, -1, c.count === 0, 'Fewer ' + c.name)}
      <span class="cat-count">${c.count}</span>
      ${step(i, 1, c.count >= c.max, 'More ' + c.name)}
    </div>`).join('');

  const allRow = interactive ? `
    <div class="cat-row cat-all">
      <div class="cat-name">All categories</div>
      ${step(null, -1, state.categories.every(c => c.count === 0), 'Fewer from every category')}
      <span class="cat-count"></span>
      ${step(null, 1, state.categories.every(c => c.count >= c.max), 'More from every category')}
    </div>` : '';

  const sizes = state.roundSizes;
  const total = sizes.reduce((a, b) => a + b, 0);
  const rounds = `${sizes.length} round${sizes.length === 1 ? '' : 's'}`;
  const summary = sizes.every(n => n === sizes[0])
    ? `${sizes[0]} per round × ${rounds} = ${total} question${total === 1 ? '' : 's'}`
    : `${total} questions across ${rounds}`;

  return `<div class="cat-list">${allRow}${rows}</div><div class="cat-summary">${summary}</div>`;
}

// Place in the standings (0 = first). Tied players share the same place.
function rankOf(player, players) {
  return players.filter(p => p.score > player.score).length;
}

// "Ann wins!", or "Ann & Bob tie!" when the top score is shared.
function winnerText(players) {
  const names = players.filter(p => rankOf(p, players) === 0).map(p => p.name);
  if (names.length === 1) return `${names[0]} wins!`;
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]} tie!`;
}

// Opens a WebSocket to this server, identifies as `role` ('display' | 'control'),
// calls onState(snapshot) on every server update, and auto-reconnects on drop.
function connect(role, onState, onError) {
  let ws;

  function open() {
    ws = new WebSocket(`ws://${location.host}`);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', role }));
    ws.onmessage = e => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'state') onState(msg.state);
      else if (msg.type === 'error' && onError) onError(msg.message);
    };
    ws.onclose = () => setTimeout(open, 1000);
  }
  open();

  return {
    send(type, payload) {
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, ...payload }));
    },
  };
}
