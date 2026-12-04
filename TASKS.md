# Development Tasks

Status: ✅ done and verified (unit tests and/or browser E2E) · 🟡 implemented, manually checked only · ⬜ open

## Phase 1 — Core editor MVP
- ✅ Canonical model, Zod schema, migrations framework, invariants
- ✅ Hierarchy (unlimited depth, cycle prevention), architecture tree, breadcrumbs, back/forward/up
- ✅ Canvas: create, drag, resize, multi/box select, copy/paste/duplicate/delete, snap, fit, minimap, context menus
- ✅ Ports, connections, drop-on-node/drop-on-canvas creates matching ports
- ✅ Internal diagrams (double-click / Enter), boundary blocks with external peers + navigation
- ✅ Boundary bindings, cross-hierarchy resolution, interface rename propagation
- ✅ Undo/redo; local persistence (IndexedDB), autosave, reload; recovery snapshots
- ✅ JSON export/import with validation and error messages
- ✅ Mermaid export (scopes, compact/detailed, LR/TB, legend, syntax validated), Markdown export (recursive)
- ✅ Print document view → PDF (verified via Chromium PDF)
- ✅ Representative multi-level test fixture (src/tests/orchardRobotFixture.ts; not shipped in the app)
- 🟡 Keyboard shortcuts (macOS ⌘ / Linux Ctrl), align/distribute, nudge

## Phase 2 — Structured interfaces
- ✅ ROS 2 pack: node metadata, topics/services/actions/TF kinds, QoS fields, distinct edge styles + legend
- ✅ Interface registry, interface inspector (resolved producers/consumers, diagrams, merge)
- ✅ Parameters (TBD, profile overrides), TF editor + tree view + validation
- ✅ Validation panel (generic + ROS 2 rules) with navigation to the affected entity
- 🟡 Global search (Ctrl/⌘+K)
- ✅ ELK auto layout with stored orthogonal routes, optional port optimization, stable flow direction
- ✅ Parallel-connection bundling (canvas, SVG, draw.io)

## Performance
- ✅ Local drag/resize geometry, viewport outside the project, lookup index, stable render objects, memoized edge paths, deferred shared validation

## Phase 3 — Documentation
- ✅ SVG (faithful canvas) export, export previews, profile filtering
- ✅ draw.io export (page per level, page links, ports, routes, profile layers)
- ✅ Implementation profiles + comparison view
- ⬜ Persisting full document-export presets per project (only shared settings persist today)

## Phase 4 — Future
- ⬜ Interactive HTML viewer, ROS 2 graph import, package/launch/YAML generation, version comparison
- ⬜ Move-to-diagram UI, drag helper lines, Playwright tests in CI
