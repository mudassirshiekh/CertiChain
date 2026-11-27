import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  clean: true,
  splitting: false,
  sourcemap: true,
  // Workspace packages export raw TypeScript, so bundle them into the build
  noExternal: ['@certichain/shared'],
});
