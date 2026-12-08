// Starts the local Worker for the financial E2E suite from a bundle built once.
//
// Root cause of the intermittent "connect ECONNREFUSED 127.0.0.1:8787" (PR #645 runs 46737471776
// and 46782578580, PR #651 run 47982177002): `wrangler dev` keeps an esbuild watcher on the
// Worker sources, and in CI the process exited (empty error, no reload line) while that watcher
// was rebuilding, about a minute into the suite. Every later call to the Worker was then refused.
// Serving a pre-built bundle with `no_bundle` leaves nothing for esbuild to rebuild, so the Worker
// under test is exactly the code that was built at the start and cannot restart mid-run.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const apiDir = resolve('apps/api');
const wrangler = join(apiDir, 'node_modules', '.bin', 'wrangler');
const outDir = mkdtempSync(join(tmpdir(), 'habitta-e2e-worker-'));

const build = spawnSync(wrangler, ['deploy', '--dry-run', '--outdir', outDir], {
  cwd: apiDir,
  stdio: 'inherit',
  env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
});
if (build.status !== 0) {
  console.error('[e2e-worker] bundling the Worker failed');
  process.exit(build.status ?? 1);
}

// Same configuration (compatibility date, bindings, vars), pointed at the bundle.
const { experimental_readRawConfig: readRawConfig } = createRequire(join(apiDir, 'package.json'))(
  'wrangler',
);
const { rawConfig } = readRawConfig({ config: join(apiDir, 'wrangler.jsonc') });
const config = { ...rawConfig, main: join(outDir, 'worker-entry.js'), no_bundle: true };
delete config.$schema;
const configPath = join(outDir, 'wrangler.json');
writeFileSync(configPath, JSON.stringify(config, null, 2));

const child = spawn(
  wrangler,
  ['dev', '--config', configPath, '--local', '--port', '8787', ...process.argv.slice(2)],
  { cwd: apiDir, stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => {
  // Make an unexpected exit visible in the job log instead of a silent ECONNREFUSED later.
  console.error(
    `[e2e-worker] wrangler dev exited (code ${code ?? 'null'}, signal ${signal ?? 'none'})`,
  );
  process.exit(code ?? 1);
});
