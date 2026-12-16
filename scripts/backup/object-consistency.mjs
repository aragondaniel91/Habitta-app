#!/usr/bin/env node
// Compares the files the database references with the objects actually stored (BDR).
//
//   node object-consistency.mjs <references.tsv> <inventory.tsv>
//
// references.tsv: <object_key>\t<sha256 or empty>   (one line per database reference)
// inventory.tsv:  <object_key>\t<sha256>\t<size>     (one line per stored object)
//
// Prints a JSON object of counts only (no keys, names or amounts), suitable as backup evidence.
// Exits 0 even when references are missing: the archive is still a valid copy of what exists, and
// the counts are what Super Admin alerts on. Exit 2 means the inputs themselves were unusable.
import { readFileSync } from 'node:fs';

// Prefixes written by Habitta that no table references on purpose: transient customer exports.
const TRANSIENT_PREFIXES = ['exports/'];

export function compare(referencesText, inventoryText) {
  const parse = (text, minimum) =>
    text
      .split('\n')
      .map((line) => line.replace(/\r$/, ''))
      .filter(Boolean)
      .map((line) => {
        const parts = line.split('\t');
        if (parts.length < minimum || !parts[0]) throw new Error('malformed line');
        return parts;
      });
  const references = parse(referencesText, 1);
  const inventory = new Map(
    parse(inventoryText, 3).map(([key, sha, size]) => [key, { sha, size: Number(size) }]),
  );
  const referenced = new Set();
  let missing = 0;
  let mismatched = 0;
  let verified = 0;
  let unverifiable = 0;
  for (const [key, sha = ''] of references) {
    referenced.add(key);
    const stored = inventory.get(key);
    if (!stored) missing += 1;
    else if (!sha) unverifiable += 1;
    else if (sha.toLowerCase() === stored.sha.toLowerCase()) verified += 1;
    else mismatched += 1;
  }
  let unreferenced = 0;
  let transient = 0;
  let bytes = 0;
  for (const [key, stored] of inventory) {
    bytes += stored.size;
    if (TRANSIENT_PREFIXES.some((prefix) => key.startsWith(prefix))) transient += 1;
    else if (!referenced.has(key)) unreferenced += 1;
  }
  return {
    objects: inventory.size,
    bytes,
    references: referenced.size,
    verified_checksums: verified,
    without_recorded_checksum: unverifiable,
    missing_objects: missing,
    checksum_mismatches: mismatched,
    unreferenced_objects: unreferenced,
    transient_objects: transient,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const [referencesPath, inventoryPath] = process.argv.slice(2);
    if (!referencesPath || !inventoryPath) throw new Error('usage');
    process.stdout.write(
      `${JSON.stringify(compare(readFileSync(referencesPath, 'utf8'), readFileSync(inventoryPath, 'utf8')))}\n`,
    );
  } catch (error) {
    process.stderr.write(
      `object-consistency: ${error instanceof Error ? error.message : 'failed'}\n`,
    );
    process.exit(2);
  }
}
