/**
 * `bun run install-local`: builds Crew and installs `crew`, `crew-daemon` and `crew-hook` into
 * `<config>/bin`, and creates `<config>/daemon.env` from `config/daemon.env.example` when it is missing.
 */
import { chmodSync, copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { crewConfigDir } from '../packages/core/src/config.ts';

const BINARIES: ReadonlyArray<readonly [string, string]> = [
  ['cli', 'crew'],
  ['daemon', 'crew-daemon'],
  ['hooks', 'crew-hook'],
];

export interface InstallResult {
  readonly binDir: string;
  readonly envFile: string;
  readonly envCreated: boolean;
}

/** Copies each package's built binary into `<configDir>/bin` and seeds `daemon.env` once. */
export const install = ({ repoRoot, configDir }: { repoRoot: string; configDir: string }): InstallResult => {
  const binDir = join(configDir, 'bin');
  mkdirSync(binDir, { recursive: true });
  for (const [pkg, name] of BINARIES) {
    const source = join(repoRoot, 'packages', pkg, 'dist', name);
    const target = join(binDir, name);
    // Copy beside the target, then rename: replacing a running binary in place fails with ETXTBSY.
    const staging = `${target}.new`;
    copyFileSync(source, staging);
    chmodSync(staging, 0o755);
    renameSync(staging, target);
  }
  const envFile = join(configDir, 'daemon.env');
  const envCreated = !existsSync(envFile);
  if (envCreated) {
    copyFileSync(join(repoRoot, 'config', 'daemon.env.example'), envFile);
  }
  return { binDir, envFile, envCreated };
};

const main = (): void => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const build = Bun.spawnSync(['bun', 'run', 'build'], { cwd: repoRoot, stdout: 'inherit', stderr: 'inherit' });
  if (build.exitCode !== 0) {
    process.exit(build.exitCode ?? 1);
  }
  const result = install({ repoRoot, configDir: crewConfigDir(process.env) });
  process.stdout.write(`Installed crew, crew-daemon and crew-hook into ${result.binDir}\n`);
  process.stdout.write(
    result.envCreated
      ? `Created ${result.envFile} from config/daemon.env.example\n`
      : `Kept existing ${result.envFile}\n`,
  );
};

if (import.meta.main) {
  main();
}
