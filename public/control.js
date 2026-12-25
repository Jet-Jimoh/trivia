// Controller — the full control surface: player setup, round selection,
// and every player's private answer entry. This is the only page that
// sends mutating messages to the server.

const root = document.getElementById('app');
let STATE = null;
let bsPlacement = null; // this turn's in-progress bucket assignments (index into buckets, or null = unsorted)
let bsTurnKey = null;   // which bucketSort turn bsPlacement belongs to
let bsDragIdx = null;   // item index currently being dragged
let bsSelected = null;  // item index tapped and waiting for a bucket tap (touch-friendly alternative to dragging)
let seqOrder = null;    // this turn's in-progress item order (array of item indices, tap order)
let seqTurnKey = null;  // which sequentialScale turn seqOrder belongs to

const PASS_SCREEN_MS = 2000;
let passGateKey = null;   // identifies the turn currently being gated behind the "pass the device" screen
let passGateTimer = null; // pending timeout that clears the gate and re-renders the real entry UI

let setupPlayers = [{ name: '', color: PLAYER_COLORS[0] }]; // in-progress setup screen entries
let lastPhase = null; // tracks phase transitions so we only reset setupPlayers on entering 'setup'

const conn = connect('control', onStateUpdate, showToast);

function onStateUpdate(state) {
  if (state.phase === 'setup' && lastPhase !== 'setup') setupPlayers = [{ name: '', color: PLAYER_COLORS[0] }];
  lastPhase = state.phase;
  STATE = state;

  const collectingBS = state.phase === 'question' && state.view
    && state.view.type === 'bucketSort' && state.view.phase === 'collecting';
  const bsKey = collectingBS ? `${state.questionIndex}:${state.view.turnIdx}` : null;
  if (bsKey !== bsTurnKey) {
    bsTurnKey = bsKey;
    bsSelected = null;
    bsPlacement = collectingBS ? state.question.items.map(() => null) : null;
  }

  const collectingSeq = state.phase === 'question' && state.view
    && state.view.type === 'sequentialScale' && state.view.phase === 'collecting';
  const seqKey = collectingSeq ? `${state.questionIndex}:${state.view.turnIdx}` : null;
  if (seqKey !== seqTurnKey) {
    seqTurnKey = seqKey;
    seqOrder = collectingSeq ? [] : null;
  }

  render();
}

function send(type, payload) { conn.send(type, payload || {}); }

function showToast(message) {
  const t = document.createElement('div');
  t.className = 'ctrl-toast';
  t.textContent = message;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2500);
}

function showConfirmModal({ title, message, confirmLabel, onConfirm }) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-box">
      <div class="modal-title">${esc(title)}</div>
      <div class="modal-message">${esc(message)}</div>
      <div class="modal-actions">
        <button class="btn-skip">Cancel</button>
        <button class="btn-reset modal-confirm-btn">${esc(confirmLabel)}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  overlay.querySelector('.btn-skip').onclick = close;
  overlay.querySelector('.modal-confirm-btn').onclick = () => { close(); onConfirm(); };
}

function confirmReset() {
  showConfirmModal({
    title: 'Reset the game?',
    message: 'This will clear all players and scores.',
    confirmLabel: 'Reset',
    onConfirm: () => send('reset'),
  });
}

function clearPassGate() {
  passGateKey = null;
  if (passGateTimer) { clearTimeout(passGateTimer); passGateTimer = null; }
}

function render() {
  if (!STATE) {
    clearPassGate();
    root.innerHTML = '<div class="full-center"><div class="waiting-dots"><span></span><span></span><span></span></div></div>';
    return;
  }
  if (STATE.phase !== 'question') clearPassGate();
  switch (STATE.phase) {
    case 'setup':        renderSetup();       break;
    case 'round_select': renderRoundSelect(); break;
    case 'category_select': renderCategorySelect(); break;
    case 'round_intro':  renderRoundIntro();  break;
    case 'question':     renderQuestion();    break;
    case 'leaderboard':  renderLeaderboard(false); break;
    case 'game_over':    renderLeaderboard(true);  break;
  }
}

// ─── Setup ────────────────────────────────────────────────────────────────────

