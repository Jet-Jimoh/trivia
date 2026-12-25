// Solo Quiz — single player, single device. Combines the Controller's entry
// UI with the Display's reveal UI into one page, with no turn-taking/pass-
// device UI (there's only ever one player) and a normalized 1-point-per-
// question score (the server computes this — see game.js's `normalizedScoring`).

const root = document.getElementById('app');
let STATE = null;
let bsPlacement = null; // this question's in-progress bucket assignments (index into buckets, or null = unsorted)
let bsTurnKey = null;   // which question bsPlacement belongs to
let bsDragIdx = null;   // item index currently being dragged
let bsSelected = null;  // item index tapped and waiting for a bucket tap (touch-friendly alternative to dragging)
let seqOrder = null;    // this question's in-progress item order (array of item indices, tap order)
let seqTurnKey = null;  // which question seqOrder belongs to

let quizPlayer = { name: '', color: PLAYER_COLORS[0] }; // in-progress setup screen entry
let lastPhase = null; // tracks phase transitions so we only reset quizPlayer on entering 'setup'

const QUIZ_ROUND_DESC = {
  quickstarter: 'Pick an answer, then see if you got it right.',
  factOrFiction: 'Decide Fact or Fiction, then see the truth.',
  grabBag: 'Pick tiles from the board. Correct picks earn credit — one wrong pick locks you out for the rest of the round.',
  estimation: 'Enter a number guess. Exact guesses earn full credit, guesses within range earn half credit.',
  bucketSort: 'Sort each item into the correct bucket. Partial credit per item sorted correctly.',
  cluePyramid: 'Reveal clues one at a time before answering. Fewer clues revealed means more credit if correct.',
  sequentialScale: 'Arrange the items into the correct order. Partial credit per item placed correctly.',
  quickClick: 'Race through a stack of cards, tapping Yes or No before a 4-second timer runs out. Partial credit per correct card.',
};

// Each browser gets its own private quiz, found again after a refresh.
let quizId = localStorage.getItem('quizId');
if (!quizId) {
  quizId = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());
  localStorage.setItem('quizId', quizId);
}
const conn = connect('quiz', onStateUpdate, showToast, { hello: () => ({ quizId }) });

function onStateUpdate(state) {
  if (state.phase === 'setup' && lastPhase !== 'setup') quizPlayer = { name: '', color: PLAYER_COLORS[0] };
  lastPhase = state.phase;
  STATE = state;

  const collectingBS = state.phase === 'question' && state.view
    && state.view.type === 'bucketSort' && state.view.phase === 'collecting';
  const bsKey = collectingBS ? `${state.questionIndex}` : null;
  if (bsKey !== bsTurnKey) {
    bsTurnKey = bsKey;
    bsSelected = null;
    bsPlacement = collectingBS ? state.question.items.map(() => null) : null;
  }

  const collectingSeq = state.phase === 'question' && state.view
    && state.view.type === 'sequentialScale' && state.view.phase === 'collecting';
  const seqKey = collectingSeq ? `${state.questionIndex}` : null;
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
    title: 'Reset the quiz?',
    message: 'This will clear your progress and score.',
    confirmLabel: 'Reset',
    onConfirm: () => send('reset'),
  });
}

function render() {
  if (!STATE) {
    root.innerHTML = '<div class="full-center"><div class="waiting-dots"><span></span><span></span><span></span></div></div>';
    return;
  }
  switch (STATE.phase) {
    case 'setup':        renderSetup();       break;
    case 'round_select': renderRoundSelect(); break;
    case 'category_select': renderCategorySelect(); break;
    case 'round_intro':  renderRoundIntro();  break;
    case 'question':     renderQuestion();    break;
    case 'leaderboard':  renderSummary(false); break;
    case 'game_over':    renderSummary(true);  break;
  }
}

// ─── Setup ────────────────────────────────────────────────────────────────────

function renderSetup() {
  root.innerHTML = `
    <div class="full-center">
      <div class="game-title">Quiz!</div>
      <div class="setup-card">
        <h2>Enter Your Name</h2>
        <div class="player-input-row">
          <input id="qc" class="color-dot" type="color" value="${esc(quizPlayer.color)}" aria-label="Your color"
            oninput="quizPlayer.color = this.value">
          <input id="qp" class="name-input" type="text" placeholder="Your name" maxlength="20" value="${esc(quizPlayer.name)}"
            onkeydown="if(event.key==='Enter') submitSetup()">
        </div>
        <button class="btn-primary" onclick="submitSetup()">Start Quiz</button>
      </div>
    </div>`;
  document.getElementById('qp')?.focus();
}

