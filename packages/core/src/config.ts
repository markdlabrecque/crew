import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

type Env = Readonly<Record<string, string | undefined>>;

/** Crew's config folder: `$XDG_CONFIG_HOME/crew`, else `~/.config/crew`. */
export const crewConfigDir = (env: Env, home: string = homedir()): string => {
  const xdg = env['XDG_CONFIG_HOME'];
  return join(xdg !== undefined && xdg !== '' ? xdg : join(home, '.config'), 'crew');
};

/** A `daemon.env` line that isn't KEY=VALUE, with its 1-based line number. */
export class DaemonEnvError extends Error {
  readonly line: number;
  constructor(line: number, text: string) {
    super(`line ${line}: expected KEY=VALUE, got "${text}"`);
    this.name = 'DaemonEnvError';
    this.line = line;
  }
}

const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Parses `daemon.env`: KEY=VALUE lines, blank lines and `#` comments ignored, a leading `~/` (or a bare `~`) in a
 * value expanded to `home`. Throws DaemonEnvError on a malformed line.
 */
export const parseDaemonEnv = (text: string, home: string) => {
  const result = new Map<string, string>();
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) {
      return;
    }
    const eq = line.indexOf('=');
    const key = eq < 0 ? '' : line.slice(0, eq).trim();
    if (!KEY.test(key)) {
      throw new DaemonEnvError(index + 1, raw);
    }
    const value = line.slice(eq + 1).trim();
    result.set(key, value === '~' ? home : value.startsWith('~/') ? join(home, value.slice(2)) : value);
  });
  return Object.fromEntries(result);
};

const overrideVariable = (name: string): string | undefined => {
  switch (name) {
    case 'crew':
      return 'CREW_BIN';
    case 'crew-daemon':
      return 'CREW_DAEMON';
    case 'crew-hook':
      return 'CREW_HOOK';
    default:
      return undefined;
  }
};

export interface BinaryLookup {
  /** The absolute path found, or undefined. */
  readonly path: string | undefined;
  /** Every place looked at, in order, for an error message. */
  readonly searched: ReadonlyArray<string>;
}

/**
 * Finds a Crew binary. Order: the override variable (CREW_BIN, CREW_DAEMON, CREW_HOOK) when set, beside the running
 * binary (`selfPath`, symlinks resolved), `<configDir>/bin`, then PATH.
 */
export const findCrewBinary = (
  name: string,
  options: { readonly env: Env; readonly selfPath?: string; readonly configDir: string },
): BinaryLookup => {
  const searched: Array<string> = [];
  const variable = overrideVariable(name);
  const override = variable === undefined ? undefined : options.env[variable];
  if (variable !== undefined && override !== undefined && override !== '') {
    return { path: override, searched: [`${variable}=${override}`] };
  }
  if (variable !== undefined) {
    searched.push(`${variable} (not set)`);
  }
  const selfPath = options.selfPath ?? process.execPath;
  let selfDir = dirname(selfPath);
  try {
    selfDir = dirname(realpathSync(selfPath));
  } catch {
    // keep the unresolved folder
  }
  const candidates = [join(selfDir, name), join(options.configDir, 'bin', name)];
  for (const candidate of candidates) {
    searched.push(candidate);
    if (existsSync(candidate)) {
      return { path: candidate, searched };
    }
  }
  const pathValue = options.env['PATH'] ?? '';
  searched.push(`PATH (${pathValue === '' ? 'empty' : pathValue.split(delimiter).join(delimiter)})`);
  const onPath = Bun.which(name, { PATH: pathValue });
  return { path: onPath ?? undefined, searched };
};