function renderSetup() {
  root.innerHTML = `
    <div class="full-center">
      <div class="game-title">Trivia!</div>
      <div class="setup-card">
        <h2>Enter Players</h2>
        ${setupPlayers.map((p, i) => `
          <div class="player-input-row">
            <input id="c${i}" class="color-dot" type="color" value="${esc(p.color)}" aria-label="Player color"
              oninput="setupPlayers[${i}].color = this.value">
            <input id="p${i}" class="name-input" type="text" placeholder="Player ${i+1}" maxlength="20" value="${esc(p.name)}"
              onkeydown="if(event.key==='Enter') ${i === setupPlayers.length - 1 ? 'addPlayerSlot()' : `document.getElementById('p${i+1}')?.focus()`}">
            ${setupPlayers.length > 1
              ? `<button type="button" class="btn-remove-player" onclick="removePlayerSlot(${i})" aria-label="Remove player">&times;</button>`
              : ''}
          </div>`).join('')}
        <button type="button" class="btn-add-player" onclick="addPlayerSlot()">+ Add Player</button>
        <button class="btn-primary" onclick="submitSetup()">Start Game</button>
      </div>
    </div>`;
  document.getElementById('p0')?.focus();
}

function syncSetupPlayers() {
  for (let i = 0; i < setupPlayers.length; i++) {
    const nameEl = document.getElementById(`p${i}`);
    if (nameEl) setupPlayers[i].name = nameEl.value;
    const colorEl = document.getElementById(`c${i}`);
    if (colorEl) setupPlayers[i].color = colorEl.value;
  }
}

function addPlayerSlot() {
  syncSetupPlayers();
  setupPlayers.push({ name: '', color: PLAYER_COLORS[setupPlayers.length % PLAYER_COLORS.length] });
  renderSetup();
  document.getElementById(`p${setupPlayers.length - 1}`)?.focus();
}

function removePlayerSlot(i) {
  syncSetupPlayers();
  if (setupPlayers.length <= 1) return;
  setupPlayers.splice(i, 1);
  renderSetup();
}

function submitSetup() {
  syncSetupPlayers();
  const players = setupPlayers
    .map(p => ({ name: p.name.trim(), color: p.color }))
    .filter(p => p.name);
  if (players.length === 0) return;
  send('setupPlayers', { players });
}

// ─── Round Select ─────────────────────────────────────────────────────────────

function renderRoundSelect() {
  const card = key => {
    const meta = ROUND_META[key];
    const on = STATE.selectedRounds.includes(key);
    return `<div class="rs-card ${on ? 'rs-on' : 'rs-off'}" onclick="toggleRound('${key}')">
      <div class="rs-check">${on ? '✓' : ''}</div>
      <div class="rs-info">
        <div class="rs-name">${meta.name}</div>
        <div class="rs-desc">${meta.desc}</div>
      </div>
    </div>`;
  };

  const half = Math.ceil(ROUNDS.length / 2);
  const colA = ROUNDS.slice(0, half);
  const colB = ROUNDS.slice(half);
  const canStart = STATE.selectedRounds.length > 0;

  root.innerHTML = `
    <div class="full-center">
      <div class="game-title" style="font-size:clamp(1.5rem,4vw,2.5rem)">Choosing Rounds…</div>
      <div class="disp-rs-columns">
        <div class="rs-list disp-rs-col">${colA.map(card).join('')}</div>
        <div class="rs-list disp-rs-col">${colB.map(card).join('')}</div>
      </div>
      <button class="btn-primary" ${canStart ? '' : 'disabled'} onclick="send('confirmRounds')">
        Next: Choose Categories →
      </button>
      <button class="btn-skip" onclick="send('reset')">← Back</button>
    </div>`;
}

function toggleRound(key) {
  const rounds = STATE.selectedRounds.includes(key)
    ? STATE.selectedRounds.filter(r => r !== key)
    : [...STATE.selectedRounds, key];
  send('selectRounds', { rounds });
}

// ─── Category Select ──────────────────────────────────────────────────────────

function renderCategorySelect() {
  const total = STATE.roundSizes.reduce((a, b) => a + b, 0);
  root.innerHTML = `
    <div class="full-center">
      <div class="game-title" style="font-size:clamp(1.5rem,4vw,2.5rem)">Choosing Categories…</div>
      <div class="disp-hint">How many questions from each category, per round?</div>
      ${categoryListHTML(STATE, true)}
      <button class="btn-primary" ${total > 0 ? '' : 'disabled'} onclick="send('beginGame')">
        Play ${total} Question${total !== 1 ? 's' : ''} →
      </button>
      <button class="btn-skip" onclick="send('backToRounds')">← Back</button>
    </div>`;
}

