import { defineConfig } from 'vite';
export default defineConfig({ server: { port: 5130, strictPort: true, fs: { allow: ['..'] }, headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' } }, preview: { port: 5130, strictPort: true }, build: { target: 'esnext' } });
