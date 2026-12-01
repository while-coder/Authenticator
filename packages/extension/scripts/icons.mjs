import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../app/package.json', import.meta.url));
const cli = require.resolve('@tauri-apps/cli/tauri.js');
const source = fileURLToPath(new URL('../../icon/icon.png', import.meta.url));
const output = fileURLToPath(new URL('../public/icons/', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'authenticator-extension-icons-'));
const sizes = [16, 32, 48, 128, 300];

try {
  execFileSync(process.execPath, [cli, 'icon', source, '--output', scratch,
    ...sizes.flatMap(size => ['--png', String(size)])], {
    cwd: fileURLToPath(new URL('../../app/', import.meta.url)),
    stdio: 'inherit',
  });
  mkdirSync(output, { recursive: true });
  for (const size of sizes) {
    const destination = size === 300 ? '../store/generated/icon-300.png' : '../public/icons/' + size + '.png';
    const target = new URL(destination, import.meta.url);
    mkdirSync(new URL('.', target), { recursive: true });
    copyFileSync(join(scratch, size + 'x' + size + '.png'), target);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