function stepCategory(i, delta) {
  send('adjustCategory', { category: i === null ? null : STATE.categories[i].name, delta });
}

// Tapping a category's name switches it off, or back on with one question.
function toggleCategory(i) {
  const { count } = STATE.categories[i];
  stepCategory(i, count > 0 ? -count : 1);
}

// ─── Round Intro ──────────────────────────────────────────────────────────────

function renderRoundIntro() {
  const meta = STATE.roundMeta;
  root.innerHTML = `
    <div class="full-center">
      <div class="round-badge">Round ${STATE.roundIndex + 1} of ${STATE.selectedRounds.length}</div>
      <div class="round-name">${meta.name}</div>
      <div class="round-desc">${meta.desc}</div>
      <button class="btn-primary" onclick="send('beginRoundQuestions')">Begin</button>
    </div>`;
}

// ─── Question dispatch ────────────────────────────────────────────────────────

function renderQuestion() {
  const v = STATE.view;

  // Whichever player privately owns the current turn (null once the round has
  // no single owner — e.g. Grab Bag after all correct tiles are found, or the
  // shared "revealed" screen). Gate entry behind a "pass the device" screen
  // whenever this changes, so the outgoing player can't answer for the next.
  const turnPlayerIdx = STATE.round === 'grabBag'
    ? (v && !v.done ? v.turnIdx : null)
    : (v && v.phase === 'collecting' ? v.turnIdx : null);

  if (turnPlayerIdx !== null) {
    const key = `${STATE.round}:${STATE.questionIndex}:${turnPlayerIdx}`;
    if (key !== passGateKey) {
      passGateKey = key;
      if (passGateTimer) clearTimeout(passGateTimer);
      passGateTimer = setTimeout(() => { passGateTimer = null; render(); }, PASS_SCREEN_MS);
    }
    if (passGateTimer) { renderPassScreen(turnPlayerIdx); return; }
  } else {
    clearPassGate();
  }

  if (STATE.round === 'grabBag') { renderGB(); return; }
  if (v.phase === 'revealed') { renderRevealed(); return; }
  if (v.type === 'estimation') { renderESTEntry(v); return; }
  if (v.type === 'bucketSort') { renderBSEntry(v); return; }
  if (v.type === 'cluePyramid') { renderClueEntry(v); return; }
  if (v.type === 'sequentialScale') { renderSeqEntry(v); return; }
  if (v.type === 'quickClick') { renderQCEntry(v); return; }
  renderChoiceEntry(v);
}

function renderPassScreen(playerIdx) {
  const p = STATE.players[playerIdx];
  root.innerHTML = `
    <div class="full-center pass-screen">
      <div class="pass-icon">📱</div>
      <div class="pass-label">Pass the device to</div>
      <div class="pass-name" style="color:${p.color}">
        <span class="p-dot" style="background:${p.color}"></span>
        ${esc(p.name)}
      </div>
    </div>`;
}

function renderChoiceEntry(v) {
  const q = STATE.question;
  const isQS = v.type === 'quickstarter';
  const opts = q.options.map((text, i) => `
    <button class="ctrl-opt" onclick="submitChoice(${i})">
      ${isQS ? `<span class="opt-label">${OPT_LABELS[i]}</span>` : ''}
      ${esc(text)}
    </button>`).join('');

  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="ctrl-turn-banner" style="border-color:${STATE.players[v.turnIdx].color}">
        <span class="p-dot" style="background:${STATE.players[v.turnIdx].color}"></span>
        ${esc(STATE.players[v.turnIdx].name)}'s turn
      </div>
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="${isQS ? 'ctrl-opts-4' : 'ctrl-opts-2'}">${opts}</div>
      ${scoreBarHTML()}
    </div>`;
}

function submitChoice(i) {
  send('submitAnswer', { answer: i });
}

function renderESTEntry(v) {
  const q = STATE.question;
  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="ctrl-turn-banner" style="border-color:${STATE.players[v.turnIdx].color}">
        <span class="p-dot" style="background:${STATE.players[v.turnIdx].color}"></span>
        ${esc(STATE.players[v.turnIdx].name)}'s turn
      </div>
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="action-area">
        <input type="number" id="est-guess" class="est-input ctrl-est-input" placeholder="Your guess"
          onkeydown="if(event.key==='Enter') submitEstimate()">
        <button class="btn-primary" onclick="submitEstimate()">Submit Guess</button>
      </div>
      ${scoreBarHTML()}
    </div>`;
  document.getElementById('est-guess')?.focus();
}

