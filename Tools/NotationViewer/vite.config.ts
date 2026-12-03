
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
    base: './',

    publicDir: 'public',

    build: {
        outDir: fileURLToPath(
            new URL(
                '../../Assets/StreamingAssets/notation-viewer/',
                import.meta.url
            )
        ),

        emptyOutDir: true,

        lib: {
            entry: fileURLToPath(
                new URL('./src/main.ts', import.meta.url)
            ),
            name: 'YargNotation',
            formats: ['iife'],
            fileName: () => 'notation.js'
        }
    }
});