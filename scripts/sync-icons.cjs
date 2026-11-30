const { execFileSync } = require('node:child_process');
const { copyFileSync, existsSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const app = path.resolve(__dirname, '../packages/app');
const native = path.join(app, 'src-tauri');
const source = path.resolve(__dirname, '../packages/icon/icon.png');
const cli = require.resolve('@tauri-apps/cli/tauri.js', { paths: [app] });
const webIcons = [
  [192, 'icon-192.png'],
  [512, 'icon-512.png'],
  [180, 'apple-touch-icon.png'],
];

function generateIcons(args = []) {
  execFileSync(process.execPath, [cli, 'icon', source, ...args], {
    cwd: app,
    stdio: 'inherit',
  });
}

const temporary = mkdtempSync(path.join(tmpdir(), 'authenticator-icons-'));
try {
  generateIcons(['--output', path.join(native, 'icons')]);
  // Tauri targets the generated mobile projects only when --output is omitted.
  if (['android', 'apple'].some(platform => existsSync(path.join(native, 'gen', platform)))) {
    generateIcons();
  }
  generateIcons(['--output', temporary, ...webIcons.flatMap(([size]) => ['--png', String(size)])]);
  for (const [size, name] of webIcons) {
    copyFileSync(path.join(temporary, `${size}x${size}.png`), path.join(app, 'public', name));
  }
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
