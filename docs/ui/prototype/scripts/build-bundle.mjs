import * as esbuild from 'esbuild';

const result = await esbuild.build({
  entryPoints: ['src/main.tsx'],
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
