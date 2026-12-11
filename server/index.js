require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const fs = require('fs').promises;
const path = require('path');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
const { createClient } = require('@supabase/supabase-js');
const toolchain = require('./toolchain');
const { createSandbox, JVM_FLAGS, JVM_MEMORY_MB } = require('./sandbox/exec');
const { createTutorRouter } = require('./tutor/handler');

const app = express();
const PORT = process.env.PORT || 5001;

// Behind a reverse proxy: without this, req.ip is the proxy address and the per-IP limiter becomes one global limit.
app.set('trust proxy', 1);

// Startup validation
if (!process.env.FRONTEND_URL) {
  console.warn(
    '[WARN] FRONTEND_URL environment variable is not set. ' +
    'CORS will only allow localhost origins. Set this to your Vercel URL in production.'
  );
}

// Auth
// /api/execute runs arbitrary code, so only signed-in users may reach it. Validates the
// Supabase session JWT via getUser() (needs only the public URL/anon key).
let supabaseAuthClient = null;
if (process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY) {
  supabaseAuthClient = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);
} else {
  console.warn(
    '[WARN] SUPABASE_URL / SUPABASE_ANON_KEY are not set on the server. ' +
    '/api/execute will reject every request until these are configured — ' +
    'see server/.env.example.'
  );
}

async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!supabaseAuthClient) {
    return res.status(503).json({ error: 'Execution is not configured on this server.', code: 'AUTH_NOT_CONFIGURED' });
  }
  if (!token) {
    return res.status(401).json({ error: 'Sign in to run code.', code: 'UNAUTHENTICATED' });
  }

  try {
    const { data, error } = await supabaseAuthClient.auth.getUser(token);
    if (error || !data?.user) {
      return res.status(401).json({ error: 'Your session has expired. Please sign in again.', code: 'UNAUTHENTICATED' });
    }
    req.user = data.user;
    next();
  } catch (err) {
    console.error('[auth] token verification failed:', err.message);
    return res.status(401).json({ error: 'Your session has expired. Please sign in again.', code: 'UNAUTHENTICATED' });
  }
}

// CORS
const ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:3000',
  process.env.FRONTEND_URL,
].filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
// Allow no-origin requests (server-to-server health checks)
    if (!origin) return callback(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));

// Security headers
app.use((req, res, next) => {
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  next();
});

// Tutor. Mounted before the global body parser so the router's own 32kb JSON limit applies.
// Limiters cover POST / (model calls) but not GET /status, which still requires auth.
const tutorRateLimited = (req, res, next, options) => {
  const reset = req.rateLimit?.resetTime;
  const ms = reset instanceof Date ? reset.getTime() - Date.now() : options.windowMs;
  const retryAfterSec = Math.max(1, Math.ceil(ms / 1000));
  res.set('Retry-After', String(retryAfterSec));
  res.status(options.statusCode).json({ ok: false, code: 'rate_limited', retryAfterSec });
};
const tutorLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 12,                   // 12 tutor requests per user per minute
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
  handler: tutorRateLimited,
});
const tutorDailyMax = Number(process.env.TUTOR_DAILY_LIMIT);
const tutorDailyLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  max: Number.isInteger(tutorDailyMax) && tutorDailyMax > 0 ? tutorDailyMax : 150,
  standardHeaders: false,    // the per-minute limiter already sends RateLimit headers
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
  handler: tutorRateLimited,
});
app.use('/api/tutor', requireAuth, createTutorRouter({ limiters: [tutorLimiter, tutorDailyLimiter] }));

// Body parser
app.use(express.json({ limit: '256kb' })); // Hard limit on request body size

// Rate limiter for /api/execute, keyed by user id (requireAuth runs first) so proxies and shared NATs do not matter.
const executeLimiter = rateLimit({
  windowMs: 60 * 1000,       // 1 minute window
  max: 10,                   // Max 10 execution requests per user per minute
  standardHeaders: true,
  legacyHeaders: false,
// ipKeyGenerator groups IPv6 by /56 so one client cannot dodge the limit by rotating addresses.
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
  message: {
    error: 'Rate limit reached — you can run up to 10 code blocks per minute. Please wait a moment.',
    code: 'RATE_LIMITED',
  },
});

