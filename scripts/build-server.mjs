// Bundles the server (TypeScript) into a single JavaScript file that Electron runs without Node installed.
import { build } from 'esbuild';

await build({
  entryPoints: ['server/index.ts'],
  outfile: 'build/server/server.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // native and dev-only packages stay out (the embedded terminal ships alongside, in node_modules)
  external: ['@lydell/node-pty', 'vite', 'electron'],
  // CommonJS dependencies (express) need require inside ESM
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
});
console.log('server bundled into build/server/server.mjs');
