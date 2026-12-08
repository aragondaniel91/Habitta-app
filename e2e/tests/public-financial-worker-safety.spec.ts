import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const specUrl = new URL('./financial-worker-api.spec.ts', import.meta.url);
const configUrl = new URL('../playwright.config.ts', import.meta.url);
const launcherUrl = new URL('../scripts/start-local-worker.mjs', import.meta.url);
const workflowUrl = new URL('../../.github/workflows/financial-e2e.yml', import.meta.url);
const workspaceUrl = new URL('../../pnpm-workspace.yaml', import.meta.url);

test('mantiene el ciclo por Worker limitado a Supabase y Worker locales', async () => {
  const source = await readFile(specUrl, 'utf8');

  expect(source).toContain("['127.0.0.1', 'localhost']");
  expect(source).toContain("target.port !== '54321'");
  expect(source).toContain('Financial E2E requires a local Worker');
  expect(source).toContain('E2E_SUPABASE_ANON_KEY');
  expect(source).toContain('E2E_FIXTURE_PASSWORD');
});

test('arranca el Worker local solo cuando existen credenciales de Supabase', async () => {
  const source = await readFile(configUrl, 'utf8');

  expect(source).toContain('Boolean(process.env.E2E_SUPABASE_URL)');
  expect(source).toContain('Boolean(process.env.E2E_SUPABASE_ANON_KEY)');
  // The Worker is started by the launcher, with only the local test variables.
  expect(source).toContain("'node e2e/scripts/start-local-worker.mjs'");
  expect(source).toContain('`--var SUPABASE_URL:${process.env.E2E_SUPABASE_URL}`');
  expect(source).toContain('`--var SUPABASE_ANON_KEY:${process.env.E2E_SUPABASE_ANON_KEY}`');
  expect(source).toContain('`--var CORS_ALLOWED_ORIGINS:${localBaseUrl}`');
  expect(source).toContain('url: `${localWorkerUrl}/health`');
  expect(source).toContain("const localWorkerUrl = 'http://127.0.0.1:8787';");
  expect(source).not.toMatch(/wrangler (dev|deploy)(?! --dry-run)/);
});

test('el lanzador del Worker es local, con credenciales de prueba y sin reintentos', async () => {
  const launcher = await readFile(launcherUrl, 'utf8');

  // Local only: wrangler dev --local on 127.0.0.1:8787, no deployed environment selectable.
  expect(launcher).toContain(
    "['dev', '--config', configPath, '--local', '--ip', '127.0.0.1', '--port', '8787', ...args]",
  );
  expect(launcher).toContain('delete config.env;');
  expect(launcher).toContain("['deploy', '--dry-run', '--outdir', outDir]");
  expect(launcher.match(/'deploy'/g)).toHaveLength(1);
  expect(launcher).not.toMatch(/--env\b|--remote/);
  // Test credentials only: local Supabase, its anon key and the local web origin.
  expect(launcher).toContain(
    "new Set(['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'CORS_ALLOWED_ORIGINS'])",
  );
  expect(launcher).toContain('/^http:\\/\\/(127\\.0\\.0\\.1|localhost):54321\\/?$/');
  expect(launcher).toContain('/^(CLOUDFLARE_|CF_)|SERVICE_ROLE/');
  // No artificial retries: one wrangler process, and the launcher exits with it.
  expect(launcher.match(/\bspawn\(/g)).toHaveLength(1);
  expect(launcher.match(/\bspawnSync\(/g)).toHaveLength(1);
  expect(launcher).toContain('process.exit(code ?? 1);');
  expect(launcher).not.toMatch(/setTimeout|setInterval|while \(|for \(;;\)/);
});

test('ejecuta el E2E financiero de verdad y ante cambios en la API', async () => {
  const workflow = await readFile(workflowUrl, 'utf8');
  const workspace = await readFile(workspaceUrl, 'utf8');

  // Filtering on a package outside the pnpm workspace matched nothing and exited 0, so every
  // step passed without running. npm --prefix is the form playwright.yml already proves works.
  expect(workflow).not.toContain('run: pnpm --filter @habitta/e2e');
  expect(workspace).not.toMatch(/(^|\n)\s*-\s*e2e\s*($|\n)/);
  expect(workflow).toContain('npm ci --prefix e2e');
  expect(workflow).not.toContain('npm install --prefix e2e --no-package-lock');
  expect(workflow).toContain('npm --prefix e2e run test:financial');
  /*
   * The guarantee this pinned is that a change to the Worker or the shared packages cannot land
   * without the financial suite running. HAB-401 moved the path list out of the `paths:` trigger
   * and into the job, because a required check with a `paths:` trigger never reports on a change
   * that does not match it and blocks the merge forever. The guarantee is unchanged; only where it
   * is written moved, so assert it where it now lives.
   */
  expect(workflow).toContain('apps/api/');
  expect(workflow).toContain('packages/');
  expect(workflow).toContain('id: scope');
  // And the job must still run on every pull request, or it cannot report at all.
  expect(workflow).toMatch(/on:\s+pull_request:/);
  expect(workflow.slice(0, workflow.indexOf('jobs:'))).not.toContain('paths:');
});
