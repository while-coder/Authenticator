import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { platform } from 'node:os';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const output = fileURLToPath(new URL('../store/generated/', import.meta.url));
const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
const zip = join(output, 'authenticator-edge-' + manifest.version + '.zip');
mkdirSync(output, { recursive: true });
rmSync(zip, { force: true });

const entries = readdirSync(dist);
const command = platform() === 'win32'
  ? ['tar.exe', '-a', '-cf', zip]
  : ['zip', '-q', '-r', zip];
execFileSync(command[0], [...command.slice(1), ...entries], { cwd: dist, stdio: 'inherit' });
console.log(zip);
