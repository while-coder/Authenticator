import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

// The debug-only public key keeps the VS Code launch URL stable across workspaces.
const debugPublicKey = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwmt1YmfGYVjkLWAkqqH89pQK4PQ2UMsaavcFiWiUQ12P1+Kb09SW1mFzS244DdjozPgRHBBqcB06xS95pRV4xZmvE0N//3TxZHzGI4tG7+RRBhNlGaTsSmT08QEj2mUcNiN75LbYpHyAfsHm/k0OhGglhPNWQ9ya5jAYaB7a5T0BE/wvqZyOTnENRFQgZxRL+76mo7DyeP9ZsYiW1NvaNejubZCkzi2dq5Tf69npGAGkBFFMq8gCGFECgV1kFrjRboW/sDt/xBKm8CPu0UvDMBIM4u7cfNvkf9C9P9YZBinLbvEfnW9lSzLRkSouSvHIgXNrC192+zd0eIKpkGKhhwIDAQAB';

export default defineConfig(({ mode }) => {
  const debug = mode === 'extension-debug';
  return {
    base: './',
    build: {
      target: 'es2022',
      modulePreload: false,
      ...(debug ? { outDir: 'dist-debug', sourcemap: true, minify: false } : {}),
    },
    plugins: [
      vue(),
      {
        name: 'extension-html',
        transformIndexHtml(html) {
          return html.replace(/ crossorigin(?=[ >])/g, '');
        },
      },
      debug && {
        name: 'extension-debug-manifest',
        async writeBundle({ dir }) {
          const path = join(dir, 'manifest.json');
          const manifest = JSON.parse(await readFile(path, 'utf8'));
          manifest.key = debugPublicKey;
          await writeFile(path, JSON.stringify(manifest, null, 2) + '\n');
        },
      },
    ],
  };
});
