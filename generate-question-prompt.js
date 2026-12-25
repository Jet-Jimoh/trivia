// Regenerates Question-Creation.md from the settings below.
// Edit CATEGORIES / QUESTIONS_PER_CATEGORY, then run:
//   node generate-question-prompt.js

const fs = require('fs');
const path = require('path');

// ─── Configure here ─────────────────────────────────────────────────────────
const CATEGORIES = ['Science', 'Geography', 'Sports & Entertainment', 'History', 'Nature', 'Arts & Literature', 'Pop Culture'];
const QUESTIONS_PER_CATEGORY = 16;
// ─────────────────────────────────────────────────────────────────────────────

if (CATEGORIES.length === 0) throw new Error('CATEGORIES must have at least one entry');
if (!Number.isInteger(QUESTIONS_PER_CATEGORY) || QUESTIONS_PER_CATEGORY < 1) {
  throw new Error('QUESTIONS_PER_CATEGORY must be a positive integer');
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const numberWord = n => NUMBER_WORDS[n] || String(n);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const totalPerMode = CATEGORIES.length * QUESTIONS_PER_CATEGORY;
const categoryList = CATEGORIES.map(c => `- **${c.toUpperCase()}**`).join('\n');

const md = `# Question Creation Prompt

Please generate a comprehensive, production-ready JSON question bank for my trivia app. I need you to create balanced, well-researched, and engaging questions evenly distributed across ${numberWord(CATEGORIES.length)} core categories:

${categoryList}
Set the difficulty to **MEDIUM** (challenging enough to make players think, but accessible without overly obscure trivia). Ensure all facts and numerical values are 100% accurate.

---

## ⚠️ Crucial Guidelines & Constraints

### 1. Avoid Obvious Answers & Clues in Option Names

Do not give away the answer through option phrasing or names.

- **Bad Example:** _"Which of these is NOT an acid?"_ with options \`['Hydrochloric Acid', 'Battery Acid', 'Helium', 'Lemon Juice']\`. (Two options are immediately eliminated because "Acid" is in their names).
- **Good Example:** Keep all options in the same functional or semantic category so every choice looks plausible.

### 2. Prevent Cross-Question Clues

Do not include any question that reveals the answer to another question in the bank.

- _Example:_ If a Fact or Fiction question asks, _"Fact or Fiction: American Mahjong is played with 144 tiles,"_ do NOT include an Estimation question asking, _"How many tiles are in an American Mahjong set?"_

### 3. Balanced Category & Mode Distribution

- Generate **exactly ${totalPerMode} complete question objects** for **EACH** game mode.
- Distribute these ${totalPerMode} questions evenly across the ${numberWord(CATEGORIES.length)} requested categories (**${plural(QUESTIONS_PER_CATEGORY, 'question')} per category per mode**).

### 4. Strict Output Formatting

- Output valid, syntactically correct JSON/JavaScript array objects that can directly overwrite existing data.
- Do not include explanatory text before or after the code block.
- Delete/replace any existing questions in the question bank file.

### 5. Review Before Finalizing

- After generating all questions, reread every single one and check it back against Guidelines 1–4 above.
- Confirm no option names or wording give away the answer, no question spoils the answer to another question in the bank, the category/mode distribution is exactly balanced, and the output format is strictly correct.
- Fix any violations you find before giving your final answer.

## Notes

- Bucket sort doesn't have to be 3 and 3. You can do 4 and 2 so that process of elimination can't be used
- Sequential Scale should have 5 items per question, not 4.
- Quick Click should list 8 cards per question, 4 YES and 4 NO (the example below is shortened). The game deals a random 5 of them, so the mix can't be predicted. If fewer than 4 YES cards exist, add extra NO cards instead.

---

## 📋 Example Questions

The following examples show the expected object format and quality bar for four of the modes (using placeholder categories). Follow the same structure — adjusted to your assigned categories above — for every question you generate.

**Clue Pyramid**

\`\`\`json
{
  "category": "SPACE/ASTRONOMY",
  "question": "Identify this celestial object using the clues.",
  "clues": [
    { "text": "Clue 1 (100 pts): I am the brightest object in our night sky after the Moon.", "points": 100 },
    { "text": "Clue 2 (75 pts): My atmosphere is mostly carbon dioxide with thick clouds of sulfuric acid.", "points": 75 },
    { "text": "Clue 3 (50 pts): I rotate in the opposite direction to most other planets in the solar system.", "points": 50 },
    { "text": "Clue 4 (25 pts): I am often referred to as Earth's 'sister planet'.", "points": 25 }
  ],
  "options": ["Mars", "Venus", "Jupiter", "Mercury"],
  "correct": 1
}
\`\`\`

**Fact or Fiction**

\`\`\`json
{
  "category": "GEOGRAPHY",
  "question": "Fact or Fiction: The continent of Australia is wider than the diameter of the Moon.",
  "options": ["Fact", "Fiction"],
  "correct": 0
}
\`\`\`

**Quick Click**

\`\`\`js
{
  category: 'NATURE',
  prompt: 'Is this animal a marsupial?',
  rounds: [
    { item: 'Koala',           correctButton: 'YES' },
    { item: 'Hedgehog',        correctButton: 'NO'  },
    { item: 'Red Kangaroo',    correctButton: 'YES' },
    { item: 'Platypus',        correctButton: 'NO'  },
    { item: 'Tasmanian Devil', correctButton: 'YES' }
  ]
}
\`\`\`

**Sequential Scale**

\`\`\`js
{
  category: 'GEOGRAPHY',
  question: 'Sort these global bodies of water by their maximum depth from SHALLOWEST to DEEPEST',
  items: [
    { text: 'Lake Erie', value: 210 },
    { text: 'Persian Gulf', value: 295 },
    { text: 'Baltic Sea', value: 1506 },
    { text: 'Lake Superior', value: 1333 }
  ]
}
\`\`\`

---

## 🎯 Difficulty Calibration — Avoid These

The examples below illustrate difficulty misses to avoid — do not reuse their subject matter, they're here to calibrate the MEDIUM difficulty bar only.

**Too Easy**

_Sequential Scale — the ordering is common knowledge; no real thought required:_

\`\`\`js
{
  category: 'NATURE',
  question: 'Sort these land animals by their maximum top sprinting speed from SLOWEST to FASTEST',
  items: [
    { text: 'Domestic Cat', value: 30 },
    { text: 'Grizzly Bear', value: 35 },
    { text: 'Greyhound', value: 45 },
    { text: 'Cheetah', value: 70 }
  ]
}
\`\`\`

_Bucket Sort — exactly 3 answers in each bucket, and every item is unambiguously tied to its continent:_

\`\`\`js
{
  category: 'GEOGRAPHY',
  question: 'Sort these geographic features into their correct continent bucket!',
  buckets: ['Africa', 'South America'],
  items: [
    { text: 'Nile River', bucketIndex: 0 },
    { text: 'Amazon Rainforest', bucketIndex: 1 },
    { text: 'Sahara Desert', bucketIndex: 0 },
    { text: 'Andes Mountains', bucketIndex: 1 },
    { text: 'Mount Kilimanjaro', bucketIndex: 0 },
    { text: 'Lake Titicaca', bucketIndex: 1 }
  ]
}
\`\`\`

**Too Hard**

_Estimation — requires recalling an exact statistic most players have no realistic way to narrow down:_

\`\`\`js
{
  category: 'GEOGRAPHY',
  question: 'What is the approximate length (in miles) of the Nile River',
  correctAnswer: 4132,
  acceptableRange: [4000, 4300]
}
\`\`\`

_Estimation — same issue, an overly specific/obscure numeric fact:_

\`\`\`js
{
  category: 'NATURE',
  question: 'What is the average gestation period (in days) of an African elephant',
  correctAnswer: 645,
  acceptableRange: [600, 660]
}
\`\`\`

---

## 🚀 Execution Task

Write these questions directly into my app's question bank file, completely overwriting and replacing any existing questions.
`;

const outPath = path.join(__dirname, 'Question-Creation.md');
fs.writeFileSync(outPath, md.replace(/\n/g, '\r\n')); // match the file's existing CRLF line endings
console.log(`Wrote ${outPath}`);
console.log(`${CATEGORIES.length} categories × ${QUESTIONS_PER_CATEGORY} question(s) each = ${totalPerMode} questions per game mode (${totalPerMode * 8} total across all 8 modes).`);
