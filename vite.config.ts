import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { defineConfig } from 'vite';

const require = createRequire(import.meta.url);

export default defineConfig(() => {
  const rootDir = import.meta.dirname;
  const shimPath = path.resolve(rootDir, 'src/shims/nodeShims.ts');
  const processBrowserPath = require.resolve('process/browser');
  const resolvedApiId =
    process.env.VITE_TELEGRAM_API_ID || process.env.TELEGRAM_API_ID || '';
  const resolvedApiHash =
    process.env.VITE_TELEGRAM_API_HASH || process.env.TELEGRAM_API_HASH || '';

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    define: {
      global: 'globalThis',
      __TELEGRAM_API_ID__: JSON.stringify(resolvedApiId),
      __TELEGRAM_API_HASH__: JSON.stringify(resolvedApiHash),
    },
    resolve: {
      alias: {
        '@': rootDir,
        buffer: 'buffer',
        events: 'events',
        process: processBrowserPath,
        stream: 'stream-browserify',
        crypto: 'crypto-browserify',
        path: 'path-browserify',
        fs: shimPath,
        net: shimPath,
        tls: shimPath,
        os: shimPath,
        util: shimPath,
        zlib: shimPath,
        assert: shimPath,
        constants: shimPath,
        vm: shimPath,
        'node-localstorage': shimPath,
      },
    },
    optimizeDeps: {
      include: ['buffer', 'events', 'process', 'big-integer', 'telegram'],
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
