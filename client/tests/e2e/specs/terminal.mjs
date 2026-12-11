import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: 'new' });
const page = await browser.newPage(); await page.setViewport({ width: 1300, height: 900 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
let fail = 0; const ok = (c, m, screenText) => { console.log(c ? 'PASS' : 'FAIL', m); if (!c) { fail++; if (screenText) console.log(`   screen:\n${screenText.split('\n').slice(-14).map((l) => `   | ${l}`).join('\n')}`); } };
await page.goto(process.env.E2E_LAB + 'term.html', { waitUntil: 'networkidle0' });
const screen = () => page.evaluate(() => { const v = [...document.querySelectorAll('.term-scope [aria-hidden="false"] .xterm-rows > div')]; return v.map((d) => d.textContent.replace(/ /g, ' ')).join('\n'); });
const until = async (re, ms = 30000) => { const t0 = Date.now(); let s = ''; while (Date.now() - t0 < ms) { s = await screen(); if (re.test(s)) return s; await new Promise((r) => setTimeout(r, 150)); } return s; };
const focus = () => page.evaluate(() => document.querySelector('.term-scope [aria-hidden="false"] .xterm-helper-textarea')?.focus());
const type = async (text, enter = true) => { await focus(); await page.keyboard.type(text, { delay: 2 }); if (enter) await page.keyboard.press('Enter'); };
const ctrl = async (k) => { await focus(); await page.keyboard.down('Control'); await page.keyboard.press(k); await page.keyboard.up('Control'); };
const run = async (cmd, re, ms) => { await type('clear'); await until(/\$\s*$/m, 5000); await type(cmd); return until(re, ms); };
const PROMPT = /student@devspaxe:\S*\$\s*$/m;

let s = await until(/student@devspaxe:~\$/, 60000);
ok(/DEVSPAXE Linux/.test(s) && /student@devspaxe:~\$/.test(s), 'boots to a prompt with a welcome');
s = await run('echo hello && pwd && whoami', /\/home\/student[\s\S]*student/);
ok(/hello\n\/home\/student\nstudent/.test(s), 'echo / pwd / whoami');
s = await run('ls examples', /hello\.py/);
ok(/hello\.py/.test(s) && /docker/.test(s), 'ls shows the examples');
s = await run('for i in 1 2 3; do echo "n$i"; done | tail -n 2', /n3/);
ok(/n2\nn3/.test(s) && !/n1\n/.test(s.split('tail')[1] || ''), 'loop + pipe');
await type('clear'); await until(/\$\s*$/m);
await focus(); await page.keyboard.type('ech'); await page.keyboard.press('Tab'); await page.keyboard.type('tabbed'); await page.keyboard.press('Enter');
s = await until(/^tabbed$/m, 5000);
ok(/^tabbed$/m.test(s), 'Tab completes a command name');
await type('clear'); await until(/\$\s*$/m);
await focus(); await page.keyboard.type('cat examples/he'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
s = await until(/hello\.c\s+hello\.cpp/, 5000);
ok(/hello\.c\s+hello\.cpp/.test(s), 'double Tab lists matching files');
await ctrl('c');
await type('clear'); await until(/\$\s*$/m);
await focus(); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
s = await until(/\$ cat examples\/he/, 3000);
ok(/\$ (cat examples\/he|echo tabbed)/.test(s), 'Up arrow recalls history: ' + (s.match(/\$ .*$/m) || [''])[0]);
await ctrl('c');
s = await run('if true; then\necho multi\nfi', /^multi$/m, 5000);
ok(/^multi$/m.test(s) && /^> /m.test(s), 'multi-line if continues with > and runs');
s = await run('read -p "Name? " n; echo "hi $n"', /Name\? $/m, 5000);
await type('Ada');
s = await until(/hi Ada/, 5000);
ok(/hi Ada/.test(s), 'read -p asks and reads a typed line');
s = await run('cat > typed.txt', /cat > typed\.txt\n/, 3000);
await type('line one'); await type('line two'); await ctrl('d');
s = await until(PROMPT, 5000);
s = await run('cat typed.txt', /line two/);
ok(/line one\nline two/.test(s), 'cat > file reads the keyboard until Ctrl+D');
s = await run('sleep 30; echo nope', /sleep 30/, 3000);
await new Promise((r) => setTimeout(r, 500)); await ctrl('c');
s = await until(/\^C[\s\S]*student@devspaxe/, 5000);
ok(/\^C/.test(s) && !/^nope$/m.test(s), 'Ctrl+C stops sleep (and the rest of the line)');
s = await run('while true; do :; done', /done/, 3000);
await new Promise((r) => setTimeout(r, 800)); await ctrl('c');
s = await until(/\^C[\s\S]*student@devspaxe/, 5000);
ok(/\^C/.test(s), 'Ctrl+C stops an endless loop');

// Python
s = await run('cd examples && python3 hello.py', /What's your name\? /, 90000);
ok(/What's your name\?/.test(s), 'python input() prompt shows');
await type('Grace');
s = await until(/loop 2/, 20000);
ok(/Hello, Grace!/.test(s) && /loop 2/.test(s), 'python reads typed input and finishes');
s = await run('python3 -c "import sys; print(sum(range(10)), sys.argv)" a b', /45/, 20000);
ok(/45 \['-c', 'a', 'b'\]/.test(s), 'python3 -c with argv');
s = await run('python3', />>> $/m, 20000);
ok(/Python 3\.\d+/.test(s), 'python REPL banner');
await type('x = 6'); await until(/>>> $/m); await type('x * 7');
s = await until(/^42$/m, 10000);
ok(/^42$/m.test(s), 'REPL evaluates');
await type('for i in range(2):'); await until(/\.\.\. $/m, 5000); await type('    print("r", i)'); await type('');
s = await until(/r 1/, 10000);
ok(/r 0\nr 1/.test(s), 'REPL multi-line block');
await type('exit()');
s = await until(PROMPT, 10000);
ok(PROMPT.test(s), 'exit() leaves the REPL');
s = await run('echo "print(open(\'data.txt\').read().upper())" > up.py && echo abc > data.txt && python3 up.py && python3 -c "open(\'out.txt\',\'w\').write(\'FROM\'+\' PY\')" && cat out.txt', /^FROM PY/m, 30000);
ok(/^ABC$/m.test(s) && /^FROM PY/m.test(s), 'python reads and writes files in the terminal’s folder');

// Node
s = await run('node hello.js', /Hello from Node v\d+/, 60000);
ok(/Hello from Node v\d+/.test(s), 'node runs a file');
s = await run('node', /^> $/m, 30000);
await type('[1,2,3].map(x => x * 2)');
s = await until(/\[ 2, 4, 6 \]/, 10000);
ok(/\[ 2, 4, 6 \]/.test(s), 'node REPL is interactive (pty)');
await type('.exit');
s = await until(PROMPT, 10000);

// C / C++ / Java (compiled on the server)
s = await run('gcc hello.c -o sq && echo 7 | ./sq', /squared is 49/, 60000);
ok(/7 squared is 49/.test(s), 'gcc + ./sq with piped input: ' + s.split('\n').slice(-3).join(' | '));
s = await run('g++ hello.cpp && ./a.out', /^20$/m, 60000);
ok(/^30\n10\n20$/m.test(s), 'g++ → ./a.out');
s = await run("printf 'int main(){ return x; }\\n' > bad.cpp; g++ bad.cpp", /error/, 60000);
ok(/bad\.cpp:1:\d+: error/.test(s), 'compiler errors name your file: ' + (s.match(/bad\.cpp:\S+ error[^\n]*/) || [''])[0]);
s = await run('javac Hello.java && java Hello', /Hello from Java!/, 60000);
ok(/Hello from Java!/.test(s) && !/error/.test(s), 'javac + java');
s = await run('gcc hello.c -o sq2 && ./sq2', /A number: /, 60000);
ok(/A number:\s*$/m.test(s), 'a compiled C program asks, live — the prompt shows before you type', s);
await type('9');
s = await until(/81/, 30000);
ok(/9 squared is 81/.test(s), '…and gets the line you typed');
s = await run("printf 'import java.util.Scanner;\\npublic class Ask { public static void main(String[] a) { Scanner s = new Scanner(System.in); System.out.print(\"First: \"); int x = s.nextInt(); System.out.print(\"Second: \"); int y = s.nextInt(); System.out.println(\"sum \" + (x + y)); } }\\n' > Ask.java && javac Ask.java && java Ask", /First: /, 90000);
await type('20');
s = await until(/Second: /, 30000);
ok(/First: 20\nSecond:\s*$/m.test(s), 'Java Scanner asks twice, one line at a time', s);
await type('22');
s = await until(/sum 42/, 30000);
ok(/sum 42/.test(s), '…and finishes with both answers', s);
s = await run("printf '#include <stdio.h>\\nint main(void){ for(;;){} }\\n' > spin.c && gcc spin.c -o spin && ./spin", /spin\n?$/m, 60000);
await new Promise((r) => setTimeout(r, 2500)); await ctrl('c');
s = await until(/\^C[\s\S]*student@devspaxe/, 15000);
ok(/\^C/.test(s) && PROMPT.test(s), 'Ctrl+C stops a program running on the server');

// shell functions, aliases, ~/.bashrc
s = await run('greet() { echo "hi $1 ($# args)"; }; greet Ada Lovelace', /hi Ada \(2 args\)/, 5000);
ok(/hi Ada \(2 args\)/.test(s), 'define and call a shell function');
s = await run('type greet && alias ll2="ls -1" && ll2 docker', /hello\.txt/, 5000);
ok(/greet is a function/.test(s) && /Dockerfile\nhello\.txt/.test(s), 'type / alias work', s);
s = await run('mkcd fresh-dir && pwd', /fresh-dir$/m, 5000);
ok(/\/fresh-dir$/m.test(s), '~/.bashrc functions are there when the terminal starts (mkcd)');
await type('cd ~/examples');
s = await run('for f in hello.py hello.c Dockerfile; do case $f in *.py) echo "$f python";; *.c) echo "$f C";; *) echo "$f other";; esac; done', /Dockerfile other/, 5000);
ok(/hello\.py python\nhello\.c C\nDockerfile other/.test(s), 'case … esac');

// git
s = await run('mkdir -p ~/repo && cd ~/repo && git init && echo "v1" > notes.txt && git add . && git commit -m "first"', /root-commit/, 60000);
ok(/Initialized empty Git repository/.test(s) && /\[main \(root-commit\) [0-9a-f]{7}\] first/.test(s), 'git init / add / commit', s);
s = await run('echo "v2" > notes.txt && git status', /modified:/, 20000);
ok(/Changes not staged for commit:[\s\S]*modified:\s+notes\.txt/.test(s), 'git status sees the change');
s = await run('git diff', /\+v2/, 20000);
ok(/-v1\n\+v2/.test(s), 'git diff');
s = await run('git commit -am "second" && git switch -c idea && echo "idea" >> notes.txt && git commit -am "idea" && git switch main && cat notes.txt && git merge idea && git log --oneline', /\(HEAD -> main/, 30000);
ok(/^v2$/m.test(s) && /Fast-forward/.test(s) && /idea\n[0-9a-f]{7} second\n[0-9a-f]{7} first/.test(s), 'branch, switch, merge, log --oneline');

// docker compose
s = await run('cd ~/examples/compose && docker compose up', /web exited with code/, 180000);
ok(/Container compose-worker-1\s+Started/.test(s) && /worker\s+\| working on job 3/.test(s) && /web\s+\| Hello from the web service/.test(s), 'docker compose up builds, starts both and shows their output');
s = await run('docker compose ps && docker compose down', /Removed/, 30000);
ok(/compose-web-1/.test(s) && /Container compose-web-1\s+Removed/.test(s), 'compose ps / down');

// docker
s = await run('cd ~/examples && docker build -t hi docker && docker run --rm hi', /Hello from inside a container!/, 90000);
ok(/Successfully tagged hi:latest/.test(s) && /Hello from inside a container!/.test(s), 'docker build + run');
s = await run('docker images', /REPOSITORY/, 10000);
ok(/^hi\s+latest/m.test(s), 'docker images lists it');
s = await run('docker run -it alpine sh', /root@\w+:\/# $/m, 60000);
ok(/Unable to find image 'alpine:latest'/.test(s), 'docker pulls a base image it doesn’t have');
await type('cat /etc/os-release | head -1 && echo inside-$HOSTNAME');
s = await until(/inside-\w+/, 20000);
ok(/Alpine/.test(s) && /inside-\w{12}/.test(s), 'an interactive shell inside the container');
await type('exit');
s = await until(PROMPT, 10000);

// kubectl
s = await run('kubectl apply -f k8s/pod.yaml', /pod\/hello created/, 20000);
ok(/pod\/hello created/.test(s), 'kubectl apply');
await new Promise((r) => setTimeout(r, 6000));
s = await run('kubectl get pods && kubectl logs hello', /hello 1/, 20000);
ok(/^hello\s+\d\/1\s+\w+/m.test(s) && /hello 1/.test(s), 'kubectl get pods + logs show the container really ran');

// act
s = await run('cd ci && act', /Job (succeeded|failed)/, 120000);
ok(/Job succeeded/.test(s) && /all tests passed/.test(s), 'act runs the workflow: ' + (s.match(/🏁.*$/m) || [''])[0]);

// editor
await type('clear'); await until(/\$\s*$/m);
await type('nano note.txt');
await page.waitForSelector('.term-scope [role=dialog] .monaco-editor', { timeout: 20000 });
await new Promise((r) => setTimeout(r, 500));
await page.keyboard.type('written in nano');
await page.keyboard.down('Meta'); await page.keyboard.press('s'); await page.keyboard.up('Meta');
await new Promise((r) => setTimeout(r, 400));
const savedLabel = await page.evaluate(() => document.querySelector('.term-scope [role=dialog]')?.textContent || '');
await page.keyboard.press('Escape');
await page.waitForFunction(() => !document.querySelector('.term-scope [role=dialog]'), { timeout: 5000 }).catch(() => {});
s = await run('cat note.txt', /written in nano/, 5000);
ok(/Saved/.test(savedLabel) && /written in nano/.test(s), 'nano opens the editor; Ctrl+S saves; Esc closes');

// note blocks
s = await run('blocks', /squares/, 5000);
ok(/My Note/.test(s) && /squares\.py/.test(s) && /web\/Dockerfile/.test(s), 'blocks lists the note’s blocks');
s = await run('blocks run 1', /3 9/, 30000);
ok(/1 1\n2 4\n3 9/.test(s), 'blocks run 1 runs the python block');
await type('clear'); await until(/\$\s*$/m);
await page.evaluate(() => window.__open(1));
s = await until(/twice 42/, 60000);
ok(/twice 42/.test(s) && /~\/notes\/my-note/.test(s), '“Open in terminal” on a C++ block (with its stdin) runs it there');
await type('clear'); await until(/\$\s*$/m);
await type('nano hello-cpp.cpp');
await page.waitForSelector('.term-scope [role=dialog] .monaco-editor', { timeout: 20000 });
await new Promise((r) => setTimeout(r, 400));
const linked = await page.evaluate(() => /note block/.test(document.querySelector('.term-scope [role=dialog]').textContent));
await page.keyboard.down('Meta'); await page.keyboard.press('ArrowDown'); await page.keyboard.up('Meta');
await page.keyboard.type('// edited in the terminal');
await page.keyboard.down('Meta'); await page.keyboard.press('s'); await page.keyboard.up('Meta');
await new Promise((r) => setTimeout(r, 400));
await page.keyboard.press('Escape');
const updates = await page.evaluate(() => window.__updates);
ok(linked && updates.some((u) => u.id === 'c2' && /edited in the terminal/.test(u.patch.content.text)), 'saving a block’s file in the terminal updates the note block');

// files panel + tabs
const tree = await page.evaluate(() => document.querySelector('.term-scope [role=tree]')?.textContent || '');
ok(/examples/.test(tree) && /notes/.test(tree), 'Files panel shows the home folder');
await page.click('[aria-label="New terminal tab"]');
s = await until(/student@devspaxe:~\$/, 20000);
const tabCount = await page.$$eval('.term-scope [role=tab]', (t) => t.length);
ok(tabCount === 2, 'a second tab gets its own shell');
await page.screenshot({ path: `${process.env.E2E_OUT}/term-panel.png` });
ok(!errors.length, 'no page errors ' + errors.join(' | '));
await browser.close(); process.exit(fail ? 1 : 0);
