import { existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
const target = resolve('public/docs');
mkdirSync(target, { recursive: true });
for (const [source, name] of [['../README.md', 'README.md'], ['../docs/BRAND.md', 'BRAND.md'], ['../docs/API_CONTRACT.md', 'API_CONTRACT.md']]) {
  if (existsSync(source)) copyFileSync(source, resolve(target, name));
}

// The map starts its worker from our own address, as the security policy demands.
mkdirSync(resolve('public/map'), { recursive: true });
copyFileSync('node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs', resolve('public/map/maplibre-gl-worker.mjs'));
