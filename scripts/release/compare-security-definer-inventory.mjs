import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Release A #569: compares two outputs of scripts/release/security-definer-inventory.sql, the
// candidate catalog and the production inventory, signature by signature (overloads included).
//
//   node scripts/release/compare-security-definer-inventory.mjs candidate.json production.json \
//     [--expected name1,name2,...]
//
// A difference is "expected" when it concerns a function name the pending migrations are known to
// change (pass them with --expected). Any other difference -- a signature only on one side, or a
// change of SECURITY DEFINER, owner, search_path, row_security, or EXECUTE for PUBLIC, anon,
// authenticated or service_role -- is unexpected and exits 1. Production values are never printed
// beyond the compared fields.

const COMPARED = [
  'security_definer',
  'owner',
  'search_path',
  'row_security',
  'public_execute',
  'anon_execute',
  'authenticated_execute',
  'service_role_execute',
];

const index = (inventory, label) => {
  if (inventory?.schema_version !== 1 || !Array.isArray(inventory.functions))
    throw new Error(`${label}: not a schema_version 1 inventory`);
  const map = new Map();
  for (const fn of inventory.functions) {
    if (typeof fn?.signature !== 'string') throw new Error(`${label}: function without signature`);
    if (map.has(fn.signature)) throw new Error(`${label}: duplicate signature ${fn.signature}`);
    map.set(fn.signature, fn);
  }
  return map;
};

export const compareInventories = (candidate, production, expectedNames = []) => {
  const expected = new Set(expectedNames);
  const left = index(candidate, 'candidate');
  const right = index(production, 'production');
  const differences = [];
  const add = (fn, kind, detail) =>
    differences.push({
      signature: fn.signature,
      name: fn.name,
      kind,
      detail,
      expected: expected.has(fn.name),
    });

  for (const [signature, fn] of left) {
    const other = right.get(signature);
    if (!other) {
      add(fn, 'only_in_candidate', null);
      continue;
    }
    for (const field of COMPARED)
      if (fn[field] !== other[field])
        add(fn, 'changed', { field, candidate: fn[field], production: other[field] });
  }
  for (const [signature, fn] of right)
    if (!left.has(signature)) add(fn, 'only_in_production', null);

  const privileged = (map) =>
    [...map.values()].filter((fn) => fn.security_definer && fn.schema === 'public').length;
  return {
    summary: {
      candidate_functions: left.size,
      production_functions: right.size,
      candidate_security_definer_public: privileged(left),
      production_security_definer_public: privileged(right),
      expected_differences: differences.filter((d) => d.expected).length,
      unexpected_differences: differences.filter((d) => !d.expected).length,
    },
    differences: differences.sort(
      (a, b) => a.signature.localeCompare(b.signature) || a.kind.localeCompare(b.kind),
    ),
  };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [candidatePath, productionPath, ...rest] = process.argv.slice(2);
  const flag = rest.indexOf('--expected');
  const expectedNames =
    flag >= 0
      ? (rest[flag + 1] ?? '')
          .split(',')
          .map((name) => name.trim())
          .filter(Boolean)
      : [];
  try {
    if (!candidatePath || !productionPath)
      throw new Error('usage: <candidate.json> <production.json>');
    const [candidate, production] = await Promise.all(
      [candidatePath, productionPath].map(async (path) => JSON.parse(await readFile(path, 'utf8'))),
    );
    const report = compareInventories(candidate, production, expectedNames);
    console.log(JSON.stringify(report, null, 2));
    if (report.summary.unexpected_differences > 0) process.exitCode = 1;
  } catch (error) {
    console.error(`inventory comparison failed: ${error.message}`);
    process.exitCode = 2;
  }
}
