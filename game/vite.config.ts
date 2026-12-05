import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { rmSync } from 'node:fs';
import { resolve, sep } from 'node:path';

// Relative base so the built files load from the app bundle (capacitor://, https://localhost).
export default defineConfig({
  base: './',
  plugins: [react(), {
    name: 'omit-world-testbed-from-release',
    apply: 'build',
    writeBundle(options) {
      if (!options.dir) return;
      const output = resolve(options.dir);
      const testbed = resolve(output, 'worlds', 'testbed');
      if (output === resolve('public') || !testbed.startsWith(output + sep)) throw new Error('Unsafe generated testbed path');
      rmSync(testbed, { recursive: true, force: true });
    },
  }],
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1200,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three[\\/]build[\\/]/ },
            { name: 'postprocessing', test: /node_modules[\\/](postprocessing|n8ao)[\\/]/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
