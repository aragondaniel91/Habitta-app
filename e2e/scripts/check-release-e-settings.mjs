#!/usr/bin/env node
/*
 * Release E — Configuración. A skipped test is not a passed test: this gate reads the Playwright
 * JSON report of the release-e-settings project and requires every named journey to have run and
 * passed. A renamed, removed or skipped journey fails the job instead of vanishing quietly.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { collectTests } from './check-release-a-coverage.mjs';

export const RELEASE_E_FILE = 'settings-release-e.spec.ts';

export const RELEASE_E_REQUIRED = [
  'escritorio: navegación agrupada, secciones y enlaces anteriores',
  'móvil: menú de secciones plegable y sin desplazamiento horizontal',
  'Mi cuenta: guarda solo los datos propios y confirma',
  'inglés: las secciones de administración se muestran completas en inglés',
  'Seguridad: cambio de contraseña con la sesión original y otra identidad en el navegador',
];

export function checkReleaseE(report) {
  const problems = [];
  const found = collectTests(report).filter(({ file }) => file === RELEASE_E_FILE);
  for (const title of RELEASE_E_REQUIRED) {
    const runs = found.filter((test) => test.title === title);
    if (!runs.length) {
      problems.push(`not run: ${title}`);
      continue;
    }
    for (const run of runs) {
      if (run.status === 'skipped' || run.last === 'skipped') problems.push(`skipped: ${title}`);
      else if (run.status !== 'expected' || run.last !== 'passed')
        problems.push(`did not pass (${run.status}/${run.last}): ${title}`);
    }
  }
  for (const test of found)
    if (!RELEASE_E_REQUIRED.includes(test.title)) problems.push(`not declared: ${test.title}`);
  return { problems, passed: found.filter((test) => test.last === 'passed').length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: check-release-e-settings.mjs <playwright-report.json>');
    process.exit(2);
  }
  const { problems, passed } = checkReleaseE(JSON.parse(readFileSync(file, 'utf8')));
  if (problems.length) {
    for (const problem of problems) console.error(`Release E: ${problem}`);
    process.exit(1);
  }
  console.log(`Release E — Configuración: ${passed}/${RELEASE_E_REQUIRED.length} aprobadas.`);
}
