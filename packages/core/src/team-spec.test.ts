import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { findTeamSpec, loadTeamSpec } from './team-spec.ts';

const setup = (yaml: string, guidance = true): string => {
  const dir = mkdtempSync(join(tmpdir(), 'team-spec-'));
  mkdirSync(join(dir, 'guidance'));
  if (guidance) {
    writeFileSync(join(dir, 'guidance', 'lead.md'), 'lead');
  }
  const file = join(dir, 'team.yaml');
  writeFileSync(file, yaml);
  return file;
};

const valid = `
team: demo
seats:
  - name: lead
    cwd: ./repo
    guidance: guidance/lead.md
  - name: dev
    cwd: /abs/repo
    guidance: guidance/lead.md
`;

const failure = (file: string) => Effect.runPromise(Effect.flip(loadTeamSpec(file)));

describe('loadTeamSpec', () => {
  it('decodes a valid spec and resolves relative paths', async () => {
    const file = setup(valid);
    const dir = file.slice(0, -'/team.yaml'.length);
    const spec = await Effect.runPromise(loadTeamSpec(file));
    expect(spec.team).toBe('demo');
    expect(spec.seats[0]?.cwd).toBe(join(dir, 'repo'));
    expect(spec.seats[0]?.guidance).toBe(join(dir, 'guidance', 'lead.md'));
    expect(spec.seats[1]?.cwd).toBe('/abs/repo');
  });

  it('rejects a seat without a name', async () => {
    const err = await failure(setup('team: t\nseats:\n  - cwd: .\n    guidance: guidance/lead.md\n'));
    expect(err._tag).toBe('TeamSpecError');
    expect(err.message).toContain('name');
  });

  it('rejects an account pin at team or seat level', async () => {
    const message = "account pins were removed; the account now follows the seat's folder";
    expect((await failure(setup(valid.replace('team: demo', 'team: demo\naccount: work')))).message).toBe(message);
    expect((await failure(setup(valid.replace('name: dev', 'name: dev\n    account: personal')))).message).toBe(
      message,
    );
  });

  it('rejects a missing guidance file', async () => {
    const err = await failure(setup(valid, false));
    expect(err.message).toContain('guidance file not found');
    expect(err.message).toContain('lead.md');
  });

  it('rejects names hc cannot take', async () => {
    for (const bad of ['de@mo', 'de.mo', 'Demo', '-demo']) {
      expect((await failure(setup(valid.replace('demo', bad)))).message).toContain('a-z 0-9');
    }
    expect((await failure(setup(valid.replace('name: dev', 'name: d.v')))).message).toContain('a-z 0-9');
  });

  it('rejects a seat address longer than 32 characters', async () => {
    const long = 'x'.repeat(30);
    const err = await failure(setup(valid.replace('name: dev', `name: ${long}`)));
    expect(err.message).toContain('longer than 32');
  });

  it('rejects duplicate seat names', async () => {
    expect((await failure(setup(valid.replace('name: dev', 'name: lead')))).message).toContain('unique');
  });

  it('--team replaces the spec team', async () => {
    const spec = await Effect.runPromise(loadTeamSpec(setup(valid), { team: 'foo' }));
    expect(spec.team).toBe('foo');
    expect(spec.seats).toHaveLength(2);
  });

  it('--cwd sets every seat cwd, absolute or relative to the current folder', async () => {
    const file = setup(valid);
    const abs = await Effect.runPromise(loadTeamSpec(file, { cwd: '/some/where' }));
    expect(abs.seats.map((seat) => seat.cwd)).toEqual(['/some/where', '/some/where']);
    const rel = await Effect.runPromise(loadTeamSpec(file, { cwd: 'sub/dir' }));
    expect(rel.seats.map((seat) => seat.cwd)).toEqual([join(process.cwd(), 'sub/dir'), join(process.cwd(), 'sub/dir')]);
  });

  it('applies both overrides together', async () => {
    const spec = await Effect.runPromise(loadTeamSpec(setup(valid), { cwd: '/w', team: 'foo' }));
    expect(spec.team).toBe('foo');
    expect(spec.seats.every((seat) => seat.cwd === '/w')).toBe(true);
  });

  it('rejects an invalid team override', async () => {
    const file = setup(valid);
    const bad = await Effect.runPromise(Effect.flip(loadTeamSpec(file, { team: 'Bad.Team' })));
    expect(bad.message).toContain('a-z 0-9');
    const long = await Effect.runPromise(Effect.flip(loadTeamSpec(file, { team: 'x'.repeat(30) })));
    expect(long.message).toContain('longer than 32');
  });

  it('reports YAML parse errors', async () => {
    const err = await failure(setup('team: [unclosed'));
    expect(err.message).toContain('invalid YAML');
  });
});

