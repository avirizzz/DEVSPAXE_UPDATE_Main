<div align="center">

<img src="docs/media/banner.svg" alt="DEVSPAXE: notes, runnable code and algorithm diagrams in one document" width="100%" />

<br />

[![CI](https://github.com/avirizzz/DEVSPAXE_UPDATE_Testing/actions/workflows/ci.yml/badge.svg)](https://github.com/avirizzz/DEVSPAXE_UPDATE_Testing/actions/workflows/ci.yml)
![React 19](https://img.shields.io/badge/React-19-7f9cf5?style=flat-square&labelColor=0d0d0d&logo=react&logoColor=f2f2ef)
![Vite 8](https://img.shields.io/badge/Vite-8-7f9cf5?style=flat-square&labelColor=0d0d0d&logo=vite&logoColor=f2f2ef)
![Node 22+](https://img.shields.io/badge/Node-22%2B-7f9cf5?style=flat-square&labelColor=0d0d0d&logo=nodedotjs&logoColor=f2f2ef)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20RLS-7f9cf5?style=flat-square&labelColor=0d0d0d&logo=supabase&logoColor=f2f2ef)
[![License](https://img.shields.io/badge/License-Proprietary-f08b7f?style=flat-square&labelColor=0d0d0d)](LICENSE)

**[Highlights](#highlights)** ·
**[Architecture](#architecture)** ·
**[How it works](#how-it-works)** ·
**[Spaxe AI](#spaxe-ai)** ·
**[Security](#security)** ·
**[Run it](#getting-started)** ·
**[Limitations](#known-limitations)**

</div>

---

A computer-science student usually studies in three places: notes that can't run code, an online judge that doesn't keep notes, and a visualiser that animates someone else's example. **DEVSPAXE puts all three in one document.** You write the explanation, run the code under it, and step through the algorithm on your own data.

<img src="docs/media/home.webp" alt="DEVSPAXE dashboard with streak heatmap, study receipt and daily challenge" width="100%" />

<div align="center"><sub>All screenshots show the app running on demo data.</sub></div>

<br />

<div align="center">

| 10 | 35 | 26 | 5 | 32 | 7 |
|:---:|:---:|:---:|:---:|:---:|:---:|
| block types | diagram templates | with step-by-step simulation | languages run from a note | app-assistant tools | hint levels |

</div>

## Highlights

### Diagrams that run on your data

Draw a graph, tree, array or state machine, press **Simulate**, and step through the algorithm with a caption for every step.

<table>
<tr>
<td width="50%"><img src="docs/media/dijkstra.webp" alt="Dijkstra simulation on a weighted graph showing final shortest distances" /></td>
<td width="50%"><img src="docs/media/automaton.webp" alt="DFA simulation reading an input string one symbol at a time" /></td>
</tr>
<tr>
<td align="center"><sub><b>Dijkstra</b> on a weighted graph</sub></td>
<td align="center"><sub><b>DFA</b> reading its input tape</sub></td>
</tr>
</table>

### Code that runs inside the note

Python, JavaScript, C, C++ and Java, with stdin, arguments, saved test cases and a line-by-line Python tracer.

<img src="docs/media/code.webp" alt="A Python Dijkstra code block in a note with its output underneath" width="100%" />

### A terminal in the browser

A shell with pipes, redirects, loops and functions, plus `git`, simulated `docker` and `kubectl`, and `act` for CI workflows. C, C++ and Java compile on the execution server.

<img src="docs/media/terminal.webp" alt="Built-in terminal compiling C++ and running awk and sed pipelines" width="100%" />

### A tutor that holds the answer back

Spaxe AI asks before it tells. Help goes up one level at a time, and below the last level a guard strips code out of the reply. Errors, failing tests and quizzes are also handled on your device with no model at all. See [Spaxe AI](#spaxe-ai).

<table>
<tr>
<td width="62%"><img src="docs/media/graph.webp" alt="Graph view of linked notes grouped by subject" /></td>
<td width="38%"><img src="docs/media/tutor.webp" alt="Spaxe AI asking a quiz question generated from the open note, with no AI connected" /></td>
</tr>
<tr>
<td align="center"><sub><b>Note graph</b> built from <code>[[links]]</code></sub></td>
<td align="center"><sub><b>Quiz from your note</b>, generated on device</sub></td>
</tr>
</table>

## Architecture

```mermaid
flowchart TB
  subgraph Browser["Browser · React 19 + Vite 8"]
    ED["Note editor<br/>Tiptap + Monaco"]
    SIM["Diagrams and<br/>simulations"]
    RT["Pyodide · WebContainer<br/>iframe"]
    TERM["Terminal<br/>shell · git · docker"]
    LOCAL["On-device<br/>tutor"]
  end

  subgraph Supabase
    DATA[("Auth · Postgres with RLS<br/>Storage · Realtime")]
  end

  subgraph Server["Node + Express · Docker"]
    API["Auth · rate limits · queue"]
    SBX["Sandbox<br/>python3 · gcc · g++ · JDK"]
    TUT["Tutor · agent<br/>answer guard"]
  end

  GROQ["Groq API"]

  Browser <--> Supabase
  Browser -- "Bearer token" --> API
  API --> SBX
  API --> TUT --> GROQ
  API -. "verifies session" .-> DATA
```

A lot of the app never leaves the browser: simulations, the shell, the Docker and Kubernetes exercises and much of the tutor. The server is there to compile and run Python, C, C++ and Java, and to keep the model API key private.

## How it works

### 1 · Notes and data model

Notes are organised as **Subject → Notebook → Note**. A note's prose is a Tiptap document stored as `jsonb`. Code, diagrams and other blocks live as their own rows, and the document only holds a reference to each one.

```mermaid
flowchart LR
  SU["subjects"] -- "1 : many" --> NB["notebooks"] -- "1 : many" --> N["<b>notes</b><br/>doc (jsonb) · is_public · pinned<br/>review_at · review_step · deleted_at"]
  N -- "1 : many" --> BL["<b>blocks</b><br/>type · content (jsonb)<br/>language · order_index"]
  N -- "1 : many" --> CO["<b>note_collaborators</b><br/>role"]
```

| Block | What it holds |
|---|---|
| Code | Monaco editor, run, stdin, test cases, boilerplate, tracing |
| Diagram | One of 35 templates, with saved steps |
| Pseudocode | Algorithm write-ups |
| Image | Uploaded to a private, path-scoped bucket |
| Web project | Runs in a WebContainer |
| Dataset | CSV with a profile of every column, readable by name from Python blocks |
| Docker, Kubernetes, Pipeline | DevOps exercises |
| Terminal | A shell saved with the note |

Math (KaTeX with a MathLive editor), `[[note links]]`, slash commands and tutor callouts are part of the document itself.

- **Autosave** waits 800 ms after the last change.
- **Realtime:** an open note subscribes to Postgres changes on itself and its blocks.
- **Export** to Markdown, JSON or print-to-PDF.
- **Sharing:** public read-only links, or collaborators with viewer or editor roles.

### 2 · Running code

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant A as Express API
  participant Q as Job queue
  participant S as Sandbox wrapper
  B->>A: code + stdin + session token
  A->>A: verify user, rate limit, size limits
  A->>Q: enqueue (3 run at once, 30 s max wait)
  Q->>S: scrubbed env, fresh temp dir, slot user
  S->>S: apply ulimits, then compile and run
  S-->>A: stdout, stderr, exit code
  A-->>B: result, then the job is killed and deleted
```

| Endpoint | Purpose |
|---|---|
| `POST /api/execute` | One run of Python, C, C++17 or Java. Supports compile-only and arguments |
| `POST /api/execute-batch` | Up to 25 test cases for Python, C++ or Java. C++ compiles once, and the batch costs one rate-limit token |
| `POST /api/run` | Interactive C, C++ or Java, streamed as NDJSON, with `/input` and `/kill` |
| `POST /api/trace` | Python execution trace |
| `/api/tutor` | Tutor, router and app agent |
| `GET /api/health` | Health check |

<details>
<summary><b>Every limit, in one table</b></summary>

<br />

| Limit | Value |
|---|---|
| Code and stdin | 50,000 characters each |
| Request body | 256 kB (tutor 32 kB) |
| Wall-clock time per job | 15 s |
| CPU time per job | 10 s |
| Address space per process (Linux) | 1 GiB, or 2 GiB for Java with a 512 MB heap |
| Processes and threads | 128 above current use on Linux, 64 on macOS |
| File size and open files | about 32 MB, 256 files |
| Queued jobs running at once | 3 |
| Interactive runs | 6 in total, 1 per user, 120 s idle, 10 min maximum, 2 MB output |
| Code runs per user | 10 a minute |
| Tutor requests per user | 12 a minute, 150 a day (`TUTOR_DAILY_LIMIT`) |

</details>

**In the browser**, no server call is needed for:

- **JavaScript**, which runs in a Web Worker inside an opaque-origin iframe with a timeout.
- **HTML and CSS**, paired for a live preview.
- **Python with scientific libraries.** Code importing NumPy, pandas, scikit-learn, SciPy, matplotlib and similar runs in a Pyodide worker, and plots and tables render under the block.
- **Node projects**, which run in a WebContainer (one per tab).

### 3 · Python tracer

`/api/trace` runs your program under a `sys.settrace` harness. It records each line of **your file only**, with local variables (nested to depth 3, at most 50 items), and stops at 2,000 steps. The browser then replays the run forwards and backwards.

### 4 · Diagram and simulation engine

Each diagram type is an entry in a registry: a renderer and, where it makes sense, a simulation. A simulation is a **pure function** that takes the diagram's current data and returns a list of snapshots, each with a caption. The same player then drives every algorithm (first, previous, play, next, last, loop, speed), and you can keep the steps and edit them.

| Group | Templates · **bold** can be simulated |
|---|---|
| Arrays and lists | array, singly, doubly and circular linked lists, matrix |
| Stacks and queues | **stack, queue, deque, circular queue** |
| Hashing | chaining, **probing** |
| Trees | **binary tree, BST, heap, trie, segment tree**, recursion tree |
| Graphs | **undirected, directed, weighted, weighted directed, DAG, union-find** |
| Algorithms | **sorting, binary search, two pointers, sliding window, intervals, pathfinding**, DP table |
| Theory of computation | **DFA, NFA, pushdown automaton, Turing machine** |
| Other | freestyle canvas |

<table>
<tr>
<td width="55%">

**What the simulations cover**

- **Graphs:** BFS, DFS, Dijkstra, topological sort, cycle detection, Prim, Kruskal
- **Sorting:** bubble, selection, insertion, merge, quick
- **Pathfinding:** BFS, Dijkstra, A\*, DFS
- **Trees:** four traversals, BST insert/search/delete, heap insert/extract/heapify
- **Automata:** run any input, view the transition table, convert between machine types (including subset construction)

Graphs can be viewed as a drawing, an adjacency list or an adjacency matrix.

</td>
<td width="45%"><img src="docs/media/bst.webp" alt="Binary search tree editor with insert slots and a validity check" /></td>
</tr>
</table>

### 5 · Terminal and DevOps blocks

The shell is written for this app: a small POSIX-style interpreter with its own `awk` and `sed`, a line editor with history and Tab completion, and a file tree saved in the browser.

| Tool | What actually happens |
|---|---|
| `python3`, `pip` | Real Python through Pyodide |
| `gcc`, `g++`, `javac`, `java` | Compiled on the execution server |
| `node`, `npm` | Real Node in a WebContainer, where the browser supports it |
| `git` | A real repository via isomorphic-git: commits, branches, merges and diffs. No remotes |
| `docker` | **Simulated.** Parses and lints the Dockerfile, models layers and the build cache, runs what it can and notes what it skips |
| `kubectl` | **Simulated.** Validates manifests against a pretend cluster: scale, kill pods, roll out, send traffic |
| `act`, pipeline blocks | GitHub Actions-style YAML with matrix, `if:` and `${{ }}`. Simulate it, or execute the `run:` steps in the WebContainer |

### 6 · Study system

- **Spaced review:** notes come back after 1, 3, 7, 14, 30 and 60 days. Marking one "hard" restarts the schedule.
- **Daily challenges:** one DSA problem and one system-design question a day, from banks of 511 and 174. DSA problems have Python, JavaScript, C++ and Java starters with a hidden test harness.
- **Study receipts:** print a slip for each session and keep them in the Vault.
- **Streak heatmap** of the days you studied.

### 7 · Workspace

Command palette (<kbd>⌘K</kbd>), Spaxe AI panel (<kbd>⌘J</kbd>), terminal (<kbd>Ctrl</kbd> + <kbd>`</kbd>), global search, outline, pinned notes, trash with restore, a global or local note graph, light and dark themes, a shortcuts sheet and optional typing sounds.

The interface uses one variable font, **Recursive**, with its monospace axis separating labels from prose. Hierarchy comes from scale and weight.

## Spaxe AI

The assistant does two separate jobs: it **tutors** you on a problem, and it **operates the app** for you. Both follow the same stance: the model suggests, and code checks before anything reaches you or your data.

### Local first, model second

```mermaid
flowchart TD
  M["Your message"] --> S{"Slash command?"}
  S -- yes --> L["Run the matching skill or mode"]
  S -- no --> K{"Keywords or block state<br/>clearly match a skill?"}
  K -- yes --> L
  K -- "not sure" --> AI{"Model router<br/>confidence 0.6 or higher?"}
  AI -- yes --> L
  AI -- "no or timeout" --> R["Ordinary tutor reply"]
```

These run **without any model**, so they work with no API key:

| Skill | What it does |
|---|---|
| Error explainer | Recognises known compile and runtime errors and explains them without fixing them |
| Test pointer | Points at what a failing test is telling you |
| Quiz | Builds cloze and term questions from your own note |
| Debug walkthrough | Six questions: expected, actual, log, reproduce, narrow, root cause |
| App commands | "open", "new note", "pin", "what's due", "find duplicates" and more, with typo tolerance |

### The hint ladder

| Level | Name | What you get |
|:---:|---|---|
| 0 | Think first | Questions that help you form your own hypothesis |
| 1 | Where to look | The concept, function or line that matters |
| 2 | Concept | The idea behind the problem |
| 3 | Approach | A direction, not a full strategy |
| 4 | Strategy | The high-level steps |
| 5 | Detailed plan | Everything short of writing the code |
| 6 | Solution | The code, only when you ask for it on purpose |

Level 6 unlocks in the app only after a level-5 hint, and the server allows it only on an explicit solution request. Hints served on device stop at level 2. The highest level used on each problem is recorded in the note.

### Answer guard

A prompt asking a model not to give code is a request, not a guarantee. So every tutor reply below level 6 is checked after it is generated.

```mermaid
flowchart LR
  G["Model reply"] --> C{"Rules find code?<br/>fences, 3+ code-like lines,<br/>one-line bodies"}
  C -- no --> J{"Guard model flags it?<br/>only when code, an error,<br/>a test or a selection is attached"}
  C -- yes --> RG["Regenerate once<br/>with a stricter instruction"]
  J -- yes --> RG
  J -- no --> OK["Show reply"]
  RG --> C2{"Still has code?"}
  C2 -- no --> OK
  C2 -- yes --> STRIP["Strip it and say so"]
```

The rules are authoritative. The guard model can only **add** flags, so if it fails, the rules still apply.

### Modes

| Mode | Command | Behaviour |
|---|---|---|
| Tutor | `/tutor`, `/hint`, `/debug` | Guides you with questions and hints |
| Examiner | `/examiner`, `/design` | Makes you defend requirements, trade-offs and edge cases |
| Reviewer | `/reviewer`, `/review` | Reads your code and says what to improve, without rewriting it |

### The app agent

```mermaid
sequenceDiagram
  autonumber
  participant U as You
  participant C as Client
  participant S as Server
  participant M as Model
  U->>C: "move my graph notes into Algorithms"
  C->>S: request + compact app snapshot
  S->>M: tool schemas
  M-->>S: tool call
  S->>S: validate against a closed schema
  S-->>C: one valid call
  C->>C: check every id against current state
  C->>U: confirmation card for risky actions
  U-->>C: OK
  C->>C: validate again, then run
```

| Group | Tools (32) |
|---|---|
| Find | `search_notes` `related_notes` `open_note` `open_subject` `open_notebook` `open_view` `read_content` `list_pinned` `recent_notes` `list_trash` `find_duplicates` `find_empty` |
| Study | `list_due` `suggest_next` `summarise_recent` `start_quiz` `add_to_review` `mark_reviewed` `remove_from_review` |
| Create | `create_subject` `create_notebook` `create_note` |
| Organise | `rename`\* `move_note`\* `move_notes`\* `move_notebook`\* `trash_note`\* `group_into_new`† `pin_note` `restore_from_trash` `copy_notes` `duplicate_note` |

<sub>\* waits for your confirmation &nbsp;·&nbsp; † asks first when it groups a subject or moves items</sub>

The server returns only the first valid tool call of a model turn, and the client runs at most 4 tools for one request.

### Models, budgets and data

| Job | Models, tried in order |
|---|---|
| Replies and agent | `openai/gpt-oss-120b` → `qwen/qwen3.8-27b` → `openai/gpt-oss-20b` |
| Routing and guard | `openai/gpt-oss-20b` → `qwen/qwen3.8-27b` |

The next model is used on a rate limit, outage or missing model. `TUTOR_AGENT_MODELS` overrides the agent's list.

- **Prompt budget:** 10,000 characters of input, the last 4 history turns, and code trimmed to 40 lines either side of an error.
- **Untrusted context:** your notes and code are marked as data, and attempts to close that wrapper are neutralised.
- **What is sent:** the context for your request goes to Groq. When the assistant reads content to suggest a name, it reads saved content only: up to 1,200 characters of a note, or up to 12 note titles and openings for a notebook.
- **Logs** record no message bodies. The API key stays on the server and is redacted from error text.

## Security

| Area | Protection |
|---|---|
| Access | Every execution and tutor endpoint needs a valid Supabase session |
| Injection | Programs run through `execFile` with argument arrays, never a shell string |
| Secrets | Each job gets a scrubbed environment, so it can't see `GROQ_API_KEY` |
| Isolation | Each job has its own temporary directory. In Docker it also runs as its own OS user (`sandbox0`–`sandbox8`) that can't read the app directory, the server's environment or another job's files |
| Cleanup | A slot is reused only after its processes are killed and its files deleted |
| Exhaustion | CPU, wall-clock, process, memory, file-size and descriptor limits, plus per-user rate limits |
| Database | Row-level security on every table. A trigger stops editors changing a note's owner or making it public |
| Origins | CORS allowlist, with cross-origin isolation headers |

Details, including what is **not** protected, are in [server/README.md](server/README.md#whats-actually-sandboxed-here) and [Known limitations](#known-limitations).

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | React 19, Vite 8, Tailwind CSS, Tiptap, Monaco, framer-motion, xterm.js, KaTeX, MathLive |
| In-browser runtimes | Pyodide, WebContainer API, isomorphic-git |
| Backend | Node.js 22+, Express 5, express-rate-limit |
| Data and auth | Supabase Postgres, Auth, Storage and Realtime |
| AI | Groq chat completions |
| Hosting | Vercel (client), Docker on Render (server) |

## Project structure

```
DEVSPAXE/
├── client/
│   ├── src/components/        editor, blocks, diagrams, terminal, tutor UI
│   ├── src/lib/               runners, simulators, shell, API client
│   │   ├── terminal/          sessions, git, line editor, file system
│   │   └── tutor/             router, local engines, agent, hint ladder
│   ├── src/data/challenges/   challenge banks
│   └── tests/                 unit tests and an end-to-end harness
├── server/
│   ├── index.js               auth, rate limits, queue, execution
│   ├── sandbox/               resource-limiting wrapper
│   ├── tutor/                 agent, answer guard, prompts, Groq client
│   └── tests/
├── supabase/                  SQL schema and fixes
└── .github/workflows/ci.yml   CI on Node 22 and 24
```

## Getting started

**You need** Node.js 22.12 or newer and a Supabase project (the free tier is fine). For server-side execution, have `python3`, `g++` and a JDK on your PATH, or use Docker. A Groq API key is optional.

**1. Database.** In the Supabase SQL editor, run these in order:

1. `supabase/schema.sql`
2. `supabase/add_collaborators.sql`
3. `supabase/schema_fixes.sql`

`RUN_THIS_IN_SUPABASE.sql` is a copy of the third file, so you can paste it in one go.

**2. Environment.**

```bash
cp client/.env.example client/.env
cp server/.env.example server/.env
```

| File | Variable | Notes |
|---|---|---|
| `client/.env` | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Your Supabase project |
| `client/.env` | `VITE_API_URL` | e.g. `http://localhost:5001/api` |
| `server/.env` | `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Same project |
| `server/.env` | `GROQ_API_KEY` | Optional. Without it the model is "not connected" and everything else works |
| `server/.env` | `FRONTEND_URL` | Production only, restricts CORS |

Never put a secret in a `VITE_*` variable: Vite bundles those into the public JavaScript.

**3. Run.**

```bash
cd server && npm install && npm start     # http://localhost:5001
cd client && npm install && npm run dev   # http://localhost:5173
```

On macOS, `./start.sh` and `./stop.sh` start and stop both.

## Testing

```bash
cd client && npm run lint && npm test   # unit tests (node:test)
cd client && npm run test:e2e           # end-to-end harness
cd server && npm test                   # API, execution, tutor and agent tests
```

CI runs on every pull request and on pushes to `main`, on Node 22 and 24: lint, unit tests and a production build for the client, and the test suite for the server.

## Known limitations

These are known and tracked; they are not hidden.

- **Code execution isn't fully sandboxed.** Submitted code is cut off from the server's secrets and files, but:
  - It can still make outbound network connections.
  - Jobs share one container: they can see each other's command lines (including program arguments) in `ps`, and they share CPU, disk and the kernel.
  - Memory is capped per process, not per job, so a job that forks many processes can still use several times the cap.
  - In local development (without the Docker image), it runs as your own user and jobs aren't isolated from each other.

  The planned fix is one short-lived container per job, or a managed runner such as Judge0 or Piston. Details are in [server/README.md](server/README.md#known-limitation-this-is-not-a-full-per-submission-sandbox).
- **`git` fails in the fallback terminal.** Where the browser can't start the Node sandbox, the terminal keeps its files in memory, and there `git status`, `add` and `commit` stop with an `ENOENT` error.
- **One server test fails where `/bin/sh` is `dash`** (Ubuntu, for example). The task-cap test calls `ulimit -u`, which `dash` doesn't support.
- **One server instance.** The job queue is in memory, so the execution service can't scale horizontally yet.
- **Collaboration is last-write-wins.** Two people editing the same note at once can overwrite each other.
- **Challenge question sources aren't recorded.** The daily challenges are built from third-party datasets whose original sources and licences aren't documented here.
- **Notes have no URLs.** Navigation is in React state, so a note can't be bookmarked and the back button doesn't move between notes.
- **Public notes show the owner's email** as attribution.
- **The app shell is desktop-first.**
- **Subject and notebook deletes are several browser requests, not one transaction.** If one fails midway, an empty subject, an empty notebook or an empty "Unsorted" notebook can be left behind, and image files can stay in storage. Kept contents are moved before anything is deleted. A note added to a notebook from another tab during a keep-notes delete can still be deleted with it.

## License

Copyright © 2026 Aviral Pratap. All rights reserved. This is proprietary software, **not open source**; see [LICENSE](LICENSE).

- You may read the code here.
- If you are assessing the author (for example for a job or internship), you may also run an unmodified local copy for that assessment.
- Copying, modifying, deploying, redistributing, submitting it as your own or as coursework, and using it for AI training are not permitted without written permission.

Third-party libraries, datasets and question text remain under their owners' terms.