function submitSetup() {
  const nameEl = document.getElementById('qp');
  const colorEl = document.getElementById('qc');
  if (nameEl) quizPlayer.name = nameEl.value;
  if (colorEl) quizPlayer.color = colorEl.value;
  const name = quizPlayer.name.trim();
  if (!name) return;
  send('setupPlayers', { players: [{ name, color: quizPlayer.color }] });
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
        <div class="rs-desc">${QUIZ_ROUND_DESC[key]}</div>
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
      <div class="round-desc">${QUIZ_ROUND_DESC[STATE.round]}</div>
      <button class="btn-primary" onclick="send('beginRoundQuestions')">Begin</button>
    </div>`;
}

// ─── Question dispatch ────────────────────────────────────────────────────────

function renderQuestion() {
  const v = STATE.view;
  if (STATE.round === 'grabBag') { renderGB(); return; }

  if (v.phase === 'revealed') {
    if (v.type === 'estimation') { renderESTReveal(v); return; }
    if (v.type === 'bucketSort') { renderBSReveal(v); return; }
    if (v.type === 'cluePyramid') { renderClueReveal(v); return; }
    if (v.type === 'sequentialScale') { renderSeqReveal(v); return; }
    if (v.type === 'quickClick') { renderQCReveal(v); return; }
    renderChoiceReveal(v);
    return;
  }

  if (v.type === 'estimation') { renderESTEntry(v); return; }
  if (v.type === 'bucketSort') { renderBSEntry(v); return; }
  if (v.type === 'cluePyramid') { renderClueEntry(v); return; }
  if (v.type === 'sequentialScale') { renderSeqEntry(v); return; }
  if (v.type === 'quickClick') { renderQCEntry(v); return; }
  renderChoiceEntry(v);
}

// ─── Quickstarter / Fact or Fiction ─────────────────────────────────────────────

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
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="${isQS ? 'ctrl-opts-4' : 'ctrl-opts-2'}">${opts}</div>
      ${scoreReadoutHTML()}
    </div>`;
}

function submitChoice(i) {
  send('submitAnswer', { answer: i });
}

function renderChoiceReveal(v) {
  const q = STATE.question;
  const p = STATE.players[0];
  const a = v.answers[0];
  const correct = a === v.correct;
  const picked = a !== null && a !== undefined
    ? `<span class="player-answer">You said ${esc(q.options[a])}</span>`
    : '';

  const opts = q.options.map((text, i) => {
    const cls = i === v.correct ? 'opt-correct' : 'opt-wrong';
    return `<div class="${v.type === 'quickstarter' ? 'qs-opt' : 'ff-opt'} ${cls}">
      ${v.type === 'quickstarter' ? `<span class="opt-label">${OPT_LABELS[i]}</span>` : ''}
      ${esc(text)}
      ${i === v.correct ? '<span class="opt-check">✓</span>' : ''}
    </div>`;
  }).join('');

  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
        <div class="${v.type === 'quickstarter' ? 'qs-options' : 'ff-options'}">${opts}</div>
      </div>
      <div class="action-area">
        <div class="player-buttons">
          <div class="player-btn ${correct ? 'correct' : 'wrong'}" style="border-color:${p.color}">
            <span class="p-dot" style="background:${p.color}"></span>
            ${picked}
            <span class="result-icon">${correct ? '✓' : '✗'}</span>
          </div>
        </div>
        <button class="btn-next" onclick="send('next')">Next Question →</button>
      </div>
      ${scoreReadoutHTML()}
    </div>`;
}

// ─── Estimation ───────────────────────────────────────────────────────────────

function renderESTEntry(v) {
  const q = STATE.question;
  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="action-area">
        <input type="number" id="est-guess" class="est-input ctrl-est-input" placeholder="Your guess"
          onkeydown="if(event.key==='Enter') submitEstimate()">
        <button class="btn-primary" onclick="submitEstimate()">Submit Guess</button>
      </div>
      ${scoreReadoutHTML()}
    </div>`;
  document.getElementById('est-guess')?.focus();
}

function submitEstimate() {
  const raw = document.getElementById('est-guess')?.value;
  send('submitAnswer', { answer: raw === '' ? null : raw });
}

