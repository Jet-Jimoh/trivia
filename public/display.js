// Passive TV display — renders whatever state the server broadcasts.
// No click handlers ever mutate state; this page only reflects it.

const root = document.getElementById('app');
let STATE = null;

// The TV joins a game by its code: typed here, or from ?code= in the address.
let roomCode = codeFromURL();
let codeError = '';

const conn = connect('display', state => {
  STATE = state;
  codeError = '';
  setURLCode(state.room.code);
  render();
  fitToScreen();
}, null, {
  hello: () => ({ code: roomCode }),
  onMessage: msg => {
    if (msg.type === 'noRoom') {
      STATE = null;
      codeError = msg.message;
      if (roomCode) setURLCode('');
      roomCode = '';
      renderCodeEntry();
    }
  },
});

function submitCode() {
  const input = document.getElementById('tv-code');
  roomCode = input.value.trim().toUpperCase();
  if (roomCode.length !== 4) { codeError = 'Game codes are 4 letters'; renderCodeEntry(); return; }
  conn.rehello();
}

function renderCodeEntry() {
  root.style.setProperty('--fit', 1);
  root.innerHTML = `
    <div class="full-center">
      <div class="game-title">Trivia!</div>
      <div class="setup-card">
        <h2>Enter the game code</h2>
        <div class="disp-hint">Shown on the host's controller</div>
        <input id="tv-code" class="name-input code-input" type="text" maxlength="4" autocomplete="off"
          autocapitalize="characters" placeholder="ABCD"
          oninput="this.value = this.value.toUpperCase().replace(/[^A-Z]/g, '')"
          onkeydown="if(event.key==='Enter') submitCode()">
        ${codeError ? `<div class="code-error">${esc(codeError)}</div>` : ''}
        <button class="btn-primary" onclick="submitCode()">Connect</button>
        <div class="disp-hint">No game yet? Open <strong>${esc(location.origin)}/control</strong> to host one.</div>
      </div>
    </div>`;
  document.getElementById('tv-code').focus();
}

// Who's answering: the player holding the controller, or everyone on their phones.
function turnLineHTML(v, action) {
  if (STATE.multi) {
    return `<div class="disp-turn">📱 Everyone ${action} on your phone</div>`;
  }
  const p = STATE.players[v.turnIdx];
  return `<div class="disp-turn">
      <span class="p-dot" style="background:${p.color}"></span>
      ${esc(p.name)}'s turn — ${action} on the controller
    </div>`;
}
window.addEventListener('resize', fitToScreen);

// Nobody can scroll the TV, so zoom each screen to the largest size at which
// everything fits: bigger text when there's room, smaller when it's crowded.
function fitToScreen() {
  const max = 1.4 * Math.min(innerWidth / 1280, innerHeight / 720);
  for (let zoom = max; ; zoom -= max / 40) {
    root.style.setProperty('--fit', zoom);
    const page = document.documentElement;
    const fits = page.scrollHeight <= innerHeight + 1 && page.scrollWidth <= innerWidth + 1;
    if (fits || zoom <= max / 3) return;
  }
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
    case 'leaderboard':  renderLeaderboard(false); break;
    case 'game_over':    renderLeaderboard(true);  break;
  }
}

// Up to four players' result cards fit in one row; more split into two even rows.
function resultColumns() {
  const n = STATE.players.length;
  return n <= 4 ? n : Math.ceil(n / 2);
}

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

function headerHTML() {
  const qNum = STATE.questionIndex + 1;
  return `
    <div class="tracker-header">
      <span class="q-counter">Q ${qNum} / ${STATE.totalInRound}</span>
      <span class="category-chip">${esc(STATE.question.category)}</span>
    </div>`;
}

function renderSetup() {
  const room = STATE.room;
  const lobby = room.multi ? room.lobby : [];
  root.innerHTML = `
    <div class="full-center">
      <div class="game-title">Trivia!</div>
      ${room.multi ? `
        <div class="disp-join">
          <div class="disp-hint">Join on your phone at</div>
          <div class="disp-join-url">${esc(location.origin)}/play</div>
          <div class="disp-hint">with the code</div>
          <div class="room-code">${esc(room.code)}</div>
        </div>
        ${lobby.length ? `<div class="disp-join-list">
          ${lobby.map(p => `<div class="disp-join-chip" style="border-color:${esc(p.color)}">
            <span class="p-dot" style="background:${esc(p.color)}"></span>${esc(p.name)}
          </div>`).join('')}
        </div>` : '<div class="disp-hint">Waiting for players to join…</div>'}
      ` : `
        <div class="disp-hint">Set up players on the controller</div>
        <div class="room-code-small">Game ${esc(room.code)}</div>
      `}
    </div>`;
}

