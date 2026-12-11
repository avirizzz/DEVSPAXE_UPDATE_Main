// One-off build helper: asks the app's Groq model which pattern each Daily
// Challenge DSA problem belongs to, and caches the answers in
// client/scripts/dsa_patterns.json (read by client/scripts/build_challenges.py).
//
//   cd server && node scripts/classify-challenges.js     (then rerun the .py)
//
// Uses GROQ_API_KEY from server/.env via dotenv; the key is never printed.
// Already-classified ids are skipped, so it can be rerun after a rate limit.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { chat } = require('../tutor/groq');

const ROOT = path.join(__dirname, '..', '..');
const SRC = path.join(ROOT, 'client', 'src', 'data', 'challenges', 'dsa.json');
const OUT = path.join(ROOT, 'client', 'scripts', 'dsa_patterns.json');
const PATTERNS = ['Arrays & Hashing', 'Strings', 'Two Pointers', 'Sliding Window', 'Stack & Queue', 'Binary Search',
  'Linked List', 'Trees', 'Advanced Trees', 'Tries', 'Heap / Priority Queue', 'Backtracking', 'Graphs', 'Advanced Graphs',
  '1-D Dynamic Programming', '2-D Dynamic Programming', 'Greedy', 'Intervals', 'Math & Geometry', 'Bit Manipulation'];
const BATCH = 20;
const MODELS = require('../tutor/models.json').reply;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY missing in server/.env');
  const items = JSON.parse(fs.readFileSync(SRC, 'utf8'));
  const done = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
  const todo = items.filter((x) => !PATTERNS.includes(done[x.id]));
  console.log(`${items.length} problems, ${todo.length} to classify`);

  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    const list = batch.map((x) => `${x.id} | ${x.title} | ${x.description.slice(0, 320).replace(/\s+/g, ' ')}`).join('\n');
    const messages = [
      { role: 'system', content: `Classify each coding problem into exactly one study pattern — the technique a student should use to solve it (e.g. a problem on a sorted array solved by halving is "Binary Search"; AVL/red-black/segment/Fenwick trees are "Advanced Trees"; shortest path/MST/topological sort are "Advanced Graphs"). Allowed patterns: ${PATTERNS.join('; ')}. Reply with a JSON object mapping each id to its pattern string, nothing else.` },
      { role: 'user', content: list },
    ];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const r = await chat({ models: MODELS, messages, maxTokens: 1500, temperature: 0, apiKey, timeoutMs: 60000, responseFormat: { type: 'json_object' } });
        const got = JSON.parse(r.text);
        let n = 0;
        for (const x of batch) if (PATTERNS.includes(got[x.id])) { done[x.id] = got[x.id]; n += 1; }
        fs.writeFileSync(OUT, JSON.stringify(done, null, 1));
        console.log(`batch ${i / BATCH + 1}: ${n}/${batch.length} (${r.model})`);
        break;
      } catch (e) {
        const wait = (e.retryAfterSec || 20) * 1000;
        console.log(`batch ${i / BATCH + 1} failed (${e.code || e.message}); retry in ${wait / 1000}s`);
        await sleep(wait);
      }
    }
    await sleep(2500);
  }
  console.log(`classified ${Object.keys(done).length}/${items.length} -> ${path.relative(ROOT, OUT)}`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
