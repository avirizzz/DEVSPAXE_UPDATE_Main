# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Computer science students working through material on their own — self-study
sessions at a desk, building up a body of notes across a semester or longer.
Single-user authoring is the normal case; sharing and collaboration exist but
are secondary to one person working through their own material.

## Product Purpose

DEVSPAXE is a unified study workspace where prose notes, runnable code, and
interactive data-structure diagrams live together in a single document. The
point is that a student working through an algorithm can explain it, run it,
and visualize it without leaving the page or switching tools.

Success is a student returning to a note weeks later and having the
explanation, the working code, and the visual trace all still together and
still usable.

## Positioning

The combination is the product. Competing tools each hold one third of it:
note apps (Notion, Obsidian) have no execution or algorithm visualization;
judges and playgrounds (LeetCode, replit) run code but hold no structured
notes; visualizers (VisuAlgo) animate canned algorithms you cannot edit or
annotate. DEVSPAXE's claim is that all three are the same document.

## Operating Context

- Desktop-first, long focused sessions (the current app is desktop-only).
- A note is a vertical stack of heterogeneous blocks: text, code, diagram,
  pseudocode, image, web project, plus terminal, Docker, Kubernetes,
  pipeline and dataset blocks.
- Content is organized in a three-level hierarchy: Subject → Notebook → Note,
  plus a cross-note link Graph.
- Code runs two ways: in-browser (JavaScript in a sandboxed iframe, HTML/CSS
  preview, Python via Pyodide, WebContainer web projects) and server-side
  (Python, C, C++, Java via an authenticated execution API with stdin,
  arguments and interactive input).

## Capabilities and Constraints

Confirmed, present in the codebase:

- Block types: text (rich text with `[[` note linking), code (6 languages:
  JavaScript, Python, C++, Java, HTML, CSS; C also runs server-side),
  diagram (35 templates, see `client/src/components/diagrams/templates.js`),
  pseudocode, image, web project (WebContainer), and simulated terminal,
  Docker, Kubernetes, CI-pipeline and dataset blocks.
- Diagram step-simulation exists for 26 of the 35 types (see
  `client/src/components/diagrams/registry.js`). The 9 without it are array,
  the three linked lists, hash map (chaining), matrix, recursion tree, DP
  table and freestyle; those are manual/editable only.
- Python execution tracing on the server: the student's own variables
  animate line by line.
- Subjects, notebooks, notes, knowledge graph (force-directed canvas), global
  search, trash with restore for notes, permanent subject/notebook delete
  with a keep-or-delete-contents choice, command palette, public note sharing,
  collaborators with viewer/editor roles (owner and visibility columns locked
  by a database trigger).
- Study features: AI tutor (Groq; hint ladder, examiner/reviewer modes,
  guarded against giving full solutions), an app agent with 32 validated
  tools (including AI-suggested titles for notes and notebooks) and user
  confirmation for destructive actions, spaced review,
  quizzes, daily coding challenges.
- Supabase auth + Postgres with row-level security; an Express service for
  server-side code execution and the tutor.
- Per-block autosave (debounced); realtime block sync is last-write-wins and
  not conflict-free.

Constraints:

- No deep-linkable routing today: navigation state is React state, so a note
  has no URL. Any navigation redesign should treat addressable notes as the
  target state even if routing lands in a later pass.
- Content scale per user is undecided; design for the hundreds-of-notes case
  so it degrades gracefully in both directions.
- WebContainer allows exactly one instance per browser tab, so only one web
  project block can run at a time.

## Brand Commitments

- Name: DEVSPAXE. Wordmark assets exist at `logo.png` / `transplogo.png` and
  `client/public/`.
- No other binding brand constraints were established.

## Evidence on Hand

- Real working features listed above; no testimonials, customers, pricing,
  benchmarks, or press exist. Future work must not fabricate any.
- README, PRODUCT.md and server/README.md were checked against the code on
  2026-12-11 and must be kept in sync with it: any change that alters a
  feature, figure, limit or security property updates these docs in the same
  change. If they ever disagree, the code is the truth and the docs are the
  bug.

## Product Principles

1. **One document, three media.** Text, code, and diagrams are peers in the
   same note. No design decision should make one feel like the primary
   citizen and the others like attachments.
2. **Authoring speed over chrome.** A student mid-thought should reach any
   block type and any note in as few deliberate actions as possible.
3. **Durable over clever.** Content a student accumulated months ago must
   stay findable and intact; never trade reliability for novelty.
4. **Earned visual weight.** Visual emphasis goes to the student's own
   content, not to the application's furniture.

## Accessibility & Inclusion

Target: **WCAG 2.1 AA**, committed by the user. Full keyboard navigation,
screen-reader labels and roles, managed focus (including modals and
popovers), visible focus indication, and contrast compliance in both themes.

Current state: substantial work is in place (about 670 `aria-*` attributes,
about 130 `role` attributes, a skip link and focus management in some
dialogs), but the app has not been audited against WCAG 2.1 AA, so
compliance is not claimed.
