// Bundles every function handler named in manifest.yml the way Forge does (one Node bundle per
// entry file) and confirms each handler is an exported function. Catches unresolved imports and
// renamed exports before `forge deploy` does.
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';

const manifest = parse(readFileSync('manifest.yml', 'utf8'));
const functions = manifest.modules.function ?? [];
const files = [...new Set(functions.map((f) => f.handler.split('.')[0]))];
const outdir = mkdtempSync(join(tmpdir(), 'racktwin-bundle-'));
const require = createRequire(import.meta.url);
let failed = false;

try {
  const result = await build({
    entryPoints: files.map((f) => `src/${f}.ts`),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outdir,
    metafile: true,
    logLevel: 'error',
  });
  for (const fn of functions) {
    const [file, exportName] = fn.handler.split('.');
    const mod = require(join(outdir, `${file}.js`));
    if (typeof mod[exportName] !== 'function') {
      console.error(`✖ ${fn.key}: ${fn.handler} is not an exported function`);
      failed = true;
    }
  }
  const sizes = Object.entries(result.metafile.outputs)
    .map(([path, o]) => `${path.split('/').pop()} ${(o.bytes / 1024).toFixed(0)} kB`)
    .join(', ');
  if (!failed) console.log(`✔ ${functions.length} handlers bundle and export correctly (${sizes})`);
} catch (err) {
  console.error('✖ Backend bundle failed:', err.message ?? err);
  failed = true;
} finally {
  rmSync(outdir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
