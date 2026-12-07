import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareInventories } from './compare-security-definer-inventory.mjs';

const CLI = fileURLToPath(new URL('./compare-security-definer-inventory.mjs', import.meta.url));

const fn = (name, args, overrides = {}) => ({
  signature: `${name}(${args})`,
  schema: 'public',
  name,
  identity_arguments: args,
  owner: 'postgres',
  owner_bypasses_rls: true,
  security_definer: true,
  kind: 'f',
  returns_trigger: false,
  search_path: 'public',
  row_security: 'off',
  acl: '<acl>',
  public_execute: false,
  anon_execute: false,
  authenticated_execute: true,
  service_role_execute: true,
  ...overrides,
});
const inventory = (...functions) => ({ schema_version: 1, functions, default_privileges: [] });

test('identical inventories have no differences', () => {
  const a = inventory(fn('can_x', 'uuid'), fn('can_x', 'uuid, uuid'));
  const report = compareInventories(a, structuredClone(a));
  assert.equal(report.summary.unexpected_differences, 0);
  assert.deepEqual(report.differences, []);
});

test('each overload is compared on its own signature', () => {
  const candidate = inventory(fn('can_x', 'uuid'), fn('can_x', 'uuid, uuid'));
  const production = inventory(fn('can_x', 'uuid'));
  const report = compareInventories(candidate, production);
  assert.deepEqual(
    report.differences.map((d) => [d.signature, d.kind]),
    [['can_x(uuid, uuid)', 'only_in_candidate']],
  );
});

test('an anon grant present only in production is an unexpected difference', () => {
  const candidate = inventory(
    fn('capture_assembly_eligibility', 'uuid, uuid', { authenticated_execute: false }),
  );
  const production = inventory(
    fn('capture_assembly_eligibility', 'uuid, uuid', {
      anon_execute: true,
      authenticated_execute: true,
    }),
  );
  const unexpected = compareInventories(candidate, production);
  assert.equal(unexpected.summary.unexpected_differences, 2);
  assert.deepEqual(
    unexpected.differences.map((d) => d.detail.field),
    ['anon_execute', 'authenticated_execute'],
  );
  const expected = compareInventories(candidate, production, ['capture_assembly_eligibility']);
  assert.equal(expected.summary.unexpected_differences, 0);
  assert.equal(expected.summary.expected_differences, 2);
});

test('owner, search_path and SECURITY DEFINER drift are all reported', () => {
  const candidate = inventory(fn('f', 'uuid'));
  const production = inventory(
    fn('f', 'uuid', { owner: 'other', search_path: null, security_definer: false }),
  );
  const fields = compareInventories(candidate, production).differences.map((d) => d.detail.field);
  assert.deepEqual(fields.sort(), ['owner', 'search_path', 'security_definer']);
});

test('malformed or duplicated inventories are rejected', () => {
  assert.throws(() => compareInventories({}, inventory()), /schema_version 1/);
  assert.throws(
    () => compareInventories(inventory(fn('f', 'uuid'), fn('f', 'uuid')), inventory()),
    /duplicate signature/,
  );
});

test('the CLI exits 1 on unexpected differences and 0 when all are expected', () => {
  const dir = mkdtempSync(join(tmpdir(), 'habitta-inventory-'));
  const candidate = join(dir, 'candidate.json');
  const production = join(dir, 'production.json');
  writeFileSync(candidate, JSON.stringify(inventory(fn('g', 'uuid'))));
  writeFileSync(production, JSON.stringify(inventory(fn('g', 'uuid', { anon_execute: true }))));
  assert.equal(spawnSync(process.execPath, [CLI, candidate, production]).status, 1);
  assert.equal(
    spawnSync(process.execPath, [CLI, candidate, production, '--expected', 'g']).status,
    0,
  );
  assert.equal(spawnSync(process.execPath, [CLI, candidate]).status, 2);
});