// Execution queue
const MAX_CONCURRENT = 3;      // Max simultaneous code executions
const QUEUE_TIMEOUT_MS = 30000; // Max time a job waits in queue (30s)
let activeJobs = 0;
const waitQueue = [];

/** Acquire an execution slot; rejects if the wait exceeds QUEUE_TIMEOUT_MS. */
function acquireSlot() {
  if (activeJobs < MAX_CONCURRENT) {
    activeJobs++;
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      const idx = waitQueue.indexOf(tryResolve);
      if (idx !== -1) waitQueue.splice(idx, 1);
      reject(new Error('QUEUE_TIMEOUT'));
    }, QUEUE_TIMEOUT_MS);

    function tryResolve() {
      if (timedOut) return;
      clearTimeout(timer);
      activeJobs++;
      resolve();
    }

    waitQueue.push(tryResolve);
  });
}

/** Release a slot and wake the next waiter in queue. */
function releaseSlot() {
  activeJobs--;
  if (waitQueue.length > 0) {
    const next = waitQueue.shift();
    next();
  }
}

// Constants
const MAX_CODE_LENGTH = 50_000;   // 50k characters max
const MAX_STDIN_LENGTH = 50_000;  // same cap for program input
const EXEC_TIMEOUT_MS = 15_000;   // 15 second execution timeout per job
// Every compile/run goes through a sandbox job (see sandbox/exec.js). SANDBOX_USERS is the slot-user pool;
// the old single SANDBOX_USER would mean jobs share a uid, so refuse it rather than silently run unisolated.
if (process.env.SANDBOX_USER && !process.env.SANDBOX_USERS) {
  throw new Error('SANDBOX_USER is no longer supported; set SANDBOX_USERS to the slot users (see server/Dockerfile).');
}
const sandbox = createSandbox({ users: process.env.SANDBOX_USERS, wrapper: process.env.SANDBOX_WRAPPER });

// Helpers
/**
* Run a binary via execFile (no shell) through the resource-limiting wrapper, inside `job`
* (cwd = job.dir, as job.user when isolated).
* @returns {{output, error, exitCode}}
*/
function runBinary(job, bin, args, options = {}) {
  return job.run(bin, args, { ...options, timeoutMs: EXEC_TIMEOUT_MS });
}

// The real compiler/runtime for a language, or a result explaining it is missing (see toolchain.js).
// JVMs get JVM_FLAGS (javac via -J) so they fit the address-space and thread caps.
const missing = (name) => ({ output: '', error: toolchain.MISSING[name], exitCode: 127 });
const compileCpp = (job, srcFile, outFile) => {
  const cpp = toolchain.tool('cpp');
  return cpp ? runBinary(job, cpp.bin, [...cpp.args, srcFile, '-o', outFile, '-std=c++17']) : Promise.resolve(missing('cpp'));
};
// C goes through the C++ driver with -x c (clang++ and g++ both accept it)
const compileC = (job, srcFile, outFile) => {
  const cpp = toolchain.tool('cpp');
  return cpp ? runBinary(job, cpp.bin, [...cpp.args, '-x', 'c', srcFile, '-o', outFile, '-std=c17']) : Promise.resolve(missing('cpp'));
};
// javac lives next to the java launcher
const compileJava = (job, file) => {
  const java = toolchain.tool('java');
  if (!java) return Promise.resolve(missing('java'));
  return runBinary(job, path.join(path.dirname(java.bin), 'javac'), [...JVM_FLAGS.map((f) => `-J${f}`), '-d', job.dir, file], { memoryMb: JVM_MEMORY_MB });
};
const runJava = (job, file, input, args = []) => {
  const java = toolchain.tool('java');
  return java ? runBinary(job, java.bin, [...JVM_FLAGS, file, ...args], { input, memoryMb: JVM_MEMORY_MB }) : Promise.resolve(missing('java'));
};
const runPython = (job, file, input, args = []) => {
  const py = toolchain.tool('python');
  return py ? runBinary(job, py.bin, [file, ...args], { input }) : Promise.resolve(missing('python'));
};
// A job that couldn't get a slot user is the same as a full queue to the client.
const isBusy = (err) => err && err.code === 'SANDBOX_BUSY';

