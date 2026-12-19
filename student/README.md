# SchemaCanvas Student

[Open SchemaCanvas Student](https://emorypw.github.io/schemacanvas/student/). The editor starts with a blank sheet and leaves the choice of shapes, labels, formatting and connections to the student. It runs independently of Pro, without a CDN, an account or a backend.

The public Pages build (`npm run build`) puts only the compiled Student HTML, CSS and JavaScript in `dist/student/`. The two editions share a public origin, but each uses its own storage keys and file format. For assessment isolation, serve the Student build separately with appropriate access controls.

## Local preview

From the worktree root with Node 26, run:

```sh
node student/stage.mjs
node scripts/serve-static.mjs .tmp/student 8126
```

Open http://127.0.0.1:8126/. Repeat the staging command after changes, then refresh the page.

Serve only `.tmp/student/`, never the source directory `student/`. The staging script copies only `index.html`, `style.css`, `app.mjs`, `model.mjs`, `geometry.mjs`, `render.mjs`, `gestures.mjs` and `inspector.mjs`. It rejects unexpected entries in the output directory. Keep documentation, tests, Pro and all examples out of the preview. This local preview does not deploy anything.

## Drawing controls

- **Mouse or touch:** Drag a shape from the toolbar, or choose a tool and click or tap the sheet. Use Select to move objects and drag handles to resize them. Double-click or double-tap to edit a label.
- **Desktop keyboard:** Tab through the controls. Use Place shape, the Object and Cell lists, and numeric fields to work without dragging. For connections, choose From and To, then Draw connection. Outside input fields, Enter edits the selection, Escape cancels or deselects, and Delete or Backspace removes the selection. Use Ctrl/Cmd+Z to undo and Ctrl/Cmd+Shift+Z to redo.
- **Shapes and rows:** Draw squares, circles, rectangles, ellipses, diamonds, triangles and single-row tables. Edit labels and underlines, choose single, double or dashed strokes, and add, remove, resize or reorder cells.
- **Connections:** Choose Connect and select two endpoints on shapes or individual cells. Set arrows and labels at either end. Add, move or delete bends to route lines manually. Check crossings and overlaps yourself.

One 1,200 × 800 sheet holds up to 500 shapes or tables and 1,000 connections, with up to 32 cells per table and 64 bends per connection.

## Files and scope

Use **Save** for editable Student JSON and **Export SVG** for printing or submission. Browser autosave is a convenience, not a backup. Student migrates v1 drawings and legacy autosaves to v2. The JSON limit is 2,000,000 UTF-8 bytes. Opening an invalid file leaves the current drawing intact.

Student checks file structure, not drawing correctness. It does not open Pro projects or read Pro autosaves. It offers no templates, conversion, automatic layout, model validation or grading. It cannot restrict access to other tabs or tools.

## Tests and implementation record

Run Student tests separately from the worktree root:

- `node --test student/*.test.mjs` runs the Node tests.
- `node e2e/student/smoke.mjs` runs browser acceptance checks, including `tables.mjs`. Run `npm ci`, install Playwright Chromium with `npx playwright install chromium`, and start the staged local server first.
- `npm run test:all` runs the Pro and Student unit suites and builds both editions. To exercise the bundled Student app while `npm run serve:dist` is running, use `STUDENT_URL=http://127.0.0.1:4173/schemacanvas/student/ node e2e/student/smoke.mjs`.

Student v2 passed the Node model and routing tests and the Chromium acceptance suite. The browser checks follow a double arrow through renaming, reordering, width changes, moving both rows, undo, reload, JSON import and SVG export. The test measures the tip against the rendered cell border, not just its saved ID. A separate migration check reopened a multilingual v1 autosave containing 500 shapes and 1,000 connections, saved v2 JSON and reopened it in a fresh browser context.

The desktop and mobile checks used Chromium, including touch emulation, not physical mobile devices. Automatic routing does not avoid every intervening object. Use manual bends where necessary; a title may move to clear a line when a drag finishes.
