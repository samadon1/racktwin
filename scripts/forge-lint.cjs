// Runs Atlassian's own lint rules (the client-side half of `forge lint`) without a Forge login.
// It catches manifest rules the JSON schema does not express, such as function keys over 23
// characters, and it checks that each Jira and Confluence call in the code has its scope in the
// manifest (remove `write:jira-work` and it names the calls that need it). It does not flag a
// missing `storage:app`. The server-side half of `forge lint` still needs `forge login`.
const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const { lint, parseSourceFile, problemCount } = require('@forge/lint');

const root = path.resolve(__dirname, '..');
process.chdir(root);
const manifest = YAML.parse(fs.readFileSync('manifest.yml', 'utf8'));
const files = fs
  .readdirSync('src')
  .filter((f) => f.endsWith('.ts'))
  // Relative on purpose: the linter resolves each path against the working directory and
  // silently drops anything it cannot match to tsconfig, which an absolute path never does.
  .map((f) => path.join('src', f));

// Count the files the linter actually parsed, so "nothing was checked" can never read as a pass.
let parsed = 0;
const parseFunction = async (...args) => {
  const result = await parseSourceFile(...args);
  if (result && result.ast) parsed += 1;
  return result;
};

// The linter only needs somewhere to log and a feature-flag source. Flags default to off; the
// deprecated runtime list is the one value it reads as data.
const notes = [];
const logger = new Proxy({}, { get: (_, level) => (...args) => {
  if (level === 'info' || level === 'warn' || level === 'error') notes.push(args.join(' ').trim());
} });
const flags = new Proxy({}, {
  get: (_, name) => async () => (name === 'getDeprecatedRuntimes' ? ['nodejs18.x', 'nodejs20.x'] : false),
});

lint(files, manifest, 'development', logger, flags, {
  linter: { mode: 'client-side' },
  parseFunction,
})
  .then((results) => {
    for (const r of results) {
      for (const kind of ['errors', 'warnings']) {
        for (const p of r[kind] ?? []) {
          const where = `${path.relative(root, path.resolve(r.file ?? 'manifest.yml'))}:${p.line ?? 0}`;
          console.log(`${kind === 'errors' ? '✖' : '⚠'} ${where} ${p.message} (${p.reference ?? p.rule ?? 'forge-lint'})`);
        }
      }
    }
    // A linter that could not run is a failure, not a pass.
    const skipped = notes.filter((n) => /could not perform/i.test(n));
    for (const n of skipped) console.log(`✖ ${n}`);
    const count = problemCount(results);
    if (parsed < files.length) {
      console.log(`✖ Forge lint parsed only ${parsed} of ${files.length} source files`);
      process.exit(1);
    }
    if (count.errors > 0 || skipped.length > 0) process.exit(1);
    console.log(`✔ Forge lint (client-side rules): 0 errors, ${count.warnings} warnings, ${parsed} source files parsed`);
  })
  .catch((err) => {
    console.error('✖ Forge lint could not run:', err?.message ?? err);
    process.exit(1);
  });
