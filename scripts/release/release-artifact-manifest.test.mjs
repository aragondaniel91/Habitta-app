import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareRebuild, createManifest, verifyManifest } from './release-artifact-manifest.mjs';
import { expectedProductionCrons } from './expected-production-crons.mjs';

const COMMIT = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const CLI = fileURLToPath(new URL('./release-artifact-manifest.mjs', import.meta.url));

const artifact = () => {
  const root = mkdtempSync(join(tmpdir(), 'habitta-artifact-'));
  mkdirSync(join(root, 'web', 'assets'), { recursive: true });
  mkdirSync(join(root, 'worker'), { recursive: true });
  writeFileSync(join(root, 'web', 'index.html'), '<!doctype html>');
  writeFileSync(join(root, 'web', 'assets', 'app.js'), 'console.log(1)');
  writeFileSync(join(root, 'worker', 'worker-entry.js'), 'export default {}');
  return root;
};

test('a promoted artifact verifies against its own manifest and commit', async () => {
  const root = artifact();
  const manifest = await createManifest(root, COMMIT);
  assert.equal(Object.keys(manifest.files).length, 3);
  assert.deepEqual(await verifyManifest(root, COMMIT), []);
});

test('tampering, missing, extra files and a foreign commit are all rejected', async () => {
  const root = artifact();
  await createManifest(root, COMMIT);
  assert.deepEqual(await verifyManifest(root, OTHER), [`commit:${COMMIT}!=${OTHER}`]);

  writeFileSync(join(root, 'web', 'assets', 'app.js'), 'console.log(2)');
  assert.deepEqual(await verifyManifest(root, COMMIT), ['modified:web/assets/app.js']);

  rmSync(join(root, 'web', 'index.html'));
  writeFileSync(join(root, 'web', 'injected.js'), 'steal()');
  const errors = await verifyManifest(root, COMMIT);
  assert.ok(errors.includes('missing:web/index.html'));
  assert.ok(errors.includes('unexpected:web/injected.js'));
});

test('a manifest edited to match tampered files is caught by its tree digest', async () => {
  const root = artifact();
  await createManifest(root, COMMIT);
  const manifestPath = join(root, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.files['web/index.html'] = '0'.repeat(64);
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const errors = await verifyManifest(root, COMMIT);
  assert.ok(errors.includes('tree:manifest_inconsistent'));
});

test('creation refuses an abbreviated commit or an artifact without web and worker', async () => {
  await assert.rejects(createManifest(artifact(), 'abc123'), /40-character/);
  const empty = mkdtempSync(join(tmpdir(), 'habitta-artifact-'));
  mkdirSync(join(empty, 'web'));
  writeFileSync(join(empty, 'web', 'index.html'), 'x');
  await assert.rejects(createManifest(empty, COMMIT), /no worker/);
  const hidden = artifact();
  mkdirSync(join(hidden, 'web', '.well-known'));
  writeFileSync(join(hidden, 'web', '.well-known', 'x.txt'), 'x');
  await assert.rejects(createManifest(hidden, COMMIT), /hidden files: web\/\.well-known\/x\.txt/);
});

test('an identical Worker rebuild passes; a different one is reported per file', async () => {
  const root = artifact();
  await createManifest(root, COMMIT);
  const rebuild = mkdtempSync(join(tmpdir(), 'habitta-rebuild-'));
  cpSync(join(root, 'worker'), rebuild, { recursive: true });
  assert.deepEqual(await compareRebuild(root, 'worker', rebuild), []);
  writeFileSync(join(rebuild, 'worker-entry.js'), 'export default { changed: true }');
  writeFileSync(join(rebuild, 'extra.js'), '');
  assert.deepEqual(await compareRebuild(root, 'worker', rebuild), [
    'modified:worker-entry.js',
    'unexpected:extra.js',
  ]);
  assert.deepEqual(await compareRebuild(root, 'missing-prefix', rebuild), [
    'prefix:missing-prefix/:empty',
  ]);
});

test('build metadata (README timestamp, source maps) is ignored; executable code is not', async () => {
  const root = artifact();
  writeFileSync(join(root, 'worker', 'README.md'), 'generated at 10:00');
  writeFileSync(join(root, 'worker', 'worker-entry.js.map'), '{"sourceRoot":"a"}');
  await createManifest(root, COMMIT);
  const rebuild = mkdtempSync(join(tmpdir(), 'habitta-rebuild-'));
  cpSync(join(root, 'worker'), rebuild, { recursive: true });
  writeFileSync(join(rebuild, 'README.md'), 'generated at 10:01');
  writeFileSync(join(rebuild, 'worker-entry.js.map'), '{"sourceRoot":"b"}');
  assert.deepEqual(await compareRebuild(root, 'worker', rebuild), []);
  writeFileSync(join(rebuild, 'chunk.js'), 'injected()');
  assert.deepEqual(await compareRebuild(root, 'worker', rebuild), ['unexpected:chunk.js']);
  // verify (unlike compare) still covers every promoted file, metadata included.
  writeFileSync(join(root, 'worker', 'README.md'), 'edited');
  assert.deepEqual(await verifyManifest(root, COMMIT), ['modified:worker/README.md']);
});

test('the CLI fails closed with a non-zero exit code', () => {
  const root = artifact();
  const create = spawnSync(process.execPath, [CLI, 'create', root, '--commit', COMMIT]);
  assert.equal(create.status, 0);
  assert.equal(spawnSync(process.execPath, [CLI, 'verify', root, '--commit', COMMIT]).status, 0);
  const foreign = spawnSync(process.execPath, [CLI, 'verify', root, '--commit', OTHER], {
    encoding: 'utf8',
  });
  assert.equal(foreign.status, 1);
  assert.match(foreign.stderr, /release artifact check failed: commit:/);
  assert.equal(spawnSync(process.execPath, [CLI, 'unknown']).status, 1);
});

test('expected production crons come from env.prod.triggers.crons, sorted', () => {
  const source = '{"env":{"prod":{"triggers":{"crons":["0 3 * * *","*/5 * * * *",],},},},}';
  assert.deepEqual(expectedProductionCrons(source), ['*/5 * * * *', '0 3 * * *']);
  assert.throws(() => expectedProductionCrons('{"env":{"prod":{}}}'), /crons/);
  const repository = readFileSync(
    fileURLToPath(new URL('../../apps/api/wrangler.jsonc', import.meta.url)),
    'utf8',
  );
  assert.deepEqual(expectedProductionCrons(repository), ['*/5 * * * *']);
});
