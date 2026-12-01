import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { trackedLintFiles } from '../scripts/lint-tracked.mjs';

describe('tracked lint files', () => {
  it('includes untracked files but excludes files hidden through .git/info/exclude', () => {
    const root = mkdtempSync(join(tmpdir(), 'claude-room-lint-'));
    execFileSync('git', ['init', '-q', root]);
    writeFileSync(join(root, 'tracked.ts'), 'export const ok = 1;\n');
    execFileSync('git', ['-C', root, 'add', 'tracked.ts']);
    writeFileSync(join(root, 'untracked.ts'), 'export const draft = 2;\n');
    writeFileSync(join(root, 'ignored.ts'), 'const broken = ;\n');
    writeFileSync(join(root, '.git', 'info', 'exclude'), 'ignored.ts\n');

    expect(trackedLintFiles(root)).toEqual(['tracked.ts', 'untracked.ts']);
  });

  it('includes tracked config and source files', () => {
    const files = trackedLintFiles(process.cwd());
    expect(files).toContain('eslint.config.js');
    expect(files).toContain('vite.config.ts');
    expect(files.some((file) => file.startsWith('src/') && file.endsWith('.ts'))).toBe(true);
    expect(files.some((file) => file.includes('node_modules'))).toBe(false);
  });
});
