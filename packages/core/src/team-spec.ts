import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

import { Data, Effect, Schema } from 'effect';

// hc's name characters without the dot, which stands in for the "@" of a seat address.
const Name = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9_-]*$/, {
    message: 'must use only a-z 0-9 - _, starting with a letter or digit',
  }),
);

export const SeatSpec = Schema.Struct({
  name: Name,
  cwd: Schema.String,
  /** Path to the seat's guidance file. */
  guidance: Schema.String,
});
export type SeatSpec = typeof SeatSpec.Type;

/** A seat as written in a spec file: `cwd` may be left out. */
const SeatFile = Schema.Struct({
  name: Name,
  cwd: Schema.optionalKey(Schema.String),
  guidance: Schema.String,
});

const uniqueSeatNames = Schema.makeFilter<ReadonlyArray<{ readonly name: string }>>((seats) => {
  const seen = new Set<string>();
  for (const seat of seats) {
    if (seen.has(seat.name)) {
      return `seat names must be unique, found "${seat.name}" twice`;
    }
    seen.add(seat.name);
  }
  return undefined;
});

const MAX_ADDRESS = 32;

export const TeamSpec = Schema.Struct({
  team: Name,
  seats: Schema.Array(SeatSpec).check(Schema.isNonEmpty(), uniqueSeatNames),
}).check(
  Schema.makeFilter<{ readonly team: string; readonly seats: ReadonlyArray<SeatSpec> }>((spec) => {
    for (const seat of spec.seats) {
      if (seat.name.length + 1 + spec.team.length > MAX_ADDRESS) {
        return `seat "${seat.name}@${spec.team}" is longer than ${MAX_ADDRESS} characters: shorten the seat or team name`;
      }
    }
    return undefined;
  }),
);
export type TeamSpec = typeof TeamSpec.Type;

const TeamFile = Schema.Struct({
  team: Name,
  seats: Schema.Array(SeatFile).check(Schema.isNonEmpty(), uniqueSeatNames),
});

export class TeamSpecError extends Data.TaggedError('TeamSpecError')<{ readonly message: string }> {}

const ACCOUNT_REMOVED = "account pins were removed; the account now follows the seat's folder";

const AccountPin = Schema.Struct({ account: Schema.Unknown });
const WithAccountPins = Schema.Struct({
  seats: Schema.optionalKey(Schema.Array(Schema.Unknown)),
});

/** Whether the raw spec sets `account` at team level or on any seat. */
const hasAccount = (raw: unknown): boolean => {
  if (Schema.is(AccountPin)(raw)) {
    return true;
  }
  if (!Schema.is(WithAccountPins)(raw) || raw.seats === undefined) {
    return false;
  }
  return raw.seats.some((seat) => Schema.is(AccountPin)(seat));
};

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Command-line overrides for a team spec's team and every seat's cwd. */
export interface TeamSpecOverrides {
  readonly cwd?: string | undefined;
  readonly team?: string | undefined;
}

/**
 * Reads a team spec file. Relative `cwd` and `guidance` paths are resolved against the spec's folder, and every
 * guidance file must exist. A seat without `cwd` gets the project root: the parent of the spec's folder when that
 * folder is named `.crew`, otherwise the spec's folder. `overrides.cwd` replaces every seat's cwd and is resolved against the current folder,
 * not the spec's folder; `overrides.team` replaces the team; the result is validated like the file.
 */
export const loadTeamSpec = (path: string, overrides: TeamSpecOverrides = {}): Effect.Effect<TeamSpec, TeamSpecError> =>
  Effect.gen(function* () {
    const specPath = resolve(path);
    const text = yield* Effect.try({
      try: () => readFileSync(specPath, 'utf8'),
      catch: (e) => new TeamSpecError({ message: `cannot read team spec ${specPath}: ${errorMessage(e)}` }),
    });
    const raw = yield* Effect.try({
      try: () => Bun.YAML.parse(text),
      catch: (e) => new TeamSpecError({ message: `invalid YAML in ${specPath}: ${errorMessage(e)}` }),
    });
    if (hasAccount(raw)) {
      return yield* new TeamSpecError({ message: ACCOUNT_REMOVED });
    }
    const decoded = yield* Schema.decodeUnknownEffect(TeamFile)(raw).pipe(
      Effect.mapError((e) => new TeamSpecError({ message: errorMessage(e) })),
    );
    const base = dirname(specPath);
    const projectRoot = basename(base) === '.crew' ? dirname(base) : base;
    const seats = decoded.seats.map((seat) => ({
      ...seat,
      cwd:
        overrides.cwd !== undefined
          ? resolve(overrides.cwd)
          : seat.cwd === undefined
            ? projectRoot
            : resolve(base, seat.cwd),
      guidance: resolve(base, seat.guidance),
    }));
    for (const seat of seats) {
      if (!existsSync(seat.guidance)) {
        return yield* new TeamSpecError({ message: `guidance file not found: ${seat.guidance}` });
      }
    }
    const spec = yield* Schema.decodeUnknownEffect(TeamSpec)({
      ...decoded,
      team: overrides.team ?? decoded.team,
      seats,
    }).pipe(Effect.mapError((e) => new TeamSpecError({ message: errorMessage(e) })));
    return spec;
  });

/**
 * Finds the team spec for a folder: the nearest `.crew/team.yaml` in it or a parent, stopping at the first folder
 * holding `.git` (a folder or a file) or at the filesystem root.
 */
export const findTeamSpec = (start: string): Effect.Effect<string, TeamSpecError> =>
  Effect.suspend(() => {
    let dir = resolve(start);
    for (;;) {
      const candidate = resolve(dir, '.crew', 'team.yaml');
      if (existsSync(candidate)) {
        return Effect.succeed(candidate);
      }
      if (existsSync(resolve(dir, '.git')) || dirname(dir) === dir) {
        return Effect.fail(
          new TeamSpecError({ message: `no .crew/team.yaml found from ${resolve(start)} up to ${dir}` }),
        );
      }
      dir = dirname(dir);
    }
  });