function submitEstimate() {
  const raw = document.getElementById('est-guess')?.value;
  send('submitAnswer', { answer: raw === '' ? null : raw });
}

function renderBSEntry(v) {
  const q = STATE.question;

  const itemChip = j => `<div class="ctrl-bs-item ${bsSelected === j ? 'selected' : ''}" draggable="true"
    onclick="bsTapItem(event, ${j})" ondragstart="bsDragStart(event, ${j})">${esc(q.items[j].text)}</div>`;

  const trayItems = q.items.map((_, j) => j).filter(j => bsPlacement[j] === null);
  const trayHTML = trayItems.length
    ? trayItems.map(itemChip).join('')
    : '<div class="ctrl-bs-tray-empty">All items sorted</div>';

  const bucketsHTML = q.buckets.map((name, bIdx) => {
    const itemsHere = q.items.map((_, j) => j).filter(j => bsPlacement[j] === bIdx);
    return `<div class="ctrl-bs-bucket ${bsSelected !== null ? 'targetable' : ''}" onclick="bsTapZone(${bIdx})" ondragover="event.preventDefault()" ondrop="bsDrop(event, ${bIdx})">
      <div class="ctrl-bs-bucket-name">${esc(name)}</div>
      <div class="ctrl-bs-bucket-items">${itemsHere.map(itemChip).join('')}</div>
    </div>`;
  }).join('');

  const allPlaced = bsPlacement.every(b => b !== null);

  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="ctrl-turn-banner" style="border-color:${STATE.players[v.turnIdx].color}">
        <span class="p-dot" style="background:${STATE.players[v.turnIdx].color}"></span>
        ${esc(STATE.players[v.turnIdx].name)}'s turn
      </div>
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="ctrl-bs-hint">${bsSelected === null ? 'Tap an item, then tap a bucket (or drag it)' : 'Now tap a bucket'}</div>
      <div class="ctrl-bs-tray" onclick="bsTapZone(null)" ondragover="event.preventDefault()" ondrop="bsDrop(event, null)">${trayHTML}</div>
      <div class="ctrl-bs-buckets">${bucketsHTML}</div>
      <button class="btn-primary" ${allPlaced ? '' : 'disabled'} onclick="submitBucketSort()">Submit</button>
      ${scoreBarHTML()}
    </div>`;
}

function bsTapItem(e, itemIdx) {
  // With another item selected, tapping an already-placed item counts as
  // tapping the bucket it sits in, so let the click bubble to bsTapZone.
  if (bsSelected !== null && bsSelected !== itemIdx && bsPlacement[itemIdx] !== null) return;
  e.stopPropagation();
  bsSelected = bsSelected === itemIdx ? null : itemIdx;
  render();
}

function bsTapZone(bucketIdx) {
  if (bsSelected === null) return;
  bsPlacement[bsSelected] = bucketIdx;
  bsSelected = null;
  render();
}

function bsDragStart(e, itemIdx) {
  bsDragIdx = itemIdx;
  e.dataTransfer.effectAllowed = 'move';
}

function bsDrop(e, bucketIdx) {
  e.preventDefault();
  if (bsDragIdx === null) return;
  bsPlacement[bsDragIdx] = bucketIdx;
  bsDragIdx = null;
  bsSelected = null;
  render();
}

function submitBucketSort() {
  if (!bsPlacement.every(b => b !== null)) return;
  send('submitAnswer', { answer: bsPlacement });
}

function renderClueEntry(v) {
  const q = STATE.question;
  const cluesHTML = v.cluesRevealed.map((text, i) => `
    <div class="ctrl-clue-item">
      <span class="ctrl-clue-num">${i + 1}</span>
      ${esc(text)}
    </div>`).join('');

  const opts = q.options.map((text, i) => `
    <button class="ctrl-opt" onclick="submitClueAnswer(${i})">
      <span class="opt-label">${OPT_LABELS[i]}</span>
      ${esc(text)}
    </button>`).join('');

  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="ctrl-turn-banner" style="border-color:${STATE.players[v.turnIdx].color}">
        <span class="p-dot" style="background:${STATE.players[v.turnIdx].color}"></span>
        ${esc(STATE.players[v.turnIdx].name)}'s turn
      </div>
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="ctrl-clue-list">${cluesHTML}</div>
      <div class="ctrl-clue-points">Answer now for <strong>${v.currentPoints}</strong> points</div>
      ${v.canRevealMore ? `<button class="btn-skip" onclick="send('revealClue')">Reveal next clue →</button>` : ''}
      <div class="ctrl-opts-4">${opts}</div>
      ${scoreBarHTML()}
    </div>`;
}