function renderESTReveal(v) {
  const q = STATE.question;
  const p = STATE.players[0];
  const guess = v.answers[0];
  const pts = v.points[0];
  const cls = pts === 1 ? 'est-exact' : pts === 0.5 ? 'est-range' : 'est-miss';

  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="action-area">
        <div class="est-results">
          <div class="est-result-row ${cls}">
            <span class="p-dot" style="background:${p.color}"></span>
            <span class="est-name">Your guess</span>
            <span class="est-guess-val">${guess === null ? '—' : guess}</span>
            <span class="est-pts">${pts > 0 ? '+' + fmtPts(pts) : '—'}</span>
          </div>
        </div>
        <div class="est-answer">Correct answer: <strong>${v.correct.correctAnswer}</strong> (range ${v.correct.acceptableRange[0]}–${v.correct.acceptableRange[1]})</div>
        <button class="btn-next" onclick="send('next')">Next Question →</button>
      </div>
      ${scoreReadoutHTML()}
    </div>`;
}

// ─── Bucket Sort ──────────────────────────────────────────────────────────────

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
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="ctrl-bs-hint">${bsSelected === null ? 'Tap an item, then tap a bucket (or drag it)' : 'Now tap a bucket'}</div>
      <div class="ctrl-bs-tray" onclick="bsTapZone(null)" ondragover="event.preventDefault()" ondrop="bsDrop(event, null)">${trayHTML}</div>
      <div class="ctrl-bs-buckets">${bucketsHTML}</div>
      <button class="btn-primary" ${allPlaced ? '' : 'disabled'} onclick="submitBucketSort()">Submit</button>
      ${scoreReadoutHTML()}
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

function renderBSReveal(v) {
  const q = STATE.question;
  const p = STATE.players[0];
  const correctCount = v.answers[0].filter((b, j) => b === v.correct[j]).length;
  const cls = correctCount === q.items.length ? 'est-exact' : correctCount > 0 ? 'est-range' : 'est-miss';

  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="action-area">
        <div class="answer-result-row ${cls}">
          <div class="answer-result-head">
            <span class="p-dot" style="background:${p.color}"></span>
            <span class="est-name">Your answer</span>
            <span class="est-pts">${v.points[0] > 0 ? '+' + fmtPts(v.points[0]) : '—'}</span>
          </div>
          <div class="bs-reveal-buckets bs-player-buckets">
            ${q.buckets.map((name, bIdx) => `
              <div class="bs-reveal-bucket">
                <div class="bs-reveal-bucket-name">${esc(name)}</div>
                ${q.items.map((item, j) => v.answers[0][j] === bIdx
                  ? `<div class="bs-reveal-item ${v.correct[j] === bIdx ? 'correct' : 'wrong'}">${esc(item.text)}</div>`
                  : '').join('')}
              </div>`).join('')}
          </div>
        </div>
        <button class="btn-next" onclick="send('next')">Next Question →</button>
      </div>
      ${scoreReadoutHTML()}
    </div>`;
}

// ─── Clue Pyramid ─────────────────────────────────────────────────────────────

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
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="ctrl-clue-list">${cluesHTML}</div>
      <div class="ctrl-clue-points">Answer now for <strong>${fmtPts(v.currentPoints)}</strong> point${v.currentPoints === 1 ? '' : 's'}</div>
      ${v.canRevealMore ? `<button class="btn-skip" onclick="send('revealClue')">Reveal next clue →</button>` : ''}
      <div class="ctrl-opts-4">${opts}</div>
      ${scoreReadoutHTML()}
    </div>`;
}

function submitClueAnswer(i) {
  send('submitAnswer', { answer: i });
}

function renderClueReveal(v) {
  const q = STATE.question;
  const p = STATE.players[0];
  const a = v.answers[0];
  const correct = a && a.choice === v.correct;
  const cluesTaken = a && a.cluesTaken;

  const opts = q.options.map((text, i) => {
    const cls = i === v.correct ? 'opt-correct' : 'opt-wrong';
    return `<div class="qs-opt ${cls}">
      <span class="opt-label">${OPT_LABELS[i]}</span>
      ${esc(text)}
      ${i === v.correct ? '<span class="opt-check">✓</span>' : ''}
    </div>`;
  }).join('');

  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
        <div class="qs-options">${opts}</div>
      </div>
      <div class="action-area">
        <div class="player-buttons">
          <div class="player-btn ${correct ? 'correct' : 'wrong'}" style="border-color:${p.color}">
            <span class="p-dot" style="background:${p.color}"></span>
            ${cluesTaken ? `<span class="player-answer">You said ${esc(q.options[a.choice])} · ${cluesTaken} clue${cluesTaken === 1 ? '' : 's'}</span>` : ''}
            <span class="result-icon">${correct ? '✓ +' + fmtPts(v.points[0]) : '✗'}</span>
          </div>
        </div>
        <button class="btn-next" onclick="send('next')">Next Question →</button>
      </div>
      ${scoreReadoutHTML()}
    </div>`;
}