// Execution tracing (Python only)
// Wraps the user's file in a sys.settrace harness recording {line, locals, depth} per executed line.
// Only the user's file is traced, not the harness or its imports.
const TRACE_STEP_LIMIT = 2000;
const TRACE_START_MARKER = '__DEVSPAXE_TRACE_START__';
const TRACE_END_MARKER = '__DEVSPAXE_TRACE_END__';

function buildTracerScript(userFilePath) {
  const filePathLiteral = JSON.stringify(userFilePath);
  return `import sys, json, traceback

__TRACE__ = []
__STEP_LIMIT__ = ${TRACE_STEP_LIMIT}
__TRACE_FILE__ = ${filePathLiteral}
__TRACE_DONE__ = [False]

def __jsonable__(v, _depth=0):
    if v is None or isinstance(v, (bool, int, float, str)):
        return v
    if _depth >= 3:
        return repr(v)[:200]
    if isinstance(v, (list, tuple, set)):
        seq = list(v)
        out = [__jsonable__(x, _depth + 1) for x in seq[:50]]
        if len(seq) > 50:
            out.append('... (%d more)' % (len(seq) - 50))
        return out
    if isinstance(v, dict):
        items = list(v.items())[:50]
        out = {str(k): __jsonable__(val, _depth + 1) for k, val in items}
        if len(v) > 50:
            out['...'] = '(%d more)' % (len(v) - 50)
        return out
    try:
        return repr(v)[:200]
    except Exception:
        return '<unrepresentable>'

def __tracer__(frame, event, arg):
    if __TRACE_DONE__[0]:
        return None
    if frame.f_code.co_filename != __TRACE_FILE__:
        return __tracer__
    if event == 'line':
        if len(__TRACE__) >= __STEP_LIMIT__:
            __TRACE_DONE__[0] = True
            sys.settrace(None)
            return None
        depth = 0
        f = frame
        while f is not None:
            depth += 1
            f = f.f_back
        locals_snap = {}
        for k, v in frame.f_locals.items():
            if k.startswith('__'):
                continue
            try:
                locals_snap[k] = __jsonable__(v)
            except Exception:
                locals_snap[k] = '<unrepresentable>'
        __TRACE__.append({'line': frame.f_lineno, 'func': frame.f_code.co_name, 'depth': depth, 'locals': locals_snap})
    return __tracer__

__exc__ = None
sys.settrace(__tracer__)
try:
    with open(__TRACE_FILE__) as __f__:
        __src__ = __f__.read()
    exec(compile(__src__, __TRACE_FILE__, 'exec'), {'__name__': '__main__'})
except BaseException as e:
    __exc__ = e
finally:
    sys.settrace(None)

print('${TRACE_START_MARKER}')
print(json.dumps(__TRACE__))
print('${TRACE_END_MARKER}')

if __exc__ is not None:
    print('%s: %s' % (type(__exc__).__name__, __exc__), file=sys.stderr)
    sys.exit(1)
`;
}

/** Split a tracer run's stdout into the program output and the parsed trace array. */
function splitTraceOutput(rawOutput) {
  const startIdx = rawOutput.indexOf(TRACE_START_MARKER);
  if (startIdx === -1) {
    return { realOutput: rawOutput, trace: [], truncated: false };
  }
  const realOutput = rawOutput.slice(0, startIdx).replace(/\n$/, '');
  const endIdx = rawOutput.indexOf(TRACE_END_MARKER, startIdx);
  if (endIdx === -1) {
    return { realOutput, trace: [], truncated: false };
  }
  const jsonChunk = rawOutput.slice(startIdx + TRACE_START_MARKER.length, endIdx).trim();
  try {
    const trace = JSON.parse(jsonChunk);
    return { realOutput, trace, truncated: trace.length >= TRACE_STEP_LIMIT };
  } catch (e) {
    return { realOutput, trace: [], truncated: false };
  }
}