function submitClueAnswer(i) {
  send('submitAnswer', { answer: i });
}

function renderSeqEntry(v) {
  const q = STATE.question;

  const poolHTML = q.items
    .map((_, j) => j)
    .filter(j => !seqOrder.includes(j))
    .map(j => `<button class="ctrl-seq-chip" onclick="seqAdd(${j})">${esc(q.items[j].text)}</button>`)
    .join('');

  const orderHTML = seqOrder.map((j, pos) => `
    <div class="ctrl-seq-slot" onclick="seqRemove(${pos})">
      <span class="seq-num">${pos + 1}</span>
      ${esc(q.items[j].text)}
    </div>`).join('') || '<div class="ctrl-bs-tray-empty">Tap items below to build your order</div>';

  const allPlaced = seqOrder.length === q.items.length;

  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="ctrl-turn-banner" style="border-color:${STATE.players[v.turnIdx].color}">
        <span class="p-dot" style="background:${STATE.players[v.turnIdx].color}"></span>
        ${esc(STATE.players[v.turnIdx].name)}'s turn
      </div>
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="ctrl-seq-order">${orderHTML}</div>
      <div class="ctrl-seq-pool">${poolHTML}</div>
      <button class="btn-primary" ${allPlaced ? '' : 'disabled'} onclick="submitSeq()">Submit</button>
      ${scoreBarHTML()}
    </div>`;
}

function seqAdd(itemIdx) {
  seqOrder.push(itemIdx);
  render();
}

function seqRemove(pos) {
  seqOrder.splice(pos, 1);
  render();
}

function submitSeq() {
  if (seqOrder.length !== STATE.question.items.length) return;
  send('submitAnswer', { answer: seqOrder });
}

function renderQCEntry(v) {
  if (!v.ready) { renderQCGo(v); return; }

  const q = STATE.question;
  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="ctrl-turn-banner" style="border-color:${STATE.players[v.turnIdx].color}">
        <span class="p-dot" style="background:${STATE.players[v.turnIdx].color}"></span>
        ${esc(STATE.players[v.turnIdx].name)}'s turn — card ${v.cardIdx + 1} / ${q.totalCards}
      </div>
      <div class="ctrl-qc-card">
        <div class="ctrl-qc-prompt">${esc(q.prompt)}</div>
        <div class="ctrl-qc-item">${esc(v.card)}</div>
      </div>
      <div class="ctrl-qc-timerbar"><div class="ctrl-qc-timerfill" style="animation-duration:${v.timeLimitMs}ms"></div></div>
      <div class="ctrl-qc-buttons">
        <button class="ctrl-qc-btn ctrl-qc-no" onclick="submitQC('NO')">NO</button>
        <button class="ctrl-qc-btn ctrl-qc-yes" onclick="submitQC('YES')">YES</button>
      </div>
      ${scoreBarHTML()}
    </div>`;
}

function renderQCGo(v) {
  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="ctrl-turn-banner" style="border-color:${STATE.players[v.turnIdx].color}">
        <span class="p-dot" style="background:${STATE.players[v.turnIdx].color}"></span>
        ${esc(STATE.players[v.turnIdx].name)}'s turn
      </div>
      <div class="question-box">
        <div class="question-text">${esc(STATE.question.prompt)}</div>
      </div>
      <div class="ctrl-qc-go-wrap">
        <button class="ctrl-qc-go" onclick="send('quickClickReady')">Go!</button>
      </div>
      ${scoreBarHTML()}
    </div>`;
}

function submitQC(answer) {
  send('quickClickAnswer', { answer });
}

function renderRevealed() {
  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="ctrl-revealed">
        <div class="game-title" style="font-size:clamp(1.5rem,4vw,2.2rem)">Revealed on the TV!</div>
        <button class="btn-next" onclick="send('next')">Next Question →</button>
      </div>
      ${scoreBarHTML()}
    </div>`;
}

// ─── Grab Bag ─────────────────────────────────────────────────────────────────

