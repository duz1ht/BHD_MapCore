import { build } from 'esbuild';
import { readFile, mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, 'resources/BHD/vendor');
const three = JSON.parse(await readFile(path.join(root, 'node_modules/three/package.json'), 'utf8'));
if (three.version !== '0.187.0') throw new Error('Expected Three.js r187');
await mkdir(out, { recursive: true });
await build({
  stdin: {
    contents: `export const loadCore = () => Promise.all([import('three'), import('three/addons/loaders/GLTFLoader.js')]);
export const loadGPU = () => Promise.all([import('three/webgpu'), import('three/tsl')]);`,
    resolveDir: root,
    sourcefile: 'three-vendor.js'
  },
  bundle: true,
  format: 'iife',
  globalName: 'BHDThreeVendor',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
  outfile: path.join(out, 'three-r187.js')
});
await copyFile(path.join(root, 'node_modules/three/LICENSE'), path.join(out, 'THREE-LICENSE.txt'));
