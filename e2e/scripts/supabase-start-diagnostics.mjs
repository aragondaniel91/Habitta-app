#!/usr/bin/env node
// Sanitized diagnostics for a failed `supabase start` (Release C3 CI, run 48199922390).
//
// The start step writes the CLI output to supabase-start.log, which HAB-528 keeps off workflow
// artifacts, so a failure used to leave only "Non-registry Supabase start failure" behind. This
// publishes the part that explains the failure as annotations, after removing anything that looks
// like a credential: tokens, keys, passwords, connection-string credentials and email addresses.
//
//   node supabase-start-diagnostics.mjs <supabase-start.log> [<containers.txt>]
//
// containers.txt is optional `docker ps -a` output plus the tail of each container that was not
// healthy; it is sanitized the same way. The script never fails the job on its own: the start step
// has already failed it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MAX_LINES = 40;
const MAX_CHARS = 3500;

const REDACTIONS = [
  // JSON Web Tokens (anon and service-role keys, session tokens).
  [/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, '[redacted-jwt]'],
  // Supabase API keys.
  [/\bsb_(?:secret|publishable)_[\w-]+/g, '[redacted-key]'],
  // Credentials inside a connection string: scheme://user:password@host.
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@]+@/gi, '$1[redacted]@'],
  // Authorization headers.
  [/(\b(?:Bearer|Basic)\s+)[\w.~+/=-]+/gi, '$1[redacted]'],
  // NAME=value or "name": "value" where the name says it is a secret.
  [
    /(\b[\w-]*(?:key|secret|token|password|passwd|pwd|jwt|credential)[\w-]*"?\s*[=:]\s*"?)[^\s",}]+/gi,
    '$1[redacted]',
  ],
  // Email addresses.
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[redacted-email]'],
  // Any remaining long opaque value: hex hashes and digests, base64 secrets. Underscored names such
  // as migration files are left readable.
  [/\b[0-9a-f]{32,}\b/gi, '[redacted]'],
  [/[A-Za-z0-9+/]{40,}={0,2}/g, '[redacted]'],
];

export const sanitize = (text) =>
  REDACTIONS.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    text,
  );

const RELEVANT =
  /error|fail|fatal|panic|unhealthy|not ready|timed? ?out|refused|denied|sqlstate|at statement|applying migration|seeding|exited|restarting/i;

// The lines that explain the failure: every relevant line, then the end of the log, in log order,
// without repeats and within the annotation budget.
export const excerpt = (text, maxLines = MAX_LINES) => {
  const lines = sanitize(text)
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '');
  const tailStart = Math.max(0, lines.length - 15);
  const chosen = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line, index }) => index >= tailStart || RELEVANT.test(line));
  const kept = chosen.slice(-maxLines);
  const out = [];
  let size = 0;
  for (let i = kept.length - 1; i >= 0; i -= 1) {
    const { line } = kept[i];
    const clipped = line.length > 400 ? `${line.slice(0, 400)}…` : line;
    if (size + clipped.length + 1 > MAX_CHARS) break;
    out.unshift(clipped);
    size += clipped.length + 1;
  }
  if (lines.length > out.length) out.unshift('…');
  return out;
};

// Workflow-command escaping for annotation data.
const escapeData = (value) =>
  value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

export const annotation = (title, lines) =>
  `::error title=${title.replace(/[,:]/g, ' ')}::${escapeData(lines.join('\n'))}`;

const readOptional = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

const main = ([logPath, containersPath]) => {
  const log = logPath ? readOptional(logPath) : null;
  if (log === null) {
    console.log(annotation('Supabase start', [`log not found: ${logPath ?? '(no path given)'}`]));
  } else {
    const lines = excerpt(log);
    console.log(`::group::Supabase start (sanitized, ${lines.length} lines)`);
    for (const line of lines) console.log(line);
    console.log('::endgroup::');
    console.log(annotation('Supabase start', lines.length ? lines : ['the log is empty']));
  }
  const containers = containersPath ? readOptional(containersPath) : null;
  if (containers !== null && containers.trim() !== '') {
    console.log(annotation('Supabase containers', excerpt(containers, 60)));
  }
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2));
}
