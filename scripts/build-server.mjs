// Junta o servidor (TypeScript) num único arquivo JavaScript que o Electron roda sem precisar de Node instalado.
import { build } from 'esbuild';

await build({
  entryPoints: ['server/index.ts'],
  outfile: 'build/server/server.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // nativos e só de desenvolvimento ficam de fora (o terminal embutido vai ao lado, em node_modules)
  external: ['@lydell/node-pty', 'vite', 'electron'],
  // dependências CommonJS (express) precisam de require dentro do ESM
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
});
console.log('servidor empacotado em build/server/server.mjs');
