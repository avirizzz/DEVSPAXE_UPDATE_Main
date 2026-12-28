<div align="center">

  <img src="transplogo.png" alt="DEVSPAXE Logo" width="220" />

  # DEVSPAXE
  **A study workspace where notes, runnable code and algorithm diagrams live in one document**

  [![CI](https://github.com/avirizzz/DEVSPAXE_UPDATE_Testing/actions/workflows/ci.yml/badge.svg)](https://github.com/avirizzz/DEVSPAXE_UPDATE_Testing/actions/workflows/ci.yml)
  [![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
  [![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vitejs.dev/)
  [![Node.js](https://img.shields.io/badge/Node.js-22+-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
  [![Supabase](https://img.shields.io/badge/Supabase-Postgres-3ECF8E?style=flat-square&logo=supabase&logoColor=white)](https://supabase.com/)
  [![License](https://img.shields.io/badge/License-Proprietary-red.svg?style=flat-square)](LICENSE)

  [Features](#features) • [Architecture](#architecture) • [Getting started](#getting-started) • [Testing](#testing) • [Security](#security) • [Known limitations](#known-limitations)

</div>

---

## Overview

DEVSPAXE is a study workspace for computer-science students. A note is a stack of blocks (rich text, code, diagrams, pseudocode, images, web projects), so a student working through an algorithm can explain it, run it and visualise it on the same page.

Notes are organised as **Subject → Notebook → Note**, with `[[links]]` between notes and a graph view of those links.

## Features

### Running code
- **Server-side:** Python 3, C, C++17 and Java 17, compiled and run by a Node/Express service. Supports stdin, command-line arguments and interactive input.
- **In the browser:**
  - JavaScript runs in a sandboxed `<iframe>`.
  - HTML and CSS blocks can be paired for a live preview.
  - Python also runs locally through Pyodide in a web worker.
  - Web-project blocks run in a WebContainer (one per browser tab).
- **Python execution tracing:** step through your own program line by line and watch its variables change.

### Diagrams
- **35 editable diagram templates:**
  - Arrays, stacks, queues, deques and circular queues.
  - Three kinds of linked list.
  - Hash tables (probing and chaining), matrices.
  - Binary trees, BSTs, heaps, tries, segment trees and union-find.
  - Five graph variants.
  - Recursion trees, DP tables, intervals, pathfinding grids.
  - Sorting, binary search, two pointers and sliding window.
  - Automata (DFA, NFA, PDA, Turing machine) and a freestyle canvas.
- **Step-by-step simulation for 26 of the 35 templates.** Examples: sorting algorithms, BFS/DFS/Dijkstra/topological sort, heap and BST operations, trie and union-find operations, pathfinding, and running input through an automaton.

### Study tools
- **AI tutor** (optional; needs a Groq API key):
  - Gives hints on a ladder that avoids handing out full solutions.
  - Has examiner and reviewer modes, quizzes and a scripted debugging walkthrough.
- **App assistant:** finds, creates and organises notes through 32 validated tools. Destructive actions wait for your confirmation.
  - Ask it to name a note or notebook and it reads the content, then proposes a title through the usual rename confirmation. Only saved content is read: up to 1200 characters of a note, or up to 12 note titles and openings for a notebook, sent to Groq.
- **Spaced review** of notes, quizzes and daily coding challenges.
- **Simulated terminal and DevOps blocks:** a shell, git, Docker, Kubernetes and CI pipelines, all simulated in the browser for practice.

### Collaboration
- Public share links for individual notes.
- Collaborators with viewer or editor roles, enforced by Postgres row-level security. A database trigger stops editors changing a note's owner or making it public.
- Global search, trash with restore for notes, and a command palette.
- Deleting a subject or notebook asks whether to delete everything inside it or keep the contents. Kept notebooks become uncategorised; kept notes move to a notebook you pick or to a new "Unsorted" one. Either way the delete is permanent and skips the trash. You can only delete subjects and notebooks you own.

## Architecture

```
┌──────────────────────────────────────────────┐
│ Browser: React 19 + Vite                     │
│ Tiptap (notes), Monaco (code), Pyodide,      │
│ WebContainer, sandboxed iframes              │
└───────────────┬──────────────────┬───────────┘
                │                  │
                ▼                  ▼
┌──────────────────────────┐ ┌──────────────────────────────┐
│ Supabase                 │ │ Node.js + Express (Docker)   │
│ Postgres, Auth (JWT),    │ │ /api/execute, /api/run,      │
│ row-level security,      │ │ /api/trace: code execution   │
│ private image storage    │ │ /api/tutor: AI tutor + agent │
└──────────────────────────┘ └───────┬──────────────┬───────┘
                                     │              │
                                     ▼              ▼
                     ┌──────────────────────┐ ┌──────────────┐
                     │ g++, python3, JDK 17 │ │ Groq API     │
                     │ behind a resource-   │ │ (LLM, model  │
                     │ limiting wrapper     │ │  fallback)   │
                     └──────────────────────┘ └──────────────┘
```

The AI tutor and agent are described in [server/tutor/](server/tutor/) and [client/src/lib/tutor/](client/src/lib/tutor/).
- The server validates every model tool call against a closed schema.
- The client checks every id the model uses against the app's current state.
- Destructive actions are confirmed by the user and re-validated before they run.

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | React 19, Vite 8, Tailwind CSS, Tiptap, Monaco, framer-motion, xterm.js, Pyodide, WebContainer API |
| Backend | Node.js 22+, Express 5, express-rate-limit, `child_process.execFile` |
| Data and auth | Supabase Postgres, Auth and Storage, with row-level security |
| AI | Groq chat completions (gpt-oss and Qwen models, with fallback) |
| Hosting | Vercel (client), Docker on Render (server) |

## Project structure

```
DEVSPAXE/
├── client/                  React app
│   ├── src/components/      Blocks, editor, diagrams, terminal, tutor UI
│   ├── src/lib/             API client, runners, simulators, tutor logic
│   ├── src/data/challenges/ Challenge sets built by client/scripts/build_challenges.py
│   └── tests/               Unit tests (node:test) and an end-to-end harness
├── server/                  Express service
│   ├── index.js             Auth, rate limits, job queue, code execution
│   ├── sandbox/             Resource-limiting wrapper for submitted code
│   ├── tutor/               AI tutor, agent, guard and Groq client
│   └── tests/
├── supabase/                schema.sql, add_collaborators.sql, schema_fixes.sql
└── .github/workflows/ci.yml Lint, tests and build on Node 22 and 24
```

## Getting started

### Prerequisites
- Node.js 22.12 or newer.
- A Supabase project (the free tier is fine).
- For server-side execution: `python3`, `g++` and a JDK on your PATH, or Docker.
- Optional: a Groq API key for the AI tutor.

### 1. Database
In the Supabase SQL editor, run these files in order:
1. `supabase/schema.sql`
2. `supabase/add_collaborators.sql`
3. `supabase/schema_fixes.sql`

`RUN_THIS_IN_SUPABASE.sql` is a copy of the third file, so you can paste it in one go.

### 2. Environment
```bash
cp client/.env.example client/.env
cp server/.env.example server/.env
```
- **`client/.env`:** set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_API_URL` (e.g. `http://localhost:5001/api`).
- **`server/.env`:** set `SUPABASE_URL` and `SUPABASE_ANON_KEY`.
  - `GROQ_API_KEY` is optional. Without it, the tutor shows "not connected" and everything else still works.
  - `FRONTEND_URL` is only needed in production, to restrict CORS.

Never put a secret in a `VITE_*` variable: Vite bundles those into the public JavaScript.

### 3. Run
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
CI runs lint, the unit tests and a production build on Node 22 and 24 for every push and pull request.

## Security

- **Authentication:** every execution and tutor endpoint needs a valid Supabase session.
- **No shell injection:** programs run through `execFile` with argument arrays, never a shell string.
- **Limits per signed-in user:**
  - 10 code runs a minute.
  - 12 tutor requests a minute and 150 a day.
- **Size limits:** code and stdin are capped at 50,000 characters each.
- **Time limits:** each job has a 15-second wall-clock limit and a 10-second CPU limit.
- **Concurrency:** at most 3 queued jobs run at once, plus up to 6 interactive runs.
- **Resource limits on submitted code:** caps on processes/threads (to stop fork and thread bombs), file size and open files, and on Linux an address-space cap per process (1 GiB; 2 GiB for Java, whose heap is capped at 512 MB).
- **Isolation of submitted code:**
  - Every job gets a scrubbed environment, so server secrets such as `GROQ_API_KEY` aren't visible to it.
  - Every job runs in its own temporary working directory.
  - In the Docker image, each job runs as its own slot OS user (`sandbox0`–`sandbox8`), which can't read the app directory, the server's process environment, or another job's files. A slot is reused only after everything it ran has been killed and its files deleted.
  - Details are in the [server README](server/README.md#whats-actually-sandboxed-here).
- **Database:** every table has row-level security. Note owner and visibility columns are locked by a trigger.
- **Secrets:** the Groq key stays on the server and is redacted from any error text.

## Known limitations

These are known and tracked; they are not hidden.

- **Code execution isn't fully sandboxed.** Submitted code is cut off from the server's secrets and files, but:
  - It can still make outbound network connections.
  - Jobs share one container: they can see each other's command lines (including program arguments) in `ps`, and they share CPU, disk and the kernel.
  - Memory is capped per process, not per job, so a job that forks many processes can still use several times the cap.
  - In local development (without the Docker image), it runs as your own user and jobs aren't isolated from each other.

  The planned fix is one short-lived container per job, or a managed runner such as Judge0 or Piston. Details are in [server/README.md](server/README.md#known-limitation-this-is-not-a-full-per-submission-sandbox).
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
