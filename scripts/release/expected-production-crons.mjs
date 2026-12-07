import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Prints the reviewed production cron schedules (env.prod.triggers.crons of apps/api/wrangler.jsonc)
// as a sorted JSON array, the exact shape the release compares the live schedules against.
// Same JSONC handling as scripts/cloudflare/validate-notifications-config.mjs: the file has no
// comments, only trailing commas.
const parseJsonc = (source) => JSON.parse(source.replace(/,\s*([}\]])/g, '$1'));

export const expectedProductionCrons = (wranglerSource) => {
  const crons = parseJsonc(wranglerSource)?.env?.prod?.triggers?.crons;
  if (!Array.isArray(crons) || crons.some((cron) => typeof cron !== 'string' || !cron.trim())) {
    throw new Error('env.prod.triggers.crons must be an array of cron expressions');
  }
  return [...crons].sort();
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const source = await readFile(new URL('../../apps/api/wrangler.jsonc', import.meta.url), 'utf8');
  console.log(JSON.stringify(expectedProductionCrons(source)));
}
