#!/usr/bin/env node
import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pack = process.argv.includes('--pack');

// Clean legacy dist/server (sandboxed v2 addons use declarative proxies in ge-addon.json with zero server JS).
fs.rmSync(path.join(ROOT, 'dist/server'), { recursive: true, force: true });
fs.mkdirSync(path.join(ROOT, 'dist/client'), { recursive: true });

await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/index.tsx')],
  outfile: path.join(ROOT, 'dist/client/index.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'automatic',
  minify: true,
  define: {
    'process.env.NODE_ENV': '"production"',
  },
});

console.log('✓ Built sandboxed v2 dist/client/index.js (zero server code)');

if (pack) {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'ge-addon.json'), 'utf8'));
  const outName = `ge-automotive-v${manifest.version}.tar.gz`;
  const outPath = path.join(ROOT, outName);
  execFileSync('tar', ['-czf', outPath, '-C', ROOT, 'ge-addon.json', 'dist', 'assets']);
  const sha = crypto.createHash('sha256').update(fs.readFileSync(outPath)).digest('hex');
  fs.writeFileSync(`${outPath}.sha256`, `${sha}  ${outName}\n`);
  console.log(`✓ Packaged ${outName}`);
  console.log(`  SHA-256: ${sha}`);
}