// ─── Sequential Scale ─────────────────────────────────────────────────────────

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
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="ctrl-seq-order">${orderHTML}</div>
      <div class="ctrl-seq-pool">${poolHTML}</div>
      <button class="btn-primary" ${allPlaced ? '' : 'disabled'} onclick="submitSeq()">Submit</button>
      ${scoreReadoutHTML()}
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

function renderSeqReveal(v) {
  const q = STATE.question;
  const p = STATE.players[0];
  const correctCount = v.answers[0].filter((itemIdx, pos) => itemIdx === v.correct[pos]).length;
  const cls = correctCount === q.items.length ? 'est-exact' : correctCount > 0 ? 'est-range' : 'est-miss';

  const correctHTML = v.correct.map((itemIdx, pos) => `<div class="seq-reveal-item"><span class="seq-num">${pos + 1}</span>${esc(q.items[itemIdx].text)}</div>`).join('');

  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="action-area">
        <div class="seq-reveal-list seq-reveal-list-inline">${correctHTML}</div>
        <div class="answer-result-row ${cls}">
          <div class="answer-result-head">
            <span class="p-dot" style="background:${p.color}"></span>
            <span class="est-name">Your order</span>
            <span class="est-pts">${v.points[0] > 0 ? '+' + fmtPts(v.points[0]) : '—'}</span>
          </div>
          <div class="seq-reveal-list seq-player-list">
            ${v.answers[0].map((itemIdx, pos) => {
              const isCorrect = itemIdx === v.correct[pos];
              return `<div class="seq-reveal-item ${isCorrect ? 'correct' : 'wrong'}"><span class="seq-num">${pos + 1}</span>${esc(q.items[itemIdx].text)}</div>`;
            }).join('')}
          </div>
        </div>
        <button class="btn-next" onclick="send('next')">Next Question →</button>
      </div>
      ${scoreReadoutHTML()}
    </div>`;
}

// ─── Quick Click ──────────────────────────────────────────────────────────────

function renderQCEntry(v) {
  if (!v.ready) { renderQCGo(v); return; }

  const q = STATE.question;
  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="ctrl-turn-banner">Card ${v.cardIdx + 1} / ${q.totalCards}</div>
      <div class="ctrl-qc-card">
        <div class="ctrl-qc-prompt">${esc(q.prompt)}</div>
        <div class="ctrl-qc-item">${esc(v.card)}</div>
      </div>
      <div class="ctrl-qc-timerbar"><div class="ctrl-qc-timerfill" style="animation-duration:${v.timeLimitMs}ms"></div></div>
      <div class="ctrl-qc-buttons">
        <button class="ctrl-qc-btn ctrl-qc-no" onclick="submitQC('NO')">NO</button>
        <button class="ctrl-qc-btn ctrl-qc-yes" onclick="submitQC('YES')">YES</button>
      </div>
      ${scoreReadoutHTML()}
    </div>`;
}

function renderQCGo(v) {
  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="question-box">
        <div class="question-text">${esc(STATE.question.prompt)}</div>
      </div>
      <div class="ctrl-qc-go-wrap">
        <button class="ctrl-qc-go" onclick="send('quickClickReady')">Go!</button>
      </div>
      ${scoreReadoutHTML()}
    </div>`;
}

function submitQC(answer) {
  send('quickClickAnswer', { answer });
}

function renderQCReveal(v) {
  const q = STATE.question;
  const p = STATE.players[0];
  const correctCount = v.answers[0].filter((ans, j) => ans === v.correctButtons[j]).length;
  const cls = correctCount === q.totalCards ? 'est-exact' : correctCount > 0 ? 'est-range' : 'est-miss';

  const correctHTML = v.cards.map((item, j) => `<div class="seq-reveal-item"><span class="seq-num">${j + 1}</span>${esc(item)} — <strong style="color:var(--gold)">${v.correctButtons[j]}</strong></div>`).join('');

  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="question-box">
        <div class="question-text">${esc(q.prompt)}</div>
      </div>
      <div class="action-area">
        <div class="seq-reveal-list seq-reveal-list-inline">${correctHTML}</div>
        <div class="answer-result-row ${cls}">
          <div class="answer-result-head">
            <span class="p-dot" style="background:${p.color}"></span>
            <span class="est-name">Your answers</span>
            <span class="est-pts">${v.points[0] > 0 ? '+' + fmtPts(v.points[0]) : '—'}</span>
          </div>
          <div class="seq-reveal-list seq-player-list">
            ${v.answers[0].map((ans, j) => {
              const isCorrect = ans === v.correctButtons[j];
              return `<div class="seq-reveal-item ${isCorrect ? 'correct' : 'wrong'}"><span class="seq-num">${j + 1}</span>${esc(v.cards[j])} — ${ans === null ? '—' : ans}</div>`;
            }).join('')}
          </div>
        </div>
        <button class="btn-next" onclick="send('next')">Next Question →</button>
      </div>
      ${scoreReadoutHTML()}
    </div>`;
}

