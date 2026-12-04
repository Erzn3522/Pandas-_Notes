# Hierarchical Architecture Editor

A local-first, browser-based editor for hierarchical software/hardware architectures with structured,
cross-level interfaces and generated documentation (Mermaid, Markdown, PDF, SVG, draw.io, JSON).
Ships with a generic and a ROS 2 template pack. On first start an empty project is created.

No server, no account: projects are stored in your browser (IndexedDB). Export JSON for backups and sharing.

## Requirements
Node.js 20+ (tested with 22), npm. A Chromium-, Firefox- or WebKit-based browser.

## Install & run
```bash
npm install
```
```bash
npm run dev        # http://localhost:5173
```
```bash
npm run build      # typecheck + static build in dist/ (deployable to any static host)
```
```bash
npm run preview    # serve the build
```
```bash
npm test           # unit + integration tests (Vitest)
```
```bash
npm run typecheck
```

## Usage
- **Navigate**: double-click a component (or select + Enter) to open its internal architecture;
  breadcrumbs, Alt+↑, Alt+←/→ and the Hierarchy tree move between levels.
- **Build**: drag components from the Library (or right-click the canvas). Add ports from the node
  toolbar or inspector. Drag from a port to another port to connect; drop on a component body to
  create a matching port; drop on empty canvas to create a new connected component.
- **Cross-level interfaces**: inside a subsystem, its public ports appear as boundary blocks. Drag from
  a boundary block to an internal port to bind them. Rename an interface once (Interfaces tab or
  inspector) and every level and export follows.
- **Ports**: in the inspector, ports are grouped by the side of the component they sit on; drag
  the ⋮⋮ grip or use ▲/▼ to change their order on the node.
- **Auto layout**: Shift+L arranges the current level and routes every connection orthogonally
  (routes are saved, so SVG and draw.io exports match). The layout menu (toolbar ⊞▾) sets how ports
  are placed — *Keep* (no port changes), *Inputs left, outputs right* (order optimized within each
  side) or *Free* (sides and order chosen for the fewest crossings); the choice is remembered. The
  bundle button shows parallel connections between two components as one line (also for SVG/draw.io).
- **Tidy connections**: right-click a component → “Auto-orient ports toward connections”, or flip a
  single port with the ◧/◨ button in the inspector. Select a connection and drag a “+” (or Alt+drag anywhere on a line) to add bend
  points (drag to move, double-click to remove); choose Curved / Orthogonal / Straight in the
  connection's context menu or inspector.
- **Focus**: selecting a component, boundary block or connection fades everything not directly
  connected to it; click empty canvas to restore.
- **Profiles**: choose Simulation / Real hardware / Replay in the toolbar to dim components outside the
  profile; compare profiles from the toolbar.
- **Export**: Export dialog (Ctrl/⌘+E) for Mermaid, Markdown, SVG, draw.io, JSON; “Document” opens the print
  view — use the browser's Print → Save as PDF.
- Press `?` for all keyboard shortcuts.

## Project layout
```
src/domain      model, schema/migrations, hierarchy, interface resolution, operations, validation, profiles
src/templates   generic + ros2 template packs
src/exporters   json, mermaid, markdown (+ shared document model), svg
src/persistence IndexedDB + preferences
src/state       store (undo/redo), commands, project service (autosave, import/export)
src/features    canvas, hierarchy, inspector, library, interfaces, export, document, search, validation, tf, profiles
```
See `ARCHITECTURE.md` for design decisions and `TASKS.md` for status.

## Known issues
- `npm audit` reports advisories in dev tooling (vitest/tinypool) and in Mermaid's transitive KaTeX
  dependency; they do not affect the built static app's core editing, but review before deploying publicly.
- See “Known limitations” in `ARCHITECTURE.md`.
