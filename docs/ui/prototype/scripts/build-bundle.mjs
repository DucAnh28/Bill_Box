import * as esbuild from 'esbuild';

const result = await esbuild.build({
  entryPoints: ['src/main.tsx'],
  // A2UI 0.17 reads Zod 3 schema metadata for dynamic bindings. Keep explicit zod/v3 imports intact.
  alias: { 'zod/v3': 'zod/v3', zod: 'zod/v3' },
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022'],
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  metafile: true,
  outfile: 'dist/bundle.js',
});

const inputs = Object.entries(result.metafile.inputs)
  .map(([file, info]) => ({ file, bytes: info.bytes }))
  .sort((a, b) => b.bytes - a.bytes)
  .slice(0, 15);

console.log('Top 15 inputs by source bytes:');
for (const item of inputs) {
  console.log(`  ${(item.bytes / 1024).toFixed(1)} KB  ${item.file}`);
}
