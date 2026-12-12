import { rmSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { SqliteClient } from '@effect/sql-sqlite-bun';
import { BunHttpServer, BunRuntime } from '@effect/platform-bun';
import { HttpApiBuilder } from 'effect/http-api';
import { HttpRouter } from 'effect/http';
import { Effect, Layer } from 'effect';
import type { Duration } from 'effect';
import { CrewApi } from '@crew/api/http';
import { resolveHcSession, resolveSocketPath, resolveStateDir } from '@crew/api/schemas';
import { crewConfigDir, findCrewBinary, Inbox, InboxMigrations } from '@crew/core';

import { DEFAULT_REDELIVERY_TIMEOUT, DEFAULT_WAKING_TIMEOUT, SeatFollower } from './events.ts';
import { HandlersLive, restoreSeats } from './handlers.ts';
import { HcTerminalHost, hcSocketPath } from './host/index.ts';
import { LaunchConfig } from './runtime/claude-code.ts';
import { writeHookSettings } from './settings.ts';

const env = process.env;
const socket = resolveSocketPath(env);
const stateDir = resolveStateDir(env);
// Seats live in a Crew-owned hc session, never the person's default one.
const hcEnv = { ...env, HC_SESSION: resolveHcSession(env) };

const configDir = crewConfigDir(env);
const crewLookup = findCrewBinary('crew', { env, configDir });
const crewPath = crewLookup.path ?? '';
if (!isAbsolute(crewPath)) {
  process.stderr.write(
    `crew-daemon: cannot find the crew binary. Looked in: ${crewLookup.searched.join('; ')}. Set CREW_BIN to its absolute path.\n`,
  );
  process.exit(1);
}
const hookBinary = findCrewBinary('crew-hook', { env, configDir }).path ?? 'crew-hook';

const settingsFile = writeHookSettings(stateDir, { hookBinary, crewPath, socket });

// A socket file left by a crashed daemon would make the bind fail.
rmSync(socket, { force: true });

const Database = InboxMigrations.pipe(Layer.provideMerge(SqliteClient.layer({ filename: join(stateDir, 'crew.db') })));
const InboxLive = Inbox.layer.pipe(Layer.provideMerge(Database));
const HostLive = HcTerminalHost({ socketPath: hcSocketPath(hcEnv) });
/** A positive finite number of milliseconds from the environment, else the fallback. */
const durationFromEnv = (name: string, fallback: Duration.Input): Duration.Input => {
  const ms = Number(env[name]);
  return Number.isFinite(ms) && ms > 0 ? ms : fallback;
};
const FollowerLive = SeatFollower.layerWith({
  wakingTimeout: durationFromEnv('CREW_WAKING_TIMEOUT_MS', DEFAULT_WAKING_TIMEOUT),
  redeliveryTimeout: durationFromEnv('CREW_REDELIVERY_TIMEOUT_MS', DEFAULT_REDELIVERY_TIMEOUT),
}).pipe(
  Layer.provideMerge(
    Layer.mergeAll(InboxLive, HostLive, Layer.succeed(LaunchConfig, { settingsFile, socket, crewPath, env: hcEnv })),
  ),
);

// Seats are checked against the host before the server starts accepting requests.
const ReconcileLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const follower = yield* SeatFollower;
    yield* follower.reconcile;
    // Runs in the background so the socket opens at once and `crew daemon start`'s 10 s wait is met.
    yield* Effect.forkScoped(restoreSeats());
  }),
).pipe(Layer.provideMerge(FollowerLive));

const ApiLive = HttpApiBuilder.layer(CrewApi).pipe(Layer.provide(HandlersLive));

const ServerLive = HttpRouter.serve(ApiLive).pipe(
  Layer.provide(BunHttpServer.layer({ unix: socket })),
  // The handlers' services are resolved per request, so they are provided to the server.
  Layer.provide(ReconcileLive),
);

BunRuntime.runMain(Layer.launch(ServerLive));