const tmp = () => mkdtempSync(join(tmpdir(), 'team-spec-'));

const crewSpec = (root: string, seats: string): string => {
  mkdirSync(join(root, '.crew', 'guidance'), { recursive: true });
  writeFileSync(join(root, '.crew', 'guidance', 'lead.md'), 'lead');
  const file = join(root, '.crew', 'team.yaml');
  writeFileSync(file, `team: t\nseats:\n${seats}`);
  return file;
};

describe('optional seat cwd', () => {
  it('defaults to the parent of a .crew folder', async () => {
    const root = tmp();
    const file = crewSpec(root, '  - name: lead\n    guidance: guidance/lead.md\n');
    const spec = await Effect.runPromise(loadTeamSpec(file));
    expect(spec.seats[0]?.cwd).toBe(root);
  });

  it('defaults to the spec folder outside .crew', async () => {
    const file = setup('team: t\nseats:\n  - name: lead\n    guidance: guidance/lead.md\n');
    const spec = await Effect.runPromise(loadTeamSpec(file));
    expect(spec.seats[0]?.cwd).toBe(dirname(file));
  });

  it('keeps a given relative cwd against the spec folder, and --cwd overrides', async () => {
    const root = tmp();
    const file = crewSpec(root, '  - name: lead\n    cwd: sub\n    guidance: guidance/lead.md\n');
    expect((await Effect.runPromise(loadTeamSpec(file))).seats[0]?.cwd).toBe(join(root, '.crew', 'sub'));
    expect((await Effect.runPromise(loadTeamSpec(file, { cwd: '/w' }))).seats[0]?.cwd).toBe('/w');
  });

  it("gives every seat of the repo's .crew/team.yaml the repo root", async () => {
    const repo = join(import.meta.dirname, '..', '..', '..');
    const spec = await Effect.runPromise(loadTeamSpec(join(repo, '.crew', 'team.yaml')));
    expect(spec.seats.length).toBeGreaterThan(0);
    expect(spec.seats.every((seat) => seat.cwd === repo)).toBe(true);
  });
});

const find = (start: string) => Effect.runPromise(Effect.result(findTeamSpec(start)));

describe('findTeamSpec', () => {
  const seats = '  - name: lead\n    guidance: guidance/lead.md\n';

  it('finds it in the current folder', async () => {
    const root = tmp();
    const file = crewSpec(root, seats);
    const result = await find(root);
    expect(result._tag === 'Success' && result.success).toBe(file);
  });

  it('finds it in a parent', async () => {
    const root = tmp();
    const file = crewSpec(root, seats);
    const sub = join(root, 'a', 'b');
    mkdirSync(sub, { recursive: true });
    const result = await find(sub);
    expect(result._tag === 'Success' && result.success).toBe(file);
  });

  it('stops at the git root', async () => {
    const root = tmp();
    crewSpec(root, seats);
    const repo = join(root, 'repo');
    mkdirSync(join(repo, 'sub'), { recursive: true });
    writeFileSync(join(repo, '.git'), 'gitdir: x');
    const result = await find(join(repo, 'sub'));
    expect(result._tag === 'Failure' && result.failure.message).toBe(
      `no .crew/team.yaml found from ${join(repo, 'sub')} up to ${repo}`,
    );
  });

  it('fails when none is found', async () => {
    const root = tmp();
    mkdirSync(join(root, '.git'));
    const result = await find(root);
    expect(result._tag).toBe('Failure');
  });
});
