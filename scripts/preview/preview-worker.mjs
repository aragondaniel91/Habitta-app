// Vista previa: arranca el Worker del candidato en local, con el mismo patrón probado en CI
// (e2e/scripts/start-local-worker.mjs): bundle compilado una vez, configuración local sin secciones
// `env` (ningún entorno desplegado seleccionable) y sin tokens de Cloudflare en el entorno.
// Uso (desde la raíz de la copia): node preview-worker.mjs <archivo .dev.vars> <ip> <puerto>
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [varsFile, ip, port] = process.argv.slice(2);
const refuse = (m) => {
  console.error(`[preview-worker] rechazado: ${m}`);
  process.exit(2);
};
if (!varsFile || !ip || !port) refuse('uso: preview-worker.mjs <.dev.vars> <ip> <puerto>');

const vars = Object.fromEntries(
  readFileSync(varsFile, 'utf8')
    .split('\n')
    .filter((l) => l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
if (vars.STRIPE_CONNECT_SECRET_KEY && !/^(sk|rk)_test_/.test(vars.STRIPE_CONNECT_SECRET_KEY))
  refuse('solo se aceptan claves de Stripe en modo prueba');
if (vars.NOTIFICATIONS_EMAIL_MODE !== 'disabled')
  refuse('el correo saliente del Worker debe estar desactivado');
for (const k of ['ZEPTOMAIL_SEND_TOKEN', 'RESEND_API_KEY', 'STRIPE_SECRET_KEY'])
  if (vars[k]) refuse(`${k} no se admite en la vista previa`);

const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };
for (const name of Object.keys(env)) if (/^(CLOUDFLARE_|CF_)/.test(name)) delete env[name];

const apiDir = resolve('apps/api');
const wrangler = join(apiDir, 'node_modules', '.bin', 'wrangler');
const outDir = mkdtempSync(join(tmpdir(), 'habitta-preview-worker-'));
const build = spawnSync(wrangler, ['deploy', '--dry-run', '--outdir', outDir], {
  cwd: apiDir,
  stdio: 'inherit',
  env,
});
if (build.status !== 0) {
  console.error('[preview-worker] falló la compilación del Worker');
  process.exit(build.status ?? 1);
}

const { experimental_readRawConfig: readRawConfig } = createRequire(join(apiDir, 'package.json'))(
  'wrangler',
);
const { rawConfig } = readRawConfig({ config: join(apiDir, 'wrangler.jsonc') });
const config = { ...rawConfig, main: join(outDir, 'worker-entry.js'), no_bundle: true };
delete config.$schema;
delete config.env;
if (!/^http:\/\/(127\.0\.0\.1|localhost):54321\/?$/.test(config.vars?.SUPABASE_URL ?? ''))
  refuse('SUPABASE_URL debe ser el Supabase local');
const configPath = join(outDir, 'wrangler.json');
writeFileSync(configPath, JSON.stringify(config, null, 2));
copyFileSync(varsFile, join(outDir, '.dev.vars'));

const child = spawn(
  wrangler,
  ['dev', '--config', configPath, '--local', '--test-scheduled', '--ip', ip, '--port', port],
  { cwd: apiDir, stdio: 'inherit', env },
);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill(s));
child.on('exit', (code, signal) => {
  console.error(`[preview-worker] wrangler dev terminó (código ${code}, señal ${signal})`);
  process.exit(code ?? 1);
});