// Routes
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    message: 'DEVSPAXE API is running',
    queue: { active: activeJobs, waiting: waitQueue.length, maxConcurrent: MAX_CONCURRENT },
    runtimes: toolchain.describe(),
  });
});

// compileOnly: compile and report errors only; running happens on a later request.
// filename: the user's file name, so javac's public-class rule holds.
app.post('/api/execute', requireAuth, executeLimiter, async (req, res) => {
  const { language, code, stdin, compileOnly = false } = req.body;
// program arguments, passed via execFile, never a shell
  const progArgs = Array.isArray(req.body.args) ? req.body.args.filter((a) => typeof a === 'string' && a.length < 1000).slice(0, 32) : [];
  const filename = typeof req.body.filename === 'string' && /^[A-Za-z_][\w-]*\.(java|cpp|cc|c|py)$/.test(req.body.filename) ? req.body.filename : null;

// Input validation
  if (!language || typeof language !== 'string') {
    return res.status(400).json({ error: 'A valid language is required.' });
  }
  if (!code || typeof code !== 'string') {
    return res.status(400).json({ error: 'Code is required.' });
  }
  if (code.length > MAX_CODE_LENGTH) {
    return res.status(400).json({
      error: `Code exceeds the maximum allowed length of ${MAX_CODE_LENGTH.toLocaleString()} characters.`,
    });
  }
  if (stdin !== undefined && stdin !== null) {
    if (typeof stdin !== 'string') {
      return res.status(400).json({ error: 'stdin must be a string.' });
    }
    if (stdin.length > MAX_STDIN_LENGTH) {
      return res.status(400).json({
        error: `stdin exceeds the maximum allowed length of ${MAX_STDIN_LENGTH.toLocaleString()} characters.`,
      });
    }
  }
  const programInput = typeof stdin === 'string' ? stdin : '';

  const lang = language.toLowerCase().trim();
  const SUPPORTED = ['python', 'c++', 'cpp', 'java', 'c'];
  if (!SUPPORTED.includes(lang)) {
    return res.status(400).json({ error: `Language '${lang}' is not supported by the execution engine.` });
  }

// Acquire queue slot
  try {
    await acquireSlot();
  } catch (e) {
    return res.status(503).json({
      error: 'The server is currently busy with too many execution requests. Please try again in a moment.',
      code: 'SERVER_BUSY',
    });
  }

// Execute
  let job;
  try {
    job = await sandbox.openJob('devspaxe-');
    const tmpDir = job.dir;
    let result;

    if (lang === 'c') {
      const srcFile = path.join(tmpDir, filename && filename.endsWith('.c') ? filename : 'main.c');
      const outFile = path.join(tmpDir, 'program');
      await fs.writeFile(srcFile, code, 'utf8');
      const compileResult = await compileC(job, srcFile, outFile);
      result = compileResult.exitCode !== 0 || compileOnly ? compileResult : await runBinary(job, outFile, progArgs, { input: programInput });

    } else if (compileOnly && (lang === 'c++' || lang === 'cpp')) {
      const srcFile = path.join(tmpDir, 'main.cpp');
      await fs.writeFile(srcFile, code, 'utf8');
      result = await compileCpp(job, srcFile, path.join(tmpDir, 'program'));

    } else if (compileOnly && lang === 'java') {
      const file = path.join(tmpDir, filename && filename.endsWith('.java') ? filename : 'Main.java');
      await fs.writeFile(file, code, 'utf8');
      result = await compileJava(job, file);

    } else if (lang === 'python') {
      const file = path.join(tmpDir, 'script.py');
      await fs.writeFile(file, code, 'utf8');
      result = await runPython(job, file, programInput, progArgs);

    } else if (lang === 'c++' || lang === 'cpp') {
      const srcFile = path.join(tmpDir, 'main.cpp');
      const outFile = path.join(tmpDir, 'program');
      await fs.writeFile(srcFile, code, 'utf8');

      // stdin only applies to running the compiled program, not to the compiler.
      const compileResult = await compileCpp(job, srcFile, outFile);
      if (compileResult.exitCode !== 0) {
        result = compileResult; // return compilation error
      } else {
        result = await runBinary(job, outFile, progArgs, { input: programInput });
      }

    } else if (lang === 'java') {
      const file = path.join(tmpDir, filename && filename.endsWith('.java') ? filename : 'Main.java');
      await fs.writeFile(file, code, 'utf8');
// Java 11+ single-file source execution, no compile step
      result = await runJava(job, file, programInput, progArgs);
    }

    res.json({
      output: result.output,
      error: result.error,
      exitCode: result.exitCode,
      language: lang,
    });

  } catch (err) {
    if (isBusy(err)) {
      res.status(503).json({ error: 'The server is currently busy with too many execution requests. Please try again in a moment.', code: 'SERVER_BUSY' });
    } else {
      console.error('[execute] Unexpected error:', err.message);
      res.status(500).json({ error: 'An unexpected server error occurred during execution.' });
    }
  } finally {
    releaseSlot();
    job?.close(); // non-blocking: kills leftovers, deletes the dir, then frees the slot user
  }
});

