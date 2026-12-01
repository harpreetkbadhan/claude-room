import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const PATTERNS = ['*.js', '*.mjs', '*.cjs', '*.jsx', '*.ts', '*.tsx', '*.mts', '*.cts'];

export function trackedLintFiles(root = process.cwd()) {
  const output = execFileSync(
    'git',
    ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...PATTERNS],
    { encoding: 'utf8' },
  );
  return output.split('\0').filter(Boolean).sort();
}

function main() {
  const files = trackedLintFiles();
  if (!files.length) {
    process.stdout.write('No tracked files to lint.\n');
    return;
  }
  const eslint = 'node_modules/eslint/bin/eslint.js';
  if (!existsSync(eslint)) {
    process.stderr.write(`ESLint is not installed at ${eslint}. Run pnpm install first.\n`);
    process.exit(1);
  }
  const result = spawnSync(process.execPath, [eslint, ...files], { stdio: 'inherit' });
  process.exit(result.status ?? 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