function renderGB() {
  const q = STATE.question;
  const v = STATE.view;
  const cur = v.done ? null : STATE.players[v.turnIdx];

  const tilesHTML = v.board.map((tile, i) => {
    const shown = tile.correct !== undefined;
    const cls = shown
      ? (tile.correct ? 'tile-correct' : 'tile-wrong')
      : (v.done ? '' : 'tile-clickable');
    const claim = tile.claimedBy !== null
      ? `<span class="tile-claim" style="background:${STATE.players[tile.claimedBy].color}">${esc(STATE.players[tile.claimedBy].name)}</span>`
      : '';
    return `<div class="gb-tile ${cls} ${claim ? 'claimed' : ''}" ${!tile.selected && !v.done ? `onclick="pickTile(${i})"` : ''}>
      ${claim}${esc(tile.text)}
    </div>`;
  }).join('');

  const lockedNames = v.locked.map(i => STATE.players[i].name).join(', ');

  const turnArea = (v.done || v.foundCount >= v.totalCorrect)
    ? `<div class="action-area">
        <div style="display:flex;gap:14px">
          ${!v.revealed ? `<button class="btn-reveal gb-reveal-btn" onclick="send('reveal')">Reveal Answers</button>` : ''}
          <button class="btn-next" onclick="send('next')">Next →</button>
        </div>
       </div>`
    : `<div class="turn-label">
        <span class="p-dot" style="background:${cur.color}"></span>
        ${esc(cur.name)}'s pick
        ${lockedNames ? `<span class="locked-note">(${esc(lockedNames)} locked)</span>` : ''}
       </div>`;

  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="gb-prompt">${esc(q.prompt)}</div>
      <div class="gb-status">
        ${turnArea}
        <div class="found-counter">${v.foundCount} / ${v.totalCorrect} found</div>
      </div>
      <div class="gb-board">${tilesHTML}</div>
      ${scoreBarHTML()}
    </div>`;
}

function pickTile(i) {
  send('pickTile', { tileIndex: i });
}

// ─── Leaderboard ──────────────────────────────────────────────────────────────

function renderLeaderboard(isGameOver) {
  const sorted = [...STATE.players].sort((a, b) => b.score - a.score);
  const medals = ['🥇', '🥈', '🥉'];
  const rows = sorted.map(p => {
    const rank = rankOf(p, sorted);
    return `
    <div class="lb-row ${['first', 'second', 'third'][rank] || ''}">
      <span class="lb-rank">${medals[rank] || (rank + 1)}</span>
      <span class="p-dot" style="background:${p.color}; width:12px; height:12px"></span>
      <span class="lb-name">${esc(p.name)}</span>
      <span class="lb-score">${p.score.toLocaleString()} pts</span>
    </div>`;
  }).join('');

  const title = isGameOver ? 'Final Scores' : `After Round ${STATE.roundIndex + 1}`;

  root.innerHTML = `
    <div class="full-center">
      ${isGameOver ? '<div style="font-size:3.5rem">🏆</div>' : ''}
      <div class="round-name" style="font-size:clamp(1.8rem,5vw,3rem)">${title}</div>
      ${isGameOver ? `<div style="color:var(--gold);font-size:1.2rem;font-weight:800">${esc(winnerText(sorted))}</div>` : ''}
      <div class="lb-list">${rows}</div>
      ${isGameOver
        ? `<button class="btn-primary" onclick="send('reset')">Play Again</button>`
        : `<button class="btn-primary" onclick="send('nextRound')">Next Round →</button>
           <button class="btn-reset" onclick="confirmReset()">Reset game</button>`}
    </div>`;
}

// ─── Shared helpers ───────────────────────────────────────────────────────────

function scoreBarHTML() {
  return `<div class="score-bar">
    ${STATE.players.map(p => `
      <div class="score-card">
        <span class="p-dot" style="background:${p.color}"></span>
        <span class="sc-name">${esc(p.name)}</span>
        <span class="sc-pts">${p.score.toLocaleString()}</span>
      </div>`).join('')}
  </div>`;
}

function questionHeaderHTML() {
  const qNum = STATE.questionIndex + 1;
  return `
    <div class="tracker-header">
      <span class="q-counter">Q ${qNum} / ${STATE.totalInRound}</span>
      <span class="category-chip">${esc(STATE.question.category)}</span>
      <button class="btn-reset" onclick="confirmReset()">↺ Reset</button>
    </div>`;
}

