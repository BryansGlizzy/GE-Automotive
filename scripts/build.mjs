#!/usr/bin/env node
import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pack = process.argv.includes('--pack');

// Plugin that maps `import React from 'react'` to GlassExpense's shared React runtime
// so prebuilt runtime addons never ship a duplicate React instance.
const geReactPlugin = {
  name: 'ge-shared-react',
  setup(build) {
    build.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'ge-react' }));
    build.onLoad({ filter: /.*/, namespace: 'ge-react' }, () => ({
      contents: `
        const R = globalThis.__GE_ADDON_RUNTIME__?.React;
        if (!R) throw new Error('GlassExpense React runtime not available');
        export default R;
        export const {
          useState, useEffect, useMemo, useCallback, useRef, useContext, createContext,
          Fragment, createElement, memo, forwardRef
        } = R;
      `,
      loader: 'js',
    }));
  },
};

fs.mkdirSync(path.join(ROOT, 'dist/client'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'dist/server'), { recursive: true });

await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/index.tsx')],
  outfile: path.join(ROOT, 'dist/client/index.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'transform',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
  minify: true,
  plugins: [geReactPlugin],
});

await esbuild.build({
  entryPoints: [path.join(ROOT, 'server/index.ts')],
  outfile: path.join(ROOT, 'dist/server/index.js'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: ['node20'],
  packages: 'external',
});

console.log('✓ Built dist/client/index.js and dist/server/index.js');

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
