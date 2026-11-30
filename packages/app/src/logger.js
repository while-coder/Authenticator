import { info, warn } from '@tauri-apps/plugin-log';

export function logNative(level, event) {
  if (!window.__TAURI_INTERNALS__) return;
  // Only call with fixed diagnostic messages. Vault data, tokens and raw errors stay out of the log.
  void (level === 'warn' ? warn(event) : info(event)).catch(() => {});
}
