// Validates manifest.yml against the official Forge manifest schema (from @forge/manifest)
// and checks the cross-references Forge resolves at deploy time. Runs offline, no login needed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import YAML from 'yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schema = JSON.parse(
  fs.readFileSync(
    path.join(root, 'node_modules/@forge/manifest/out/schema/manifest-schema.json'),
    'utf8'
  )
);
const manifest = YAML.parse(fs.readFileSync(path.join(root, 'manifest.yml'), 'utf8'));

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);
const problems = [];

if (!validate(manifest)) {
  for (const e of validate.errors ?? []) {
    problems.push(`schema: ${e.instancePath || '/'} ${e.message} ${JSON.stringify(e.params)}`);
  }
}

const mods = manifest.modules ?? {};
const functionKeys = new Set((mods.function ?? []).map((f) => f.key));
const actionKeys = new Set((mods.action ?? []).map((a) => a.key));
const resourceKeys = new Set((manifest.resources ?? []).map((r) => r.key));

const needFn = (where, key) => {
  if (!functionKeys.has(key)) problems.push(`${where}: unknown function "${key}"`);
};
for (const a of mods.action ?? []) needFn(`action ${a.key}`, a.function);
for (const m of [...(mods['jira:projectPage'] ?? []), ...(mods.macro ?? [])]) {
  if (m.resolver?.function) needFn(`module ${m.key}`, m.resolver.function);
  if (m.resource && !resourceKeys.has(m.resource)) {
    problems.push(`module ${m.key}: unknown resource "${m.resource}"`);
  }
}
for (const g of mods['graph:connector'] ?? []) {
  needFn(`connector ${g.key}`, g.datasource?.onConnectionChange?.function);
}
for (const [kind, list] of [
  ['rovo:agent', (mods['rovo:agent'] ?? []).map((a) => [a.key, a.actions ?? []])],
  ['rovo:mcp', (mods['rovo:mcp'] ?? []).map((m) => [m.key, m.tools ?? []])],
]) {
  for (const [key, refs] of list) {
    for (const ref of refs) {
      if (!actionKeys.has(ref)) problems.push(`${kind} ${key}: unknown action "${ref}"`);
    }
  }
}

// Every handler "file.export" must exist in src/.
for (const f of mods.function ?? []) {
  const [file, exp] = f.handler.split('.');
  const src = path.join(root, 'src', `${file}.ts`);
  if (!fs.existsSync(src)) {
    problems.push(`function ${f.key}: missing src/${file}.ts`);
  } else if (!new RegExp(`export\\s+(async\\s+)?(function|const)\\s+${exp}\\b`).test(fs.readFileSync(src, 'utf8'))) {
    problems.push(`function ${f.key}: src/${file}.ts does not export "${exp}"`);
  }
}

if (problems.length > 0) {
  console.error(`manifest.yml has ${problems.length} problem(s):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(
  `manifest.yml is valid: ${Object.keys(mods).length} module types, ${functionKeys.size} functions, ${actionKeys.size} actions.`
);
