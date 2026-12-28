import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
await build({
  entryPoints: ['src/index.ts'], outfile: 'dist/index.js', format: 'esm', platform: 'neutral', target: 'es2022',
});
await build({
  entryPoints: ['src/client.tsx'], outfile: 'dist/client.js', bundle: true,
  format: 'cjs', platform: 'browser', target: 'es2022', minify: true,
  external: ['react', 'react/jsx-runtime'], legalComments: 'eof',
  define: { __PLUGIN_VERSION__: JSON.stringify(pkg.version) },
  banner: { js: `window.__ModuleLoader__.load({id:${JSON.stringify(pkg.name)},factory(require){const module={exports:{}};const exports=module.exports;` },
  footer: { js: 'return module.exports;}});' },
});