// Test cases: the same program run once per stdin, in one request (one rate-limit token, C++ compiled once).
const MAX_BATCH_CASES = 25;

app.post('/api/execute-batch', requireAuth, executeLimiter, async (req, res) => {
  const { language, code, stdins } = req.body;

  if (!language || typeof language !== 'string') {
    return res.status(400).json({ error: 'A valid language is required.' });
  }
  if (!code || typeof code !== 'string') {
    return res.status(400).json({ error: 'Code is required.' });
  }
  if (code.length > MAX_CODE_LENGTH) {
    return res.status(400).json({ error: `Code exceeds the maximum allowed length of ${MAX_CODE_LENGTH.toLocaleString()} characters.` });
  }
  if (!Array.isArray(stdins) || stdins.length === 0) {
    return res.status(400).json({ error: 'stdins must be a non-empty array.' });
  }
  if (stdins.length > MAX_BATCH_CASES) {
    return res.status(400).json({ error: `At most ${MAX_BATCH_CASES} test cases per run.` });
  }
  if (stdins.some((s) => typeof s !== 'string' || s.length > MAX_STDIN_LENGTH)) {
    return res.status(400).json({ error: `Every stdin must be a string of at most ${MAX_STDIN_LENGTH.toLocaleString()} characters.` });
  }

  const lang = language.toLowerCase().trim();
  if (!['python', 'c++', 'cpp', 'java'].includes(lang)) {
    return res.status(400).json({ error: `Language '${lang}' is not supported by the execution engine.` });
  }

  try {
    await acquireSlot();
  } catch (e) {
    return res.status(503).json({ error: 'The server is currently busy. Please try again in a moment.', code: 'SERVER_BUSY' });
  }

  let job;
  try {
    job = await sandbox.openJob('devspaxe-batch-');
    const tmpDir = job.dir;
    let runOne;

    if (lang === 'python') {
      const file = path.join(tmpDir, 'script.py');
      await fs.writeFile(file, code, 'utf8');
      runOne = (input) => runPython(job, file, input);
    } else if (lang === 'c++' || lang === 'cpp') {
      const srcFile = path.join(tmpDir, 'main.cpp');
      const outFile = path.join(tmpDir, 'program');
      await fs.writeFile(srcFile, code, 'utf8');
      const compileResult = await compileCpp(job, srcFile, outFile);
      if (compileResult.exitCode !== 0) {
        // A compile error fails every case the same way.
        return res.json({ results: stdins.map(() => compileResult), language: lang });
      }
      runOne = (input) => runBinary(job, outFile, [], { input });
    } else {
      const file = path.join(tmpDir, 'Main.java');
      await fs.writeFile(file, code, 'utf8');
      runOne = (input) => runJava(job, file, input);
    }

    const results = [];
    for (const input of stdins) {
      results.push(await runOne(input));
    }
    res.json({ results, language: lang });
  } catch (err) {
    if (isBusy(err)) {
      res.status(503).json({ error: 'The server is currently busy. Please try again in a moment.', code: 'SERVER_BUSY' });
    } else {
      console.error('[execute-batch] Unexpected error:', err.message);
      res.status(500).json({ error: 'An unexpected server error occurred while running tests.' });
    }
  } finally {
    releaseSlot();
    job?.close();
  }
});

