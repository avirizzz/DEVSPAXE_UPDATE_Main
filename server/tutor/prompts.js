// Tutor prompt files, read once at module load. A missing file or a
// malformed ladder throws here, so a bad deploy fails at startup rather
// than on a student's first request.
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, 'prompts');
const read = (name) => fs.readFileSync(path.join(DIR, name), 'utf8').trim();

const ladder = JSON.parse(read('ladder.json'));
for (let i = 0; i <= 6; i++) {
  const step = ladder[String(i)];
  if (!step || typeof step.label !== 'string' || typeof step.instruction !== 'string') {
    throw new Error(`tutor/prompts/ladder.json: level ${i} needs a label and an instruction`);
  }
}
Object.freeze(ladder);
Object.values(ladder).forEach(Object.freeze);

module.exports = Object.freeze({
  base: read('system.base.md'),
  modes: Object.freeze({
    tutor: read('mode.tutor.md'),
    examiner: read('mode.examiner.md'),
    reviewer: read('mode.reviewer.md'),
  }),
  debug: read('debug.md'),
  explain: read('explain.md'),
  ladder,
  guard: read('guard.md'),
  route: read('route.md'),
});
