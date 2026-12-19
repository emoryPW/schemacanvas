// Build a private static preview from a positive list. Never copy tests or documentation.
import { copyFile, mkdir, readdir } from 'node:fs/promises';

const runtime = [
  'index.html', 'style.css', 'app.mjs', 'model.mjs', 'geometry.mjs',
  'render.mjs', 'gestures.mjs', 'inspector.mjs',
];
const output = new URL('../.tmp/student/', import.meta.url);
await mkdir(output, { recursive: true });
const unexpected = (await readdir(output, { withFileTypes: true }))
  .filter(entry => !entry.isFile() || !runtime.includes(entry.name));
if (unexpected.length) throw Error('Unexpected files in .tmp/student. Check that directory before serving it.');
for (const name of runtime) await copyFile(new URL(name, import.meta.url), new URL(name, output));
console.log(`Staged ${runtime.length} Student runtime files in .tmp/student`);