app.post('/api/trace', requireAuth, executeLimiter, async (req, res) => {
  const { language, code, stdin } = req.body;

  if (!language || typeof language !== 'string') {
    return res.status(400).json({ error: 'A valid language is required.' });
  }
  if (!code || typeof code !== 'string') {
    return res.status(400).json({ error: 'Code is required.' });
  }
  if (code.length > MAX_CODE_LENGTH) {
    return res.status(400).json({
      error: `Code exceeds the maximum allowed length of ${MAX_CODE_LENGTH.toLocaleString()} characters.`,
    });
  }
  if (stdin !== undefined && stdin !== null) {
    if (typeof stdin !== 'string') {
      return res.status(400).json({ error: 'stdin must be a string.' });
    }
    if (stdin.length > MAX_STDIN_LENGTH) {
      return res.status(400).json({
        error: `stdin exceeds the maximum allowed length of ${MAX_STDIN_LENGTH.toLocaleString()} characters.`,
      });
    }
  }
  const programInput = typeof stdin === 'string' ? stdin : '';

  const lang = language.toLowerCase().trim();
  if (lang !== 'python') {
    return res.status(400).json({ error: 'Execution tracing currently supports Python only.' });
  }

  try {
    await acquireSlot();
  } catch (e) {
    return res.status(503).json({
      error: 'The server is currently busy with too many execution requests. Please try again in a moment.',
      code: 'SERVER_BUSY',
    });
  }

  let job;
  try {
    job = await sandbox.openJob('devspaxe-trace-');
    const tmpDir = job.dir;
    const userFile = path.join(tmpDir, 'script.py');
    const tracerFile = path.join(tmpDir, '__tracer__.py');
    await fs.writeFile(userFile, code, 'utf8');
    await fs.writeFile(tracerFile, buildTracerScript(userFile), 'utf8');

    const result = await runPython(job, tracerFile, programInput);
    const { realOutput, trace, truncated } = splitTraceOutput(result.output);

    res.json({
      output: realOutput,
      error: result.error,
      exitCode: result.exitCode,
      trace,
      truncated,
      language: lang,
    });
  } catch (err) {
    if (isBusy(err)) {
      res.status(503).json({ error: 'The server is currently busy with too many execution requests. Please try again in a moment.', code: 'SERVER_BUSY' });
    } else {
      console.error('[trace] Unexpected error:', err.message);
      res.status(500).json({ error: 'An unexpected server error occurred while tracing.' });
    }
  } finally {
    releaseSlot();
    job?.close();
  }
});

// Interactive runs (the browser terminal's ./a.out, java Main)
// POST /api/run streams newline-delimited JSON events ({type:'started'|'out'|'err'|'exit'}),
// /api/run/:id/input sends typed input ({data} or {eof:true}), /api/run/:id/kill stops it.
// Limits: one run per user, a few per server, idle programs are stopped.
const RUNS = new Map(); // id → { child, userId, timers }
const MAX_INTERACTIVE = 6;
const RUN_IDLE_MS = 120_000;
const RUN_MAX_MS = 10 * 60_000;
const RUN_MAX_OUTPUT = 2 * 1024 * 1024;
// C stdout is fully buffered into a pipe; disable buffering so prompts show. Appended so error line numbers stay right.
const UNBUFFER_C = '\n#include <stdio.h>\n__attribute__((constructor)) static void devspaxe_unbuffered_stdout(void) { setvbuf(stdout, NULL, _IONBF, 0); }\n';

