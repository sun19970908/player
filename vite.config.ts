// The SDK as a library: ES modules, one file per entry (the core, and the optional tracking / voice / body / png / vrm, and
// the advanced runtime),
// shared code in chunks. The runtime is the site's own (../src/runtime): one source, built here, never copied. three
// and three-vrm are the page's (optional peer dependencies), imported by vrm.js only.
// The optional import entry (import.js) is built by a second pass of its own, `vite build --mode import`, into the same
// dist/: built with the others, the code it shares with the core (the zip reader, the format) would leave index.js for
// chunks of its own and change the core entry. On its own it keeps a copy of that code, and the error class stays in the
// one errors chunk, so a LivLivError from either entry is the same class.
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => mode === 'import' ? {
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    minify: true,
    lib: { entry: { import: 'src/import.ts' }, formats: ['es'] },
    rollupOptions: {
      output: {
        chunkFileNames: 'chunks/[name]-[hash].js',
        minify: true,
        manualChunks: (id) => (id.endsWith('/src/errors.ts') ? 'errors' : undefined),
      },
    },
  },
} : {
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    minify: true,
    lib: {
      entry: { index: 'src/index.ts', tracking: 'src/tracking.ts', voice: 'src/voice.ts', body: 'src/body.ts', png: 'src/png.ts', vrm: 'src/vrm.ts',
        runtime: 'src/runtime.ts' },
      formats: ['es'],
    },
    rollupOptions: {
      external: ['@mediapipe/tasks-vision', 'three', /^three\//, '@pixiv/three-vrm'],
      // minify: true above leaves the whitespace of an ES library in place (and these comments with the file names): the
      // package's readers download dist as it is from a CDN, so this one takes it out too (pure annotations stay)
      output: { chunkFileNames: 'chunks/[name]-[hash].js', minify: true },
    },
  },
})
