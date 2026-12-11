// The Theory of Computation diagrams: label syntax, checks, runs for every
// machine type, subset construction, minimisation and switching type.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  SAMPLES, parseLabel, tidyLabel, analyze, accepts, runMachine, subsetSteps, minimizeSteps,
  convertKind, transitionTable, formalParts, tokenize, typeForSnapshots, compile, EPS, BLANK,
} from '../../src/lib/automata.js';

const st = (id, extra = {}) => ({ id, name: id, x: 0, y: 0, ...extra });
const tr = (from, to, label, i) => ({ id: `t${i}`, from, to, label });
const machine = (kind, states, moves, start = states[0].id) => ({
  kind, start, states, transitions: moves.map(([f, t, l], i) => tr(f, t, l, i)),
});
const all = (m, inputs, want) => inputs.forEach((w) => assert.equal(accepts(m, w), want, `${m.kind} on "${w}"`));

describe('labels', () => {
  test('finite automata: symbols, aliases, ε only in an NFA', () => {
    assert.deepEqual(parseLabel('dfa', 'a, b').rules, [{ read: 'a' }, { read: 'b' }]);
    assert.equal(tidyLabel('nfa', 'a,eps  b'), 'a, ε, b');
    assert.match(parseLabel('dfa', 'ε').errors[0], /NFA/);
    assert.deepEqual(parseLabel('nfa', 'lambda').rules, [{ read: EPS }]);
  });
  test('PDA: read, pop → push in any common notation', () => {
    assert.deepEqual(parseLabel('pda', 'a, Z -> AZ; b,A/eps').rules, [
      { read: 'a', pop: 'Z', push: 'AZ' }, { read: 'b', pop: 'A', push: '' },
    ]);
    assert.equal(tidyLabel('pda', 'a,Z->AZ;eps , Z / Z'), 'a, Z → AZ; ε, Z → Z');
    assert.match(parseLabel('pda', 'a → b').errors[0], /read, pop/);
    assert.match(parseLabel('pda', 'a, ZZ → Z').errors[0], /one stack symbol/);
  });
  test('TM: read → write, move; shorthand keeps the symbol; blank aliases', () => {
    assert.deepEqual(parseLabel('tm', '0 → X, R').rules, [{ read: '0', write: 'X', move: 'R', keep: false }]);
    assert.deepEqual(parseLabel('tm', '0, Y → R').rules.map((r) => [r.read, r.write, r.keep]), [['0', '0', true], ['Y', 'Y', true]]);
    assert.equal(parseLabel('tm', '_ → L').rules[0].read, BLANK);
    assert.equal(tidyLabel('tm', '_ -> 1,L'), '␣ → 1, L');
    assert.match(parseLabel('tm', '0 → X, Q').errors[0], /L, R or S/);
  });
  test('input splitting', () => {
    assert.deepEqual(tokenize('abba'), ['a', 'b', 'b', 'a']);
    assert.deepEqual(tokenize('10 11 0'), ['10', '11', '0']);
    assert.deepEqual(tokenize('eps'), []);
    assert.deepEqual(tokenize('ifthen', ['if', 'then']), ['if', 'then']);
  });
});

describe('samples run the way their captions say', () => {
  test('DFA: ends in ab', () => {
    all(SAMPLES.dfa, ['ab', 'abab', 'bbab', 'aab'], true);
    all(SAMPLES.dfa, ['', 'a', 'ba', 'abb', 'abba'], false);
  });
  test('NFA: ends in 01', () => {
    all(SAMPLES.nfa, ['01', '1101', '0001'], true);
    all(SAMPLES.nfa, ['', '0', '10', '011'], false);
  });
  test('PDA: 0ⁿ1ⁿ', () => {
    all(SAMPLES.pda, ['01', '0011', '000111'], true);
    all(SAMPLES.pda, ['', '0', '001', '011', '0101', '10'], false);
  });
  test('TM: 0ⁿ1ⁿ', () => {
    all(SAMPLES.tm, ['01', '0011', '000111'], true);
    all(SAMPLES.tm, ['0', '001', '011', '0101', '10'], false);
  });
  test('every sample is free of problems', () => {
    Object.values(SAMPLES).forEach((m) => {
      const bad = analyze(m).issues.filter((i) => i.level !== 'note');
      assert.deepEqual(bad, [], m.kind);
    });
  });
});