app.post('/api/run', requireAuth, executeLimiter, async (req, res) => {
  const { language, code } = req.body || {};
  const lang = String(language || '').toLowerCase().trim();
  if (!['c', 'cpp', 'c++', 'java'].includes(lang)) return res.status(400).json({ error: `Interactive runs support C, C++ and Java, not '${lang}'.` });
  if (!code || typeof code !== 'string' || code.length > MAX_CODE_LENGTH) return res.status(400).json({ error: 'Code is required (and must be under the size limit).' });
  const filename = typeof req.body.filename === 'string' && /^[A-Za-z_][\w-]*\.(java|cpp|cc|c)$/.test(req.body.filename) ? req.body.filename : null;
  const progArgs = Array.isArray(req.body.args) ? req.body.args.filter((a) => typeof a === 'string' && a.length < 1000).slice(0, 32) : [];
  for (const [id, r] of RUNS) if (r.userId === req.user.id) { r.stop(); RUNS.delete(id); }
  if (RUNS.size >= MAX_INTERACTIVE) return res.status(503).json({ error: 'The server is running too many programs right now — try again in a moment.', code: 'SERVER_BUSY' });

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  const send = (event) => { if (!res.writableEnded) res.write(`${JSON.stringify(event)}\n`); };

  // Interactive runs aren't in the execution queue, so they take slot users of their own: the pool
  // (SANDBOX_USERS) needs MAX_CONCURRENT + MAX_INTERACTIVE users; a run that can't get one waits, then fails busy.
  let job;
  let handedOff = false; // once the program starts, its 'close' (or the kill backstop) owns cleanup
  try {
    job = await sandbox.openJob('devspaxe-');
    const tmpDir = job.dir;
    let bin;
    let binArgs;
    let memoryMb; // the sandbox default unless it's a JVM
    if (lang === 'java') {
      const java = toolchain.tool('java');
      if (!java) { send({ type: 'err', data: `${toolchain.MISSING.java}\n` }); send({ type: 'exit', code: 127 }); return res.end(); }
      const file = path.join(tmpDir, filename && filename.endsWith('.java') ? filename : 'Main.java');
      await fs.writeFile(file, code, 'utf8');
      bin = java.bin;
      binArgs = [...JVM_FLAGS, file, ...progArgs];
      memoryMb = JVM_MEMORY_MB;
    } else {
      const isC = lang === 'c';
      const src = path.join(tmpDir, isC ? 'main.c' : 'main.cpp');
      const out = path.join(tmpDir, 'program');
      await fs.writeFile(src, code + UNBUFFER_C, 'utf8');
      const compiled = await (isC ? compileC(job, src, out) : compileCpp(job, src, out));
      if (compiled.exitCode !== 0) {
        send({ type: 'err', data: compiled.error || compiled.output });
        send({ type: 'exit', code: compiled.exitCode || 1, compile: true });
        return res.end();
      }
      bin = out;
      binArgs = progArgs;
    }

    const id = crypto.randomUUID();
    const child = job.spawn(bin, binArgs, { memoryMb });
    handedOff = true;
    const run = { child, userId: req.user.id, idle: null, hard: null, backstop: null, bytes: 0 };
    RUNS.set(id, run);
    let finished = false;
    const finish = (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(run.idle);
      clearTimeout(run.hard);
      clearTimeout(run.backstop);
      RUNS.delete(id);
      send({ type: 'exit', code });
      res.end();
      job.close();
    };
// job.kill, not child.kill: when isolated the child is sudo, which this process cannot signal.
// If it still has not exited after the grace period, stop waiting.
    const stop = (why) => {
      if (why) send({ type: 'err', data: `\n(${why})\n` });
      job.kill(child);
      if (!run.backstop) run.backstop = setTimeout(() => finish(137), sandbox.KILL_GRACE_MS);
    };
    run.stop = stop;
    const poke = () => { clearTimeout(run.idle); run.idle = setTimeout(() => stop(`stopped: no input or output for ${RUN_IDLE_MS / 1000}s`), RUN_IDLE_MS); };
    run.poke = poke;
    run.hard = setTimeout(() => stop(`stopped after ${RUN_MAX_MS / 60000} minutes`), RUN_MAX_MS);
    poke();
    send({ type: 'started', id });
    const pipe = (stream, type) => stream.on('data', (d) => {
      run.bytes += d.length;
      if (run.bytes > RUN_MAX_OUTPUT) { stop('stopped: more than 2 MB of output'); return; }
      poke();
      send({ type, data: d.toString('utf8') });
    });
    pipe(child.stdout, 'out');
    pipe(child.stderr, 'err');
    child.stdin.on('error', () => {});
    child.on('error', (err) => {
      // Without a listener this would crash the server (e.g. the wrapper or sudo missing).
      console.error('[run] Process error:', err.message);
      if (!child.pid) { send({ type: 'err', data: 'The program could not be started.\n' }); finish(127); }
    });
    child.on('close', (codeNum, signal) => finish(codeNum ?? (signal ? 137 : 1)));
    req.on('close', () => { if (RUNS.has(id)) stop(); });
  } catch (err) {
    if (isBusy(err)) {
      send({ type: 'err', data: 'The server is running too many programs right now — try again in a moment.\n' });
    } else {
      console.error('[run] Unexpected error:', err.message);
      send({ type: 'err', data: 'An unexpected server error occurred.\n' });
    }
    send({ type: 'exit', code: 1 });
    res.end();
  } finally {
    if (job && !handedOff) job.close();
  }
});

