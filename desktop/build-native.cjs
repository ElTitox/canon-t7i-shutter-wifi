const { spawnSync } = require('node:child_process');
const { homedir } = require('node:os');
const { join, resolve } = require('node:path');

// Rust panic messages and other compiler-generated strings can contain absolute
// source paths. Map local build directories to neutral names in release binaries.
const project = resolve(__dirname, '..');
const prefixes = [
  [homedir(), '/build-home'],
  [process.env.CARGO_HOME || join(homedir(), '.cargo'), '/cargo'],
  [process.env.RUSTUP_HOME || join(homedir(), '.rustup'), '/rustup'],
  [project, '/shutter-wifi'],
];
const inherited = process.env.CARGO_ENCODED_RUSTFLAGS
  ? process.env.CARGO_ENCODED_RUSTFLAGS.split('\x1f')
  : (process.env.RUSTFLAGS || '').trim().split(/\s+/).filter(Boolean);
const flags = [...inherited];
for (const [directory, replacement] of prefixes) {
  const absolute = resolve(directory);
  const spellings = new Set([absolute, absolute.replace(/\\/g, '/')]);
  for (const spelling of spellings) flags.push(`--remap-path-prefix=${spelling}=${replacement}`);
}

const result = spawnSync('cargo', ['build', '--release', '--features', 'tauri/custom-protocol', '--manifest-path', 'src-tauri/Cargo.toml'], {
  cwd: project,
  stdio: 'inherit',
  env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