describe('runs record readable steps', () => {
  test('DFA steps: start, one per symbol, verdict', () => {
    const steps = runMachine(SAMPLES.dfa, 'ab');
    assert.equal(steps.length, 4);
    assert.deepEqual(steps[1].run.active, ['s1']);
    assert.deepEqual(steps[1].run.taken, ['t1']);
    assert.equal(steps.at(-1).run.verdict, 'accept');
    assert.ok(steps.every((s) => s.caption && s.states.length === 3 && !s.view));
  });
  test('NFA follows ε-moves', () => {
    const m = machine('nfa', [st('a'), st('b'), st('c', { accept: true })], [['a', 'b', 'ε'], ['b', 'c', 'x']]);
    const steps = runMachine(m, 'x');
    assert.deepEqual(steps[0].run.active, ['a', 'b']);
    assert.equal(steps.at(-1).run.verdict, 'accept');
  });
  test('PDA accept by empty stack; stack shown top first', () => {
    const m = { ...machine('pda', [st('p')], [['p', 'p', '(, ε → (; ), ( → ε']]) };
    assert.equal(accepts(m, '(())', { acceptBy: 'empty', bottom: '' }), true);
    assert.equal(accepts(m, '(()', { acceptBy: 'empty', bottom: '' }), false);
    const steps = runMachine(m, '((', { acceptBy: 'empty', bottom: '' });
    assert.deepEqual(steps.at(-1).run.stack, ['(', '(']);
  });
  test('a looping TM stops with a note instead of hanging', () => {
    const m = machine('tm', [st('a'), st('b', { accept: true })], [['a', 'a', '␣ → R; 0 → R']]);
    const steps = runMachine(m, '0');
    assert.equal(steps.at(-1).run.verdict, undefined);
    assert.match(steps.at(-1).caption, /may run forever/);
  });
  test('helpful errors before running', () => {
    assert.throws(() => runMachine({ ...SAMPLES.dfa, start: null }, 'a'), /start state/);
    assert.throws(() => runMachine({ ...SAMPLES.dfa, transitions: [tr('s0', 's1', '', 0)] }, 'a'), /Fix the label/);
  });
});

describe('checks', () => {
  test('DFA: nondeterminism is an error, missing moves a warning', () => {
    const m = machine('dfa', [st('p'), st('q', { accept: true })], [['p', 'q', 'a'], ['p', 'p', 'a, b']]);
    const { issues } = analyze(m);
    assert.ok(issues.some((i) => i.level === 'error' && /2 moves on a/.test(i.text)));
    assert.ok(issues.some((i) => i.level === 'warn' && /Not complete/.test(i.text)));
  });
  test('unreachable states and missing start are reported', () => {
    const m = machine('nfa', [st('p'), st('q', { accept: true }), st('r')], [['p', 'q', 'a']]);
    assert.ok(analyze(m).issues.some((i) => /reached/.test(i.text) && i.state === 'r'));
    assert.ok(analyze({ ...m, start: null }).issues.some((i) => i.level === 'error' && /start/.test(i.text)));
  });
});

describe('constructions', () => {
  test('subset construction gives an equivalent DFA, built one move per step', () => {
    const steps = subsetSteps(SAMPLES.nfa);
    const dfa = steps.at(-1);
    assert.equal(dfa.kind, 'dfa');
    assert.equal(dfa.states.length, 3);
    assert.equal(steps[0].states.length, 1);
    assert.deepEqual(analyze(dfa).issues.filter((i) => i.level !== 'note'), []);
    ['', '0', '01', '1101', '011', '0001'].forEach((w) => assert.equal(accepts(dfa, w), accepts(SAMPLES.nfa, w), w));
  });
  test('subset construction handles ε and adds the ∅ trap', () => {
    // from {b}, nothing reads 0 → ∅
    const m = machine('nfa', [st('a'), st('b', { accept: true })], [['a', 'b', 'ε, 0'], ['b', 'b', '1']]);
    const dfa = subsetSteps(m).at(-1);
    assert.equal(dfa.states[0].name, '{a,b}');
    assert.ok(dfa.states.some((s) => s.name === '∅'));
    ['', '1', '0', '01', '011'].forEach((w) => assert.equal(accepts(dfa, w), true, w));
    ['00', '010'].forEach((w) => assert.equal(accepts(dfa, w), false, w));
  });
  test('minimising merges equivalent states and keeps the language', () => {
    // q1 and q2 behave the same: both accept, both loop on everything
    const m = machine('dfa', [st('q0'), st('q1', { accept: true }), st('q2', { accept: true })],
      [['q0', 'q1', 'a'], ['q0', 'q2', 'b'], ['q1', 'q1', 'a, b'], ['q2', 'q2', 'a, b']]);
    const min = minimizeSteps(m).at(-1);
    assert.equal(min.states.length, 2);
    ['', 'a', 'b', 'ab', 'ba'].forEach((w) => assert.equal(accepts(min, w), accepts(m, w), w));
  });
  test('the sample DFA is already minimal', () => {
    assert.equal(minimizeSteps(SAMPLES.dfa).at(-1).states.length, 3);
  });
});