const ownRun = (req, res) => {
  const run = RUNS.get(req.params.id);
  if (!run || run.userId !== req.user.id) { res.status(404).json({ error: 'That program isn’t running.' }); return null; }
  return run;
};
app.post('/api/run/:id/input', requireAuth, (req, res) => {
  const run = ownRun(req, res);
  if (!run) return;
  const data = typeof req.body?.data === 'string' ? req.body.data.slice(0, MAX_STDIN_LENGTH) : '';
  run.poke?.();
  if (data) run.child.stdin.write(data);
  if (req.body?.eof) run.child.stdin.end();
  res.json({ ok: true });
});
app.post('/api/run/:id/kill', requireAuth, (req, res) => {
  const run = ownRun(req, res);
  if (!run) return;
  run.stop();
  res.json({ ok: true });
});

// Start
app.listen(PORT, () => {
  console.log(`DEVSPAXE server running on port ${PORT}`);
  console.log(`CORS allowed origins: ${ALLOWED_ORIGINS.join(', ')}`);
  console.log(`Execution queue: max ${MAX_CONCURRENT} concurrent jobs, ${QUEUE_TIMEOUT_MS / 1000}s timeout`);
  console.log(`Execution auth: ${supabaseAuthClient ? 'enabled' : 'DISABLED — set SUPABASE_URL/SUPABASE_ANON_KEY'}`);
  const rt = toolchain.describe();
  console.log(`Runtimes: C++ ${rt.cpp || 'NOT FOUND'} · Java ${rt.java || 'NOT FOUND'} · Python ${rt.python || 'NOT FOUND'}`);
  if (!sandbox.isolated) {
    console.warn('[WARN] SANDBOX_USERS is not set: submitted code runs as this server\'s own OS user (env scrubbed, own working dir, but it can read any file this user can, and jobs can see each other). Fine for local dev; the Docker image sets it.');
    return;
  }
  if (sandbox.users.length < MAX_CONCURRENT + MAX_INTERACTIVE) {
    console.warn(`[WARN] ${sandbox.users.length} sandbox users for up to ${MAX_CONCURRENT + MAX_INTERACTIVE} concurrent jobs; extra jobs will wait for a free one.`);
  }
  // Fail loudly at startup if a slot user's sudo rule or group is broken: open one job per slot, in turn.
  (async () => {
    const bad = [];
    for (let i = 0; i < sandbox.users.length; i++) {
      let job;
      try {
        job = await sandbox.openJob('devspaxe-check-');
        const r = await job.run('id', ['-un'], { timeoutMs: 10_000 });
        if (r.exitCode !== 0 || r.output.trim() !== job.user) bad.push(`${job.user}: ${(r.error || r.output).trim()}`);
      } catch (e) {
        bad.push(e.message);
      } finally {
        await job?.close();
      }
    }
    if (bad.length) console.error(`[ERROR] Sandbox self-check FAILED — executions using these users will fail: ${bad.join('; ')}`);
    else console.log(`Sandbox: each job runs as its own slot user (${sandbox.users.join(', ')})`);
  })();
});
