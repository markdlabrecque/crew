import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { crewConfigDir, DaemonEnvError, findCrewBinary, parseDaemonEnv } from './config.ts';

describe('crewConfigDir', () => {
  it('uses XDG_CONFIG_HOME, else ~/.config', () => {
    expect(crewConfigDir({ XDG_CONFIG_HOME: '/x' }, '/home/u')).toBe('/x/crew');
    expect(crewConfigDir({}, '/home/u')).toBe('/home/u/.config/crew');
    expect(crewConfigDir({ XDG_CONFIG_HOME: '' }, '/home/u')).toBe('/home/u/.config/crew');
  });
});

describe('parseDaemonEnv', () => {
  it('reads KEY=VALUE, skips comments and blanks, expands ~/', () => {
    const parsed = parseDaemonEnv('# c\n\nA=1\n  B = two words \nC=~/x/y\nD=~\nE=a=b\r\n', '/home/u');
    expect(parsed).toEqual({ A: '1', B: 'two words', C: '/home/u/x/y', D: '/home/u', E: 'a=b' });
  });
  it('reports the line of a malformed entry', () => {
    expect(() => parseDaemonEnv('A=1\n\nnonsense\n', '/h')).toThrow(DaemonEnvError);
    expect(() => parseDaemonEnv('A=1\n\nnonsense\n', '/h')).toThrow(/line 3/);
    expect(() => parseDaemonEnv('=x', '/h')).toThrow(/line 1/);
    expect(() => parseDaemonEnv('1A=x', '/h')).toThrow(/line 1/);
  });
});

const touch = (folder: string, name: string) => {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, name);
  writeFileSync(file, '#!/bin/sh\n');
  chmodSync(file, 0o755);
  return file;
};
describe('findCrewBinary', () => {
  let dir = '';
  let selfDir = '';
  let configDir = '';
  let pathDir = '';
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crew-config-'));
    selfDir = join(dir, 'self');
    configDir = join(dir, 'config');
    pathDir = join(dir, 'path');
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('prefers the override variable, then beside self, then config bin, then PATH', () => {
    const self = touch(selfDir, 'crew-self');
    const beside = touch(selfDir, 'crew-daemon');
    const inConfig = touch(join(configDir, 'bin'), 'crew-daemon');
    const onPath = touch(pathDir, 'crew-daemon');
    const env = { PATH: pathDir };
    const options = { env, selfPath: self, configDir };
    expect(findCrewBinary('crew-daemon', { ...options, env: { ...env, CREW_DAEMON: '/o/d' } }).path).toBe('/o/d');
    expect(findCrewBinary('crew-daemon', options).path).toBe(beside);
    rmSync(beside);
    expect(findCrewBinary('crew-daemon', options).path).toBe(inConfig);
    rmSync(inConfig);
    expect(findCrewBinary('crew-daemon', options).path).toBe(onPath);
    rmSync(onPath);
    const missing = findCrewBinary('crew-daemon', options);
    expect(missing.path).toBeUndefined();
    expect(missing.searched.join('\n')).toMatch(/CREW_DAEMON[\s\S]*self[\s\S]*config\/bin[\s\S]*PATH/);
  });

  it('resolves symlinks for the beside-self check', () => {
    const real = touch(join(dir, 'real'), 'crew');
    const sibling = touch(join(dir, 'real'), 'crew-hook');
    mkdirSync(selfDir);
    const link = join(selfDir, 'crew');
    symlinkSync(real, link);
    expect(findCrewBinary('crew-hook', { env: {}, selfPath: link, configDir }).path).toBe(sibling);
  });

  it('maps names to variables', () => {
    const base = { selfPath: join(selfDir, 'x'), configDir };
    expect(findCrewBinary('crew', { ...base, env: { CREW_BIN: '/a' } }).path).toBe('/a');
    expect(findCrewBinary('crew-hook', { ...base, env: { CREW_HOOK: '/b' } }).path).toBe('/b');
  });
});