function renderRoundSelect() {
  const card = key => {
    const meta = ROUND_META[key];
    const on = STATE.selectedRounds.includes(key);
    return `<div class="rs-card ${on ? 'rs-on' : 'rs-off'}">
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

  root.innerHTML = `
    <div class="full-center">
      <div class="game-title" style="font-size:clamp(1.5rem,4vw,2.5rem)">Choosing Rounds…</div>
      <div class="disp-rs-columns">
        <div class="rs-list disp-rs-col">${colA.map(card).join('')}</div>
        <div class="rs-list disp-rs-col">${colB.map(card).join('')}</div>
      </div>
    </div>`;
}

function renderCategorySelect() {
  root.innerHTML = `
    <div class="full-center">
      <div class="game-title" style="font-size:clamp(1.5rem,4vw,2.5rem)">Choosing Categories…</div>
      ${categoryListHTML(STATE, false)}
    </div>`;
}

function renderRoundIntro() {
  const meta = STATE.roundMeta;
  root.innerHTML = `
    <div class="full-center">
      <div class="round-badge">Round ${STATE.roundIndex + 1} of ${STATE.selectedRounds.length}</div>
      <div class="round-name">${meta.name}</div>
      <div class="round-desc">${meta.desc}</div>
      <div class="disp-hint">Get ready${STATE.multi ? '' : ' on the controller'}…</div>
    </div>`;
}

function renderQuestion() {
  if (STATE.round === 'grabBag') { renderGB(); return; }
  const v = STATE.view;
  if (v.type === 'estimation') { renderEST(); return; }
  if (v.type === 'bucketSort') { renderBS(); return; }
  if (v.type === 'cluePyramid') { renderClue(); return; }
  if (v.type === 'sequentialScale') { renderSeq(); return; }
  if (v.type === 'quickClick') { renderQC(); return; }
  renderChoice(v);
}

function renderChoice(v) {
  const q = STATE.question;
  const collecting = v.phase === 'collecting';

  const opts = q.options.map((text, i) => {
    const cls = collecting ? '' : (i === v.correct ? 'opt-correct' : 'opt-wrong');
    return `<div class="${v.type === 'quickstarter' ? 'qs-opt' : 'ff-opt'} ${cls}">
      ${v.type === 'quickstarter' ? `<span class="opt-label">${OPT_LABELS[i]}</span>` : ''}
      ${esc(text)}
      ${!collecting && i === v.correct ? '<span class="opt-check">✓</span>' : ''}
    </div>`;
  }).join('');

  const body = collecting ? `
    ${turnLineHTML(v, 'answer')}
    <div class="disp-submitted">
      ${STATE.players.map((p, i) => `<div class="disp-submitted-chip ${v.submitted[i] ? 'done' : ''}" style="border-color:${p.color}">
        <span class="p-dot" style="background:${p.color}"></span>${esc(p.name)} ${v.submitted[i] ? '✓' : '…'}
      </div>`).join('')}
    </div>` : `
    <div class="action-label">Results</div>
    <div class="player-buttons">
      ${STATE.players.map((p, i) => {
        const a = v.answers[i];
        const correct = a === v.correct;
        const picked = v.type === 'quickstarter' && a !== null && a !== undefined
          ? `<span class="player-answer">${OPT_LABELS[a]}) ${esc(q.options[a])}</span>`
          : '';
        return `<div class="player-btn ${correct ? 'correct' : 'wrong'}" style="border-color:${p.color}">
          <span class="p-dot" style="background:${p.color}"></span>
          ${esc(p.name)}
          ${picked}
          <span class="result-icon">${correct ? '✓' : '✗'}</span>
        </div>`;
      }).join('')}
    </div>`;

  root.innerHTML = `
    <div class="tracker-screen">
      ${headerHTML()}
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
        <div class="${v.type === 'quickstarter' ? 'qs-options' : 'ff-options'}">${opts}</div>
      </div>
      <div class="action-area">${body}</div>
      ${scoreBarHTML()}
    </div>`;
}

function renderEST() {
  const q = STATE.question;
  const v = STATE.view;
  const collecting = v.phase === 'collecting';

  const body = collecting ? `
    ${turnLineHTML(v, 'enter a guess')}
    <div class="disp-submitted">
      ${STATE.players.map((p, i) => `<div class="disp-submitted-chip ${v.submitted[i] ? 'done' : ''}" style="border-color:${p.color}">
        <span class="p-dot" style="background:${p.color}"></span>${esc(p.name)} ${v.submitted[i] ? '✓' : '…'}
      </div>`).join('')}
    </div>` : `
    <div class="est-results">
      ${STATE.players.map((p, i) => {
        const guess = v.answers[i];
        const pts = v.points[i];
        const cls = pts === 200 ? 'est-exact' : pts === 100 ? 'est-range' : 'est-miss';
        return `<div class="est-result-row ${cls}">
          <span class="p-dot" style="background:${p.color}"></span>
          <span class="est-name">${esc(p.name)}</span>
          <span class="est-guess-val">${guess === null ? '—' : guess}</span>
          <span class="est-pts">${pts > 0 ? '+' + pts : '—'}</span>
        </div>`;
      }).join('')}
    </div>
    <div class="est-answer">Correct answer: <strong>${v.correct.correctAnswer}</strong> (range ${v.correct.acceptableRange[0]}–${v.correct.acceptableRange[1]})</div>`;

  root.innerHTML = `
    <div class="tracker-screen">
      ${headerHTML()}
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="action-area">${body}</div>
      ${scoreBarHTML()}
    </div>`;
}

function renderBS() {
  const q = STATE.question;
  const v = STATE.view;
  const collecting = v.phase === 'collecting';

  const body = collecting ? `
    ${turnLineHTML(v, 'sort')}
    <div class="bs-buckets-preview">
      ${q.buckets.map(name => `<div class="bs-bucket-chip">${esc(name)}</div>`).join('')}
    </div>
    <div class="bs-items-preview">
      ${q.items.map(item => `<div class="bs-item-chip">${esc(item.text)}</div>`).join('')}
    </div>
    <div class="disp-submitted">
      ${STATE.players.map((p, i) => `<div class="disp-submitted-chip ${v.submitted[i] ? 'done' : ''}" style="border-color:${p.color}">
        <span class="p-dot" style="background:${p.color}"></span>${esc(p.name)} ${v.submitted[i] ? '✓' : '…'}
      </div>`).join('')}
    </div>` : `
    <div class="bs-reveal-buckets bs-answer">
      ${q.buckets.map((name, bIdx) => `
        <div class="bs-reveal-bucket">
          <div class="bs-reveal-bucket-name">${esc(name)}</div>
          ${q.items.map((item, j) => v.correct[j] === bIdx ? `<div class="bs-reveal-item">${esc(item.text)}</div>` : '').join('')}
        </div>`).join('')}
    </div>
    <div class="bs-player-results" style="--cols:${resultColumns()}">
      ${STATE.players.map((p, i) => {
        const correctCount = v.answers[i].filter((b, j) => b === v.correct[j]).length;
        const cls = correctCount === q.items.length ? 'est-exact' : correctCount > 0 ? 'est-range' : 'est-miss';
        return `<div class="answer-result-row ${cls}">
          <div class="answer-result-head">
            <span class="p-dot" style="background:${p.color}"></span>
            <span class="est-name">${esc(p.name)}</span>
            <span class="est-pts">${v.points[i] > 0 ? '+' + v.points[i] : '—'}</span>
          </div>
          <div class="bs-reveal-buckets bs-player-buckets">
            ${q.buckets.map((name, bIdx) => `
              <div class="bs-reveal-bucket">
                <div class="bs-reveal-bucket-name">${esc(name)}</div>
                ${q.items.map((item, j) => v.answers[i][j] === bIdx
                  ? `<div class="bs-reveal-item ${v.correct[j] === bIdx ? 'correct' : 'wrong'}">${esc(item.text)}</div>`
                  : '').join('')}
              </div>`).join('')}
          </div>
        </div>`;
      }).join('')}
    </div>`;

  root.innerHTML = `
    <div class="tracker-screen">
      ${headerHTML()}
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
      </div>
      <div class="action-area">${body}</div>
      ${scoreBarHTML()}
    </div>`;
}

function renderClue() {
  const q = STATE.question;
  const v = STATE.view;
  const collecting = v.phase === 'collecting';

  const opts = q.options.map((text, i) => {
    const cls = collecting ? '' : (i === v.correct ? 'opt-correct' : 'opt-wrong');
    return `<div class="qs-opt ${cls}">
      <span class="opt-label">${OPT_LABELS[i]}</span>
      ${esc(text)}
      ${!collecting && i === v.correct ? '<span class="opt-check">✓</span>' : ''}
    </div>`;
  }).join('');

  const body = collecting ? `
    ${turnLineHTML(v, 'answer')}
    <div class="disp-submitted">
      ${STATE.players.map((p, i) => `<div class="disp-submitted-chip ${v.submitted[i] ? 'done' : ''}" style="border-color:${p.color}">
        <span class="p-dot" style="background:${p.color}"></span>${esc(p.name)} ${v.submitted[i] ? '✓' : '…'}
      </div>`).join('')}
    </div>` : `
    <div class="action-label">Results</div>
    <div class="player-buttons">
      ${STATE.players.map((p, i) => {
        const a = v.answers[i];
        const correct = a && a.choice === v.correct;
        const cluesTaken = a && a.cluesTaken;
        return `<div class="player-btn ${correct ? 'correct' : 'wrong'}" style="border-color:${p.color}">
          <span class="p-dot" style="background:${p.color}"></span>
          ${esc(p.name)}
          ${cluesTaken ? `<span class="player-answer">${cluesTaken} clue${cluesTaken === 1 ? '' : 's'}</span>` : ''}
          <span class="result-icon">${correct ? '✓ +' + v.points[i] : '✗'}</span>
        </div>`;
      }).join('')}
    </div>`;

  root.innerHTML = `
    <div class="tracker-screen">
      ${headerHTML()}
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
        <div class="qs-options">${opts}</div>
      </div>
      <div class="action-area">${body}</div>
      ${scoreBarHTML()}
    </div>`;
}

function renderSeq() {
  const q = STATE.question;
  const v = STATE.view;
  const collecting = v.phase === 'collecting';

  const opts = q.items.map(item => `<div class="qs-opt">${esc(item.text)}</div>`).join('');

  const body = collecting ? `
    ${turnLineHTML(v, 'answer')}
    <div class="disp-submitted">
      ${STATE.players.map((p, i) => `<div class="disp-submitted-chip ${v.submitted[i] ? 'done' : ''}" style="border-color:${p.color}">
        <span class="p-dot" style="background:${p.color}"></span>${esc(p.name)} ${v.submitted[i] ? '✓' : '…'}
      </div>`).join('')}
    </div>` : `
    <div class="seq-reveal-list seq-reveal-list-inline">
      ${v.correct.map((itemIdx, pos) => `<div class="seq-reveal-item"><span class="seq-num">${pos + 1}</span>${esc(q.items[itemIdx].text)}</div>`).join('')}
    </div>
    <div class="seq-player-results" style="--cols:${resultColumns()}">
      ${STATE.players.map((p, i) => {
        const correctCount = v.answers[i].filter((itemIdx, pos) => itemIdx === v.correct[pos]).length;
        const cls = correctCount === q.items.length ? 'est-exact' : correctCount > 0 ? 'est-range' : 'est-miss';
        return `<div class="answer-result-row ${cls}">
          <div class="answer-result-head">
            <span class="p-dot" style="background:${p.color}"></span>
            <span class="est-name">${esc(p.name)}</span>
            <span class="est-pts">${v.points[i] > 0 ? '+' + v.points[i] : '—'}</span>
          </div>
          <div class="seq-reveal-list seq-player-list">
            ${v.answers[i].map((itemIdx, pos) => {
              const isCorrect = itemIdx === v.correct[pos];
              return `<div class="seq-reveal-item ${isCorrect ? 'correct' : 'wrong'}"><span class="seq-num">${pos + 1}</span>${esc(q.items[itemIdx].text)}</div>`;
            }).join('')}
          </div>
        </div>`;
      }).join('')}
    </div>`;

  root.innerHTML = `
    <div class="tracker-screen">
      ${headerHTML()}
      <div class="question-box">
        <div class="question-text">${esc(q.question)}</div>
        ${collecting ? `<div class="qs-options qs-options-inline">${opts}</div>` : ''}
      </div>
      <div class="action-area">${body}</div>
      ${scoreBarHTML()}
    </div>`;
}

function renderQC() {
  const q = STATE.question;
  const v = STATE.view;
  const collecting = v.phase === 'collecting';

  const body = collecting ? `
    ${turnLineHTML(v, 'answer')}
    <div class="disp-submitted">
      ${STATE.players.map((p, i) => `<div class="disp-submitted-chip ${v.submitted[i] ? 'done' : ''}" style="border-color:${p.color}">
        <span class="p-dot" style="background:${p.color}"></span>${esc(p.name)} ${v.submitted[i] ? '✓' : '…'}
      </div>`).join('')}
    </div>` : `
    <div class="seq-reveal-list seq-reveal-list-inline">
      ${v.cards.map((item, j) => `<div class="seq-reveal-item"><span class="seq-num">${j + 1}</span>${esc(item)} — <strong style="color:var(--gold)">${v.correctButtons[j]}</strong></div>`).join('')}
    </div>
    <div class="seq-player-results" style="--cols:${resultColumns()}">
      ${STATE.players.map((p, i) => {
        const correctCount = v.answers[i].filter((ans, j) => ans === v.correctButtons[j]).length;
        const cls = correctCount === q.totalCards ? 'est-exact' : correctCount > 0 ? 'est-range' : 'est-miss';
        return `<div class="answer-result-row ${cls}">
          <div class="answer-result-head">
            <span class="p-dot" style="background:${p.color}"></span>
            <span class="est-name">${esc(p.name)}</span>
            <span class="est-pts">${v.points[i] > 0 ? '+' + v.points[i] : '—'}</span>
          </div>
          <div class="seq-reveal-list seq-player-list">
            ${v.answers[i].map((ans, j) => {
              const isCorrect = ans === v.correctButtons[j];
              return `<div class="seq-reveal-item ${isCorrect ? 'correct' : 'wrong'}"><span class="seq-num">${j + 1}</span>${esc(v.cards[j])} — ${ans === null ? '—' : ans}</div>`;
            }).join('')}
          </div>
        </div>`;
      }).join('')}
    </div>`;

  root.innerHTML = `
    <div class="tracker-screen">
      ${headerHTML()}
      <div class="question-box">
        <div class="question-text">${esc(q.prompt)}</div>
      </div>
      <div class="action-area">${body}</div>
      ${scoreBarHTML()}
    </div>`;
}

function renderGB() {
  const q = STATE.question;
  const v = STATE.view;
  const cur = v.done ? null : STATE.players[v.turnIdx];

  const tilesHTML = v.board.map(tile => {
    const shown = tile.correct !== undefined;
    const cls = shown ? (tile.correct ? 'tile-correct' : 'tile-wrong') : '';
    const claim = tile.claimedBy !== null
      ? `<span class="tile-claim" style="background:${STATE.players[tile.claimedBy].color}">${esc(STATE.players[tile.claimedBy].name)}</span>`
      : '';
    return `<div class="gb-tile ${cls} ${claim ? 'claimed' : ''}">${claim}${esc(tile.text)}</div>`;
  }).join('');

  const lockedNames = v.locked.map(i => STATE.players[i].name).join(', ');

  const turnArea = (v.done || v.foundCount >= v.totalCorrect)
    ? `<div class="turn-label done">Round complete!</div>`
    : `<div class="turn-label">
        <span class="p-dot" style="background:${cur.color}"></span>
        ${esc(cur.name)}'s pick
        ${lockedNames ? `<span class="locked-note">(${esc(lockedNames)} locked)</span>` : ''}
       </div>`;

  root.innerHTML = `
    <div class="tracker-screen">
      ${headerHTML()}
      <div class="gb-prompt">${esc(q.prompt)}</div>
      <div class="gb-status">
        ${turnArea}
        <div class="found-counter">${v.foundCount} / ${v.totalCorrect} found</div>
      </div>
      <div class="gb-board">${tilesHTML}</div>
      ${scoreBarHTML()}
    </div>`;
}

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
      ${isGameOver ? '' : '<div class="disp-hint">Next round starting soon…</div>'}
    </div>`;
}