// ─── Grab Bag ─────────────────────────────────────────────────────────────────

function renderGB() {
  const q = STATE.question;
  const v = STATE.view;

  const tilesHTML = v.board.map((tile, i) => {
    const shown = tile.correct !== undefined;
    const cls = shown
      ? (tile.correct ? 'tile-correct' : 'tile-wrong')
      : (v.done ? '' : 'tile-clickable');
    return `<div class="gb-tile ${cls}" ${!tile.selected && !v.done ? `onclick="pickTile(${i})"` : ''}>
      ${esc(tile.text)}
    </div>`;
  }).join('');

  const turnArea = (v.done || v.foundCount >= v.totalCorrect)
    ? `<div class="action-area">
        <div style="display:flex;gap:14px">
          ${!v.revealed ? `<button class="btn-reveal gb-reveal-btn" onclick="send('reveal')">Reveal Answers</button>` : ''}
          <button class="btn-next" onclick="send('next')">Next →</button>
        </div>
       </div>`
    : `<div class="turn-label">Pick a tile</div>`;

  root.innerHTML = `
    <div class="tracker-screen">
      ${questionHeaderHTML()}
      <div class="gb-prompt">${esc(q.prompt)}</div>
      <div class="gb-status">
        ${turnArea}
        <div class="found-counter">${v.foundCount} / ${v.totalCorrect} found</div>
      </div>
      <div class="gb-board">${tilesHTML}</div>
      ${scoreReadoutHTML()}
    </div>`;
}

function pickTile(i) {
  send('pickTile', { tileIndex: i });
}

// ─── Round / Game summary ───────────────────────────────────────────────────────

function renderSummary(isGameOver) {
  const title = isGameOver ? 'Final Score' : `Round ${STATE.roundIndex + 1} Complete`;

  root.innerHTML = `
    <div class="full-center">
      ${isGameOver ? '<div style="font-size:3.5rem">🏆</div>' : ''}
      <div class="round-name" style="font-size:clamp(1.8rem,5vw,3rem)">${title}</div>
      ${scoreReadoutHTML()}
      ${isGameOver
        ? `<button class="btn-primary" onclick="send('reset')">Play Again</button>`
        : `<button class="btn-primary" onclick="send('nextRound')">Next Round →</button>
           <button class="btn-reset" onclick="confirmReset()">Reset quiz</button>`}
    </div>`;
}

// ─── Shared helpers ───────────────────────────────────────────────────────────

// Rounds to 2dp for display so accumulated float noise (e.g. 1/6 × 6) never
// shows up as an ugly value like "1.0002" — the underlying score is unaffected.
function fmtPts(n) {
  return (Math.round(n * 100) / 100).toString();
}

function quizCompletedCount() {
  if (!STATE) return 0;
  const sizes = STATE.roundSizes;

  if (STATE.phase === 'leaderboard' || STATE.phase === 'game_over') {
    let completed = 0;
    for (let i = 0; i <= STATE.roundIndex; i++) completed += sizes[i];
    return completed;
  }

  let completed = 0;
  for (let i = 0; i < STATE.roundIndex; i++) completed += sizes[i];
  if (STATE.phase === 'question' && STATE.questionIndex >= 0) {
    const v = STATE.view;
    const currentDone = v && (STATE.round === 'grabBag' ? !!v.done : v.phase === 'revealed');
    completed += STATE.questionIndex + (currentDone ? 1 : 0);
  }
  return completed;
}

function scoreReadoutHTML() {
  const p = STATE.players[0];
  const completed = quizCompletedCount();
  const pct = completed ? Math.round((p.score / completed) * 100) : 0;
  return `<div class="score-bar"><div class="score-card">
    <span class="p-dot" style="background:${p.color}"></span>
    <span class="sc-pts">${p.score.toFixed(1)} / ${completed} (${pct}%)</span>
  </div></div>`;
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
