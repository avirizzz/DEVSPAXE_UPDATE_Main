// The checks and models behind the Docker, Kubernetes and pipeline blocks, plus the terminal's line editor helpers.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { checkDockerfile, parseDockerfile } from '../../src/lib/dockerfile.js';
import { starterFor, concreteName } from '../../src/lib/starterFiles.js';
import { analyzeManifests, applyCluster, tickCluster, containerExited, wrapKubeSnippet } from '../../src/lib/kube.js';
import { analyzePipeline, wrapPipelineSnippet } from '../../src/lib/pipeline.js';
import { isIncomplete, historyLine } from '../../src/lib/terminal/lineEditor.js';
import { unifiedHunks } from '../../src/lib/terminal/textDiff.js';

describe('Dockerfile', () => {
  test('parses continuations and stages', () => {
    const ins = parseDockerfile('FROM node:22 AS build\nRUN echo a \\\n  && echo b\nFROM alpine\nCOPY --from=build /app /app\n');
    assert.equal(ins.length, 4);
    assert.equal(ins[1].args, 'echo a && echo b');
    assert.equal(ins[3].flags.from, 'build');
    assert.equal(ins[3].stage, 1);
  });
  test('only real build errors block Run', () => {
    const secret = checkDockerfile('FROM node:22-alpine\nENV API_KEY=sk_live_1\nCMD ["node","a.js"]\n');
    assert.ok(secret.checks.some((k) => k.id === 'no-secrets' && !k.ok));
    assert.ok(!secret.checks.some((k) => k.blocks));
    const unknown = checkDockerfile('FROM alpine\nINSTALL curl\n');
    assert.ok(unknown.checks.some((k) => k.id === 'known' && k.blocks));
  });
  test('a snippet without FROM is a snippet', () => {
    assert.equal(checkDockerfile('RUN echo hi\n').snippet, true);
  });
  test('starter files for what a Dockerfile copies', () => {
    assert.equal(concreteName('package*.json'), 'package.json');
    assert.equal(concreteName('*.py'), 'main.py');
    assert.match(starterFor('package.json'), /"start": "node server\.js"/);
    assert.match(starterFor('entrypoint.sh'), /exec "\$@"/);
    assert.match(starterFor('Main.java'), /public class Main/);
  });
});

describe('Kubernetes', () => {
  test('selector mismatch is an error', () => {
    const a = analyzeManifests('apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  selector:\n    matchLabels:\n      app: web\n  template:\n    metadata:\n      labels:\n        app: wbe\n    spec:\n      containers:\n        - name: web\n          image: nginx:1.27\n');
    assert.ok(a.problems.some((p) => p.level === 'error' && /selector/.test(p.message)));
  });
  test('a lone container becomes a Pod', () => {
    const w = wrapKubeSnippet('name: hi\nimage: busybox:1.36\ncommand: ["echo", "hi"]\n');
    assert.equal(w.kind, 'container');
    assert.equal(analyzeManifests(w.text, { snippet: true }).problems.filter((p) => p.level === 'error').length, 0);
  });
  test('pods go Pending → Running, and a Never pod completes', () => {
    const a = analyzeManifests('apiVersion: v1\nkind: Pod\nmetadata:\n  name: hello\nspec:\n  restartPolicy: Never\n  containers:\n    - name: hello\n      image: busybox:1.36\n      command: ["echo", "hi"]\n');
    let c = applyCluster(a);
    for (let i = 0; i < 6; i++) c = tickCluster(c);
    assert.equal(c.workloads.hello.pods[0].phase, 'Running');
    c = containerExited(c, 'hello', 'hello', 0);
    assert.equal(c.workloads.hello.pods[0].phase, 'Completed');
  });
});

describe('pipelines', () => {
  test('a needs cycle is an error', () => {
    const a = analyzePipeline('on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    needs: b\n    steps:\n      - run: echo a\n  b:\n    runs-on: ubuntu-latest\n    needs: a\n    steps:\n      - run: echo b\n');
    assert.ok(a.problems.some((p) => p.level === 'error' && /cycle|circle|round/i.test(p.message)));
  });
  test('a single run: step is wrapped into a workflow', () => {
    const w = wrapPipelineSnippet('- run: echo hi\n');
    assert.ok(w.kind);
    const a = analyzePipeline(w.text, { snippet: true });
    assert.equal(a.problems.filter((p) => p.level === 'error').length, 0);
    assert.equal(a.jobs.length, 1);
  });
});

describe('terminal helpers', () => {
  test('unfinished commands keep the prompt open', () => {
    assert.equal(isIncomplete('for i in 1 2; do'), true);
    assert.equal(isIncomplete('echo "open'), true);
    assert.equal(isIncomplete('greet() {'), true);
    assert.equal(isIncomplete('cat <<EOF\nx'), true);
    assert.equal(isIncomplete('echo done'), false);
  });
  test('multi-line commands are kept as one history line', () => {
    assert.equal(historyLine('for i in 1 2; do\necho $i\ndone'), 'for i in 1 2; do echo $i; done');
  });
  test('unified diffs', () => {
    assert.equal(unifiedHunks('a\nb\nc\n', 'a\nB\nc\n'), '@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n');
    assert.equal(unifiedHunks('same\n', 'same\n'), '');
  });
});
