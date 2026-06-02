import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  outDir: 'dist',
  target: 'node20',
  sourcemap: true,
  minify: false,
  splitting: false,
  bundle: true,
});