describe('switching type keeps the drawing', () => {
  test('DFA → NFA keeps labels; → PDA and → TM rewrite them', () => {
    assert.deepEqual(convertKind(SAMPLES.dfa, 'nfa').data.transitions, SAMPLES.dfa.transitions);
    const pda = convertKind(SAMPLES.dfa, 'pda');
    assert.equal(pda.lossy, false);
    assert.equal(pda.data.transitions[1].label, 'a, ε → ε');
    all(pda.data, ['ab', 'abab'], true);
    assert.equal(convertKind(SAMPLES.dfa, 'tm').data.transitions[1].label, 'a → R');
  });
  test('PDA → DFA is lossy and keeps the input symbols', () => {
    const r = convertKind(SAMPLES.pda, 'dfa');
    assert.equal(r.lossy, true);
    assert.equal(r.data.transitions[0].label, '0');
  });
  test('steps are filed under their machine type only when they agree', () => {
    assert.equal(typeForSnapshots([{ kind: 'dfa' }, { kind: 'dfa' }]), 'dfa');
    assert.equal(typeForSnapshots([{ kind: 'dfa' }, { kind: 'nfa' }]), null);
    assert.equal(typeForSnapshots([{ items: [] }]), null);
  });
});

describe('table and formal definition', () => {
  test('DFA table marks start and accepting rows', () => {
    const t = transitionTable(SAMPLES.dfa);
    assert.deepEqual(t.columns, ['a', 'b']);
    assert.deepEqual(t.rows[0].cells.map((c) => c.text), ['q1', 'q0']);
    assert.equal(t.rows[0].start, true);
    assert.equal(t.rows[2].accept, true);
  });
  test('TM alphabets: Σ is what is read but never written', () => {
    const g = compile(SAMPLES.tm);
    assert.deepEqual(g.sigma, ['0', '1']);
    assert.deepEqual(g.gamma, ['0', '1', 'X', 'Y', BLANK]);
    assert.equal(formalParts(SAMPLES.tm).parts.find((p) => p[0] === 'F')[1], '{q4}');
  });
});

describe('round two: notation, symbol boxes, grid table, blank slate, export', async () => {
  const { formatLabel, labelToRows, rowsToLabel, transitionGrid, EMPTY, exampleFor, notationOf } = await import('../../src/lib/automata.js');
  const { automatonSvg } = await import('../../src/components/diagrams/automatonGeometry.js');
  const { DIAGRAM_TEMPLATES } = await import('../../src/components/diagrams/templates.js');

  test('labels show as a/X, R by default and a → X, R on request', () => {
    assert.equal(notationOf({}), 'slash');
    assert.equal(formatLabel('tm', '0 → X, R; Y → R'), '0/X, R; Y/Y, R');
    assert.equal(formatLabel('tm', '0/X,R', 'arrow'), '0 → X, R');
    assert.equal(formatLabel('pda', '0, Z → 0Z'), '0, Z/0Z');
    assert.equal(formatLabel('pda', 'a,Z/eps', 'arrow'), 'a, Z → ε');
    all(machine('tm', [st('a'), st('b', { accept: true })], [['a', 'b', '0/X,R']]), ['0'], true);
  });
  test('labels split into one box per symbol and join back', () => {
    assert.deepEqual(labelToRows('dfa', 'a, b'), [['a', 'b']]);
    assert.deepEqual(labelToRows('tm', '0 → X, R; Y → R'), [['0', 'X', 'R'], ['Y', 'Y', 'R']]);
    assert.deepEqual(labelToRows('pda', 'a, Z → AZ'), [['a', 'Z', 'AZ']]);
    assert.equal(labelToRows('pda', 'nonsense'), null);
    assert.equal(rowsToLabel('nfa', [['a', '', 'eps']]), 'a, ε');
    assert.equal(rowsToLabel('tm', [['0', 'X', 'r'], ['Y', '', ''], ['', '', '']]), '0/X, R; Y/Y, R');
    assert.equal(rowsToLabel('pda', [['a', '', '']], 'arrow'), 'a, ε → ε');
  });
  test('the TM table is states × symbols with (next, write, move) cells, like on paper', () => {
    const t = transitionGrid(SAMPLES.tm);
    assert.deepEqual(t.columns, ['0', '1', 'X', 'Y', BLANK]);
    assert.equal(t.rows[0].cells[0].text, '(q1, X, R)');
    assert.equal(t.rows[1].cells[1].text, '(q2, Y, L)');
    assert.equal(t.rows[3].cells[4].text, '(q4, ␣, R)');
    assert.equal(t.rows[0].cells[1].empty, true);
    const p = transitionGrid(SAMPLES.pda);
    assert.ok(p.columns.includes('0, Z') && p.columns.includes('ε, Z'));
  });
  test('new diagrams start empty; the example is separate', () => {
    ['dfa', 'nfa', 'pda', 'tm'].forEach((k) => {
      assert.deepEqual(DIAGRAM_TEMPLATES[k].defaultData.states, []);
      assert.ok(exampleFor(k).states.length > 0 && !('kind' in exampleFor(k)));
    });
    assert.equal(EMPTY.tm.kind, 'tm');
  });
  test('export SVG is dark by default and light on request', () => {
    const dark = automatonSvg(SAMPLES.dfa);
    assert.match(dark, /^<svg xmlns/);
    assert.match(dark, /fill="#000000"/);
    assert.match(automatonSvg(SAMPLES.dfa, { theme: 'light' }), /fill="#ffffff"/);
    assert.match(automatonSvg(SAMPLES.tm), /0\/X, R/);
    assert.equal(automatonSvg(EMPTY.dfa), null);
  });
});
