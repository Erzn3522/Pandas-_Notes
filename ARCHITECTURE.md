# Architecture Decisions

## 1. Canonical model is the single source of truth
`src/domain/models/types.ts` defines a versioned (`schemaVersion: 1`) JSON model. React Flow
nodes/edges (`features/canvas/flowModel.ts`), Mermaid, Markdown, SVG and the print view are all
**derived** from it. Collections are id-keyed records with stable prefixed ids (`node_…`, `port_…`).

Separation:
| Concern | Where |
|---|---|
| Engineering entities | `nodes`, `ports`, `parameters`, `tfRelations` |
| Interface definitions | `interfaces` (canonical, one per name) |
| Hierarchy | `node.diagramId` (placed in) + `node.childDiagramId` / `diagram.ownerNodeId` (implemented by) |
| Interface bindings | `boundaryBindings` |
| Presentation | `diagram.layout`, `diagram.boundaryLayout`, `diagram.viewport`, `diagram.portSides`, `diagram.edgeRoutes` |
| Profiles | `profiles` + `node.profileIds` (empty = shared) + `parameter.profileValues` |
| Project metadata | `metadata`, `exportSettings` |

Invariants (`domain/graph/invariants.ts`) are checked on every load; fatal ones (missing root,
owner mismatch, hierarchy cycles) reject an import, others surface in validation.

## 2. Hierarchy
A tree by construction: every node lives in exactly one diagram, every non-root diagram has exactly
one owner node. Cycles can only arise from moves; `moveNodeToDiagram` rejects moving a node into
its own subtree. All traversal functions are cycle-safe for corrupted input. Depth is unlimited.

## 3. Interfaces and cross-hierarchy resolution
- A `LogicalInterface` (topic, service, action, TF, hardware link, …) is canonical; ports reference it
  by id. Producers/consumers are **derived** from ports (`out` = publisher/server, `in` =
  subscriber/client, `inout` = both) — never stored twice.
- Connecting ports adopts/propagates the interface; creating an interface whose name exists reuses
  it (`getOrCreateInterface`) and `createInterface`/`renameInterface` reject duplicates. Mismatched
  interfaces are kept and flagged, never discarded.
- A subsystem's public port is bound to inner ports with explicit `BoundaryBinding`s.
  `resolveDown` follows bindings to leaf producers/consumers through any depth; `resolveUp` gives the
  enclosing chain. No string matching is used anywhere.
- Renaming an interface changes one record; every diagram, boundary block and export reads it.

## 4. State, undo and persistence
- Zustand store (`state/store.ts`) holds the immutable project; every edit is a pure domain
  operation run inside immer `produce` via `commit()`. Undo/redo are snapshot stacks (structural
  sharing keeps them cheap, limit 200). Drags/resizes are one undo step (gesture base snapshot).
- Domain operations (`domain/operations`) have no React dependency and are unit-tested directly.
- IndexedDB (`persistence/db.ts`): `projects` + rolling `backups` (recovery snapshots on manual save,
  every 5 min of editing, before import/restore). Autosave is debounced (700 ms) and flushed on
  tab hide/unload. UI preferences live in localStorage, never project data.
- Import always validates (Zod + migrations + invariants) before anything is replaced.

## 5. Extensibility
Node types, interface kinds and validation rules are registered data
(`domain/registry`, `domain/validation`). Template packs (`templates/generic`, `templates/ros2`)
register them; the core knows nothing about ROS. Projects choose packs in
`metadata.templatePacks`; unknown types are preserved and rendered with a fallback.

## 6. Exporters
All exporters take an `ArchitectureProject` (never UI state). Markdown and the print/PDF view
render the same `DocumentModel` (`exporters/document`), so they cannot diverge. Output is
deterministic (stable ordering, sorted JSON keys) for Git review.
- Mermaid = semantic view (Mermaid re-layouts). SVG = faithful canvas arrangement, using the same
  geometry module (`domain/graph/geometry.ts`) as the canvas.
