const { execFileSync } = require('node:child_process');
const { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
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

function generateIcons(input, args = []) {
  execFileSync(process.execPath, [cli, 'icon', input, ...args], {
    cwd: app,
    stdio: 'inherit',
  });
}

const temporary = mkdtempSync(path.join(tmpdir(), 'authenticator-icons-'));
try {
  const nativeIcons = path.join(native, 'icons');
  generateIcons(source, ['--output', nativeIcons]);
  // Tauri targets the generated mobile projects only when --output is omitted.
  if (['android', 'apple'].some(platform => existsSync(path.join(native, 'gen', platform)))) {
    generateIcons(source);
  }

  // Inset the macOS Dock icon within a transparent canvas and preserve the original artwork.
  const macIcon = path.join(temporary, 'mac-icon.svg');
  const artwork = readFileSync(source, 'base64');
  writeFileSync(macIcon, `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
    width="1024" height="1024" viewBox="0 0 1024 1024">
    <defs><clipPath id="dock"><rect x="96" y="96" width="832" height="832" rx="184"/></clipPath></defs>
    <image width="1024" height="1024" clip-path="url(#dock)" xlink:href="data:image/png;base64,${artwork}"/>
  </svg>`);
  generateIcons(macIcon, ['--output', temporary]);
  copyFileSync(path.join(temporary, 'icon.icns'), path.join(nativeIcons, 'icon.icns'));

  generateIcons(source, ['--output', temporary, ...webIcons.flatMap(([size]) => ['--png', String(size)])]);
  for (const [size, name] of webIcons) {
    copyFileSync(path.join(temporary, `${size}x${size}.png`), path.join(app, 'public', name));
  }
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
