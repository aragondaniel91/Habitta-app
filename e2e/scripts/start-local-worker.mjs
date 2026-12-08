// Starts the local Worker for the financial E2E suite from a bundle built once.
//
// Root cause of the intermittent "connect ECONNREFUSED 127.0.0.1:8787" (PR #645 runs 46737471776
// and 46782578580, PR #651 run 47982177002): `wrangler dev` keeps an esbuild watcher on the
// Worker sources, and in CI the process exited (empty error, no reload line) while that watcher
// was rebuilding, about a minute into the suite. Every later call to the Worker was then refused.
// Serving a pre-built bundle with `no_bundle` leaves nothing for esbuild to rebuild, so the Worker
// under test is exactly the code that was built at the start and cannot restart mid-run.
//
// Guarantees, pinned by tests/public-financial-worker-safety.spec.ts:
//   - local only: `wrangler dev --local` on 127.0.0.1 port 8787, top-level (local) configuration,
//     every `env` section removed, so no deployed environment can be selected;
//   - test credentials only: the only accepted variables are the local Supabase URL (port 54321),
//     its anon key and the local web origin; deployment tokens and the service role key are
//     removed from the child environment;
//   - no artificial retries: wrangler is started once, and if it exits the launcher exits with it.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const refuse = (message) => {
  console.error(`[e2e-worker] refused: ${message}`);
  process.exit(2);
};

const ALLOWED_VARS = new Set(['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'CORS_ALLOWED_ORIGINS']);
const LOCAL_SUPABASE = /^http:\/\/(127\.0\.0\.1|localhost):54321\/?$/;
const LOCAL_WEB_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost):4173$/;

const args = process.argv.slice(2);
const vars = new Map();
for (let index = 0; index < args.length; index += 2) {
  if (args[index] !== '--var' || !args[index + 1]) refuse(`unexpected argument ${args[index]}`);
  const separator = args[index + 1].indexOf(':');
  const name = args[index + 1].slice(0, separator);
  if (separator < 1 || !ALLOWED_VARS.has(name)) refuse(`variable not allowed: ${name || '(none)'}`);
  vars.set(name, args[index + 1].slice(separator + 1));
}
if (!LOCAL_SUPABASE.test(vars.get('SUPABASE_URL') ?? ''))
  refuse('SUPABASE_URL must be the local Supabase');
if (!vars.get('SUPABASE_ANON_KEY')) refuse('SUPABASE_ANON_KEY is required');
if (!LOCAL_WEB_ORIGIN.test(vars.get('CORS_ALLOWED_ORIGINS') ?? ''))
  refuse('CORS_ALLOWED_ORIGINS must be the local web');

// Nothing that could reach a deployed environment is handed to wrangler.
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
for (const name of Object.keys(env)) {
  if (/^(CLOUDFLARE_|CF_)|SERVICE_ROLE/.test(name)) delete env[name];
}

const apiDir = resolve('apps/api');
const wrangler = join(apiDir, 'node_modules', '.bin', 'wrangler');
const outDir = mkdtempSync(join(tmpdir(), 'habitta-e2e-worker-'));

const build = spawnSync(wrangler, ['deploy', '--dry-run', '--outdir', outDir], {
  cwd: apiDir,
  stdio: 'inherit',
  env,
});
if (build.status !== 0) {
  console.error('[e2e-worker] bundling the Worker failed');
  process.exit(build.status ?? 1);
}

// Same local configuration (compatibility date, bindings, vars), pointed at the bundle.
const { experimental_readRawConfig: readRawConfig } = createRequire(join(apiDir, 'package.json'))(
  'wrangler',
);
const { rawConfig } = readRawConfig({ config: join(apiDir, 'wrangler.jsonc') });
const config = { ...rawConfig, main: join(outDir, 'worker-entry.js'), no_bundle: true };
delete config.$schema;
delete config.env;
const configPath = join(outDir, 'wrangler.json');
writeFileSync(configPath, JSON.stringify(config, null, 2));

const child = spawn(
  wrangler,
  ['dev', '--config', configPath, '--local', '--ip', '127.0.0.1', '--port', '8787', ...args],
  { cwd: apiDir, stdio: 'inherit', env },
);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => {
  // Make an unexpected exit visible in the job log instead of a silent ECONNREFUSED later.
  console.error(
    `[e2e-worker] wrangler dev exited (code ${code ?? 'null'}, signal ${signal ?? 'none'})`,
  );
  process.exit(code ?? 1);
});
