import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Release A #571: binds the production artifacts built in the isolated build job (no credentials)
// to the commit they were built from, and lets the publishing job prove it publishes exactly them.
//
//   create  <dir> --commit <sha>             writes <dir>/manifest.json
//   verify  <dir> --commit <sha>             every file matches the manifest, none missing or extra
//   compare <dir> <prefix> <rebuiltDir>      a rebuild's executable code is byte-identical to
//                                            <prefix>/ in the manifest
//
// `compare` ignores the two outputs Wrangler makes non-deterministic by design and that never run:
// README.md (stamped with the build time) and *.map source maps (their sourceRoot is relative to
// the output directory). Every executable module must match byte for byte.
//
// Any mismatch exits non-zero with the offending paths; nothing is ever repaired.

export const MANIFEST = 'manifest.json';
const SHA = /^[0-9a-f]{40}$/;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export const hashTree = async (root) => {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = {};
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const absolute = join(entry.parentPath ?? entry.path, entry.name);
    const path = relative(root, absolute).split(sep).join('/');
    if (path === MANIFEST) continue;
    files[path] = sha256(await readFile(absolute));
  }
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
};

const treeDigest = (files) =>
  sha256(
    Object.entries(files)
      .map(([path, hash]) => `${hash}  ${path}\n`)
      .join(''),
  );

export const createManifest = async (root, commit) => {
  if (!SHA.test(commit ?? '')) throw new Error('commit must be a full 40-character SHA');
  const files = await hashTree(root);
  if (!Object.keys(files).some((path) => path.startsWith('web/')))
    throw new Error('artifact has no web/ files');
  if (!Object.keys(files).some((path) => path.startsWith('worker/')))
    throw new Error('artifact has no worker/ files');
  // actions/upload-artifact drops hidden files by default: fail here, in the build job, with the
  // reason, instead of as a "missing file" in the publishing job.
  const hidden = Object.keys(files).filter((path) =>
    path.split('/').some((s) => s.startsWith('.')),
  );
  if (hidden.length) throw new Error(`artifact contains hidden files: ${hidden.join(', ')}`);
  const manifest = { schema: 1, commit, tree: treeDigest(files), files };
  await writeFile(join(root, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
};

export const diffFiles = (expected, actual) => {
  const errors = [];
  for (const [path, hash] of Object.entries(expected)) {
    if (!(path in actual)) errors.push(`missing:${path}`);
    else if (actual[path] !== hash) errors.push(`modified:${path}`);
  }
  for (const path of Object.keys(actual))
    if (!(path in expected)) errors.push(`unexpected:${path}`);
  return errors;
};

const readManifest = async (root) => {
  const manifest = JSON.parse(await readFile(join(root, MANIFEST), 'utf8'));
  if (manifest?.schema !== 1 || typeof manifest.files !== 'object' || !manifest.files)
    throw new Error('unsupported manifest');
  return manifest;
};

export const verifyManifest = async (root, commit) => {
  const manifest = await readManifest(root);
  const errors = [];
  if (!SHA.test(commit ?? '')) errors.push('commit:invalid');
  else if (manifest.commit !== commit) errors.push(`commit:${manifest.commit}!=${commit}`);
  if (manifest.tree !== treeDigest(manifest.files)) errors.push('tree:manifest_inconsistent');
  errors.push(...diffFiles(manifest.files, await hashTree(root)));
  return errors;
};

export const isNonExecutableBuildMetadata = (path) => path === 'README.md' || path.endsWith('.map');

const executableOnly = (files) =>
  Object.fromEntries(Object.entries(files).filter(([path]) => !isNonExecutableBuildMetadata(path)));

export const compareRebuild = async (root, prefix, rebuiltRoot) => {
  const manifest = await readManifest(root);
  const head = `${prefix.replace(/\/+$/, '')}/`;
  const expected = Object.fromEntries(
    Object.entries(manifest.files)
      .filter(([path]) => path.startsWith(head))
      .map(([path, hash]) => [path.slice(head.length), hash]),
  );
  const code = executableOnly(expected);
  if (Object.keys(code).length === 0) return [`prefix:${head}:empty`];
  return diffFiles(code, executableOnly(await hashTree(rebuiltRoot)));
};

const option = (args, name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  try {
    let errors = [];
    if (command === 'create') {
      const manifest = await createManifest(args[0], option(args, '--commit'));
      console.log(
        `release artifact manifest: ${Object.keys(manifest.files).length} files, tree ${manifest.tree}, commit ${manifest.commit}`,
      );
    } else if (command === 'verify') {
      errors = await verifyManifest(args[0], option(args, '--commit'));
      if (!errors.length) console.log('release artifact verified against its manifest and commit');
    } else if (command === 'compare') {
      errors = await compareRebuild(args[0], args[1], args[2]);
      if (!errors.length)
        console.log(
          `rebuilt ${args[1]} executable code is byte-identical to the promoted artifact`,
        );
    } else {
      throw new Error('usage: create|verify|compare');
    }
    if (errors.length) {
      console.error(`release artifact check failed: ${errors.join(', ')}`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`release artifact check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
