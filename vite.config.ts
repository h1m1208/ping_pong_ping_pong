import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base keeps builds working seamlessly on GitHub Pages under any repo name.
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
  },
});
