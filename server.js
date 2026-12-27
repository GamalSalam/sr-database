import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const PUBLIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8', noStore: true }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8', noStore: true }],
  ['/viewer.css', { file: 'viewer.css', type: 'text/css; charset=utf-8', noStore: true }],
  ['/viewer.js', { file: 'viewer.js', type: 'application/javascript; charset=utf-8', noStore: true }],
  ['/manifest.webmanifest', { file: 'manifest.webmanifest', type: 'application/manifest+json; charset=utf-8' }],
  ['/sw.js', { file: 'sw.js', type: 'application/javascript; charset=utf-8', noStore: true, swScope: true }],
  ['/meta.json', { file: 'meta.json', type: 'application/json; charset=utf-8', noStore: true }],
  ['/snapshot.enc', { file: 'snapshot.enc', type: 'application/json; charset=utf-8', noStore: true }],
  ['/kpc_logo.png', { file: 'kpc_logo.png', type: 'image/png' }],
  ['/robots.txt', { file: 'robots.txt', type: 'text/plain; charset=utf-8' }],
  ['/icons/pwa-192x192.png', { file: 'icons/pwa-192x192.png', type: 'image/png' }],
  ['/icons/pwa-512x512.png', { file: 'icons/pwa-512x512.png', type: 'image/png' }],
  ['/icons/pwa-maskable-512x512.png', { file: 'icons/pwa-maskable-512x512.png', type: 'image/png' }],
  ['/icons/apple-touch-icon.png', { file: 'icons/apple-touch-icon.png', type: 'image/png' }],
  ['/icons/favicon-64x64.png', { file: 'icons/favicon-64x64.png', type: 'image/png' }],
  ['/icons/favicon-32x32.png', { file: 'icons/favicon-32x32.png', type: 'image/png' }],
  ['/icons/favicon-16x16.png', { file: 'icons/favicon-16x16.png', type: 'image/png' }],
]);

app.disable('x-powered-by');

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return next();
  }
  const entry = PUBLIC_FILES.get(req.path);
  if (!entry) {
    return next();
  }
  res.setHeader('Content-Type', entry.type);
  if (entry.noStore) {
    res.setHeader('Cache-Control', 'no-store');
  }
  if (entry.swScope) {
    res.setHeader('Service-Worker-Allowed', '/');
  }
  return res.sendFile(path.join(__dirname, entry.file));
});

app.use((req, res) => {
  if (req.method === 'GET' || req.method === 'HEAD') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(404).sendFile(path.join(__dirname, 'index.html'));
  }
  return res.status(404).json({ error: 'Not found' });
});

app.listen(PORT, HOST, () => {
  console.log(`SR Database viewer listening on http://${HOST}:${PORT}`);
});