- PDF: browser print of a dedicated document view (A4, page numbers via `@page` margin boxes,
  optional landscape pages). Chosen over bundling a PDF library or headless server: no server, vector
  diagrams, and Chromium output verified in tests. Trade-off: page-number TOC is not available.

- draw.io (`exporters/drawio`): one-way, layout-faithful `.drawio` file. One page per hierarchy
  level; decomposed components link to their page (`data:page/id,<diagramId>`), inner pages link
  up. Ports are child cells of their component and connections attach to ports, so components can
  be moved in draw.io without losing connections. Cell ids derive from model ids
  (`n:`, `p:`, `e:`, `b:`, `bd:`), so output is deterministic. Profiles can be filtered or exported
  as draw.io layers. Changes made in draw.io are not imported back.

## 7. Routing
Port sides (left/right override per port) and connection routes (style + waypoints) are
presentation data stored per diagram, so they never affect the engineering model or Mermaid/Markdown.
Both are optional fields with defaults: older files load unchanged (no schema version bump).
`routePath` in `domain/graph/geometry.ts` is shared by the canvas and SVG export. Routes are pruned
when their connection disappears; auto-layout keeps each route's style but drops stale bend points.

## 8. Layout
ELK (layered, port-aware, **orthogonal edge routing**) for interactive auto-layout, lazy-loaded.
ELK's routes are stored as `edgeRoutes` (style `orthogonal` + bend points), so the canvas, SVG and
draw.io all draw the same paths. Port placement has three modes: *keep*, *standard* (inputs left,
outputs right; a first ELK pass with `FIXED_SIDE` ports picks the order) and *free* (first pass
with `FREE` ports picks sides and order); the chosen sides/order are applied, then a final pass
routes against the real port geometry. Cycle breaking follows
a producer-first node order so repeated runs keep a stable left-to-right flow. In bundle mode the
components are arranged with the real connections first, then bundles are routed with interactive
layering. On the example's root level: positions only 103 crossings; keep 59; standard 31 (7 bundled);
free 22 (4 bundled). A small deterministic layered layout is used for seeded data.

Bundles (`domain/graph/bundles.ts`) are a derived view: connections between the same ordered pair of
components are drawn as one line; the model is unchanged and selecting the line selects its members.

## 9. Migrations
`domain/schemas/migrations.ts`: raw-JSON step functions `N → N+1`. Newer-than-supported files are
rejected with a clear message. Unknown top-level keys are kept in `extensions`; entity schemas are
`looseObject` so unknown optional metadata round-trips.

## 10. Interaction performance
- **Live gestures stay local.** Node/boundary dragging and resizing update React Flow through a
  local override map in `Canvas.tsx`; the project is written once on drop (one commit = one undo
  step). Pan/zoom viewports live in `store.viewports` and are merged into the project only when it
  is saved (`projectWithViewports`). Neither produces new project versions while interacting.
- **Lookup index.** `domain/graph/projectIndex.ts` builds a WeakMap-cached index (ports by node,
  port sides/rows, nodes by diagram, connections/bindings by diagram and port) for frozen,
  non-draft projects. Store projects are deep-frozen (immer), so hot queries are O(1); drafts and
  mutable objects fall back to scanning and can never read a stale index. An equivalence test
  checks indexed and scanned answers match for every query.
- **Stable render objects.** `useStableItems` reuses unchanged React Flow node/edge objects so
  memoized renderers skip them; edge paths are memoized per endpoint/route.
- **Deferred validation.** Validation is shared (WeakMap per project version) and recomputed only
  after edits pause (~250 ms, idle time).
- Measured (production build, headless Chromium, 80-component fixture): root-level drag frame time
  p95 33.3 ms → 16.8 ms (no dropped frames at 60 Hz).

## Known limitations
- Single-user, single-tab: concurrent edits of one project in two tabs overwrite each other (last save wins).
- QoS compatibility checks only cover reliability and durability.
- Moving a node to another diagram is available in the domain layer but not yet in the UI (use cut/paste).
- Helper alignment lines while dragging are not implemented (snap-to-grid + align/distribute commands are).
- Interactive HTML viewer export is not implemented (Phase 4).
