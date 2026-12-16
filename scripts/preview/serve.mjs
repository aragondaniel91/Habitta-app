// Vista previa: sirve las tres plataformas. Uso: node serve.mjs <raíz>:<puerto>:<site|spa|static> ...
// Añade a cada página una franja visible que la identifica como vista previa con datos sintéticos.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.woff2': 'font/woff2',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
};
const banner =
  '<div style="position:fixed;bottom:0;left:0;right:0;z-index:2147483647;background:#7c2d12;color:#fff;' +
  'font:600 12px/1.6 system-ui,sans-serif;text-align:center;padding:2px 8px;pointer-events:none">' +
  'VISTA PREVIA AISLADA · datos sintéticos · no es producción</div>';

const isFile = async (p) => {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
};

for (const spec of process.argv.slice(2)) {
  const [rootArg, portArg, mode] = spec.split(':');
  const root = resolve(rootArg);
  createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
      let file = normalize(join(root, pathname === '/' ? 'index.html' : pathname));
      if (!file.startsWith(root)) return res.writeHead(403).end();
      if (!(await isFile(file))) {
        if (mode === 'site' && (await isFile(`${file}.html`))) file = `${file}.html`;
        else if (mode === 'spa' && !extname(pathname)) file = join(root, 'index.html');
        else if (await isFile(join(file, 'index.html'))) file = join(file, 'index.html');
        else return res.writeHead(404, { 'content-type': 'text/plain' }).end('No encontrado');
      }
      const type = types[extname(file)] ?? 'application/octet-stream';
      let body = await readFile(file);
      if (type.startsWith('text/html'))
        body = Buffer.from(body.toString('utf8').replace(/<\/body>/i, `${banner}</body>`));
      res.writeHead(200, {
        'content-type': type,
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex',
      });
      res.end(body);
    } catch (error) {
      res.writeHead(500).end(String(error));
    }
  }).listen(Number(portArg), '0.0.0.0', () => console.log(`${mode} ${root} -> :${portArg}`));
}
