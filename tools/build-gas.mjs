// Generates the Apps Script files that are derived from shared code:
//   backend/Session.gs     ← shared/session.ts, bundled as the global `SessionLogic`
//   backend/DefaultTree.gs ← backend/defaultTree.json, as the global `DEFAULT_TREE`
// Run with `npm run build:gas` (also runs before `npm test` and `npm run gas:push`).
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const banner = (src) => `// GENERATED from ${src} by tools/build-gas.mjs. Do not edit by hand.\n`;

const result = await build({
  entryPoints: [resolve(root, 'shared/session.ts')],
  bundle: true,
  format: 'iife',
  // Not `Session`: that name is a built-in Apps Script service.
  globalName: 'SessionLogic',
  target: 'es2019',
  write: false,
  legalComments: 'none',
});
writeFileSync(resolve(root, 'backend/Session.gs'), banner('shared/session.ts') + result.outputFiles[0].text);

const tree = JSON.parse(readFileSync(resolve(root, 'backend/defaultTree.json'), 'utf8'));
writeFileSync(
  resolve(root, 'backend/DefaultTree.gs'),
  banner('backend/defaultTree.json') + 'var DEFAULT_TREE = ' + JSON.stringify(tree, null, 1) + ';\n',
);

console.log(`build:gas → backend/Session.gs, backend/DefaultTree.gs (${tree.length} nodes)`);
