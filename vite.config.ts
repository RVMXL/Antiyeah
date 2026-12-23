import { defineConfig } from 'vite';

// The site is served from a project page: https://rvmxl.github.io/Antiyeah/
export default defineConfig({
  base: '/Antiyeah/',
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
