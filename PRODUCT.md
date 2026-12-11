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
  pseudocode, image, web project.
- Content is organized in a three-level hierarchy: Subject → Notebook → Note,
  plus a cross-note link Graph.
- Code runs two ways: in-browser (JavaScript, HTML/CSS preview, WebContainer
  web projects) and server-side (Python, C++, Java via an authenticated
  execution API with stdin support).

## Capabilities and Constraints

Confirmed, present in the codebase:

- Block types: text (rich text with `[[` note linking), code (6 languages),
  diagram (22 interactive templates incl. stack, queue, linked list, tree,
  graph, heap, trie, DP table, recursion tree, pathfinding, freestyle canvas),
  pseudocode, image, web project (WebContainer).
- Diagram step-simulation exists for 3 of the 22 types (sorting, binary
  search, tree traversal); the rest are manual/editable only.
- Subjects, notebooks, notes, knowledge graph
  (force-directed canvas), global search, public note sharing, collaborators
  with viewer/editor roles.
- Supabase auth + Postgres with row-level security; an Express service for
  server-side code execution.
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
- README contains several claims not backed by the code (a "pseudocode
  runner" that does not exist, a linked deployment guide and LICENSE that are
  absent, and several wrong figures). Treat the code as truth over the README.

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

Current state is the opposite: zero `aria-*` or `role` attributes exist
anywhere in the app, no focus traps, no skip links, and several icon-only
controls have no accessible name. The overhaul owns closing this gap.
