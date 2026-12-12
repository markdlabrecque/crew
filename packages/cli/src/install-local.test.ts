import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from '@effect/vitest';
import { install } from '../../../scripts/install-local.ts';

describe('install-local install', () => {
  let root = '';
  let repoRoot = '';
  let configDir = '';
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'crew-install-'));
    repoRoot = join(root, 'repo');
    configDir = join(root, 'xdg', 'crew');
    for (const [pkg, name] of [
      ['cli', 'crew'],
      ['daemon', 'crew-daemon'],
      ['hooks', 'crew-hook'],
    ]) {
      mkdirSync(join(repoRoot, 'packages', pkg!, 'dist'), { recursive: true });
      writeFileSync(join(repoRoot, 'packages', pkg!, 'dist', name!), `binary ${name}`);
    }
    mkdirSync(join(repoRoot, 'config'));
    writeFileSync(join(repoRoot, 'config', 'daemon.env.example'), '# template\n');
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('copies executable binaries, replacing older ones, and creates daemon.env', () => {
    mkdirSync(join(configDir, 'bin'), { recursive: true });
    writeFileSync(join(configDir, 'bin', 'crew'), 'old');
    const result = install({ repoRoot, configDir });
    expect(result.envCreated).toBe(true);
    for (const name of ['crew', 'crew-daemon', 'crew-hook']) {
      const file = join(configDir, 'bin', name);
      expect(readFileSync(file, 'utf8')).toBe(`binary ${name}`);
      expect(statSync(file).mode & 0o777).toBe(0o755);
    }
    expect(existsSync(join(configDir, 'bin', 'crew.new'))).toBe(false);
    expect(readFileSync(join(configDir, 'daemon.env'), 'utf8')).toBe('# template\n');
  });

  it('leaves an existing daemon.env untouched', () => {
    mkdirSync(configDir, { recursive: true });
    writeFileSync(join(configDir, 'daemon.env'), 'CREW_CLAUDE=mine\n');
    const result = install({ repoRoot, configDir });
    expect(result.envCreated).toBe(false);
    expect(readFileSync(join(configDir, 'daemon.env'), 'utf8')).toBe('CREW_CLAUDE=mine\n');
  });
});
