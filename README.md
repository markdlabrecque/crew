# Crew

A team of interactive Claude Code agents that message each other through a daemon. See [PLAN.md](PLAN.md).

## Install

```
bun run install-local
```

This builds Crew, then copies `crew`, `crew-daemon` and `crew-hook` into `~/.config/crew/bin`
(`$XDG_CONFIG_HOME/crew/bin`), replacing older copies. The daemon and the desktop app find them there, so the
desktop app's launcher entry needs no `CREW_*` variables. The first run also creates `~/.config/crew/daemon.env` from
[config/daemon.env.example](config/daemon.env.example). Edit it to set your own variables (such as `CREW_CLAUDE`);
later runs leave it alone. See [docs/app.md](docs/app.md) for how the lookup and `daemon.env` loading work.

## Hermes

Link the skill into Hermes, from this repo's main checkout:

```
ln -s "$PWD/skills/hermes/crew" ~/.hermes/skills/crew
```

In a new Hermes session, `hermes skills list` shows `crew`.

## The `.crew/` folder

A project keeps its team in `.crew/` at its root:

```
.crew/team.yaml
.crew/guidance/<seat>.md
```

`crew up` with no arguments finds `.crew/team.yaml` from the project folder or any subfolder, looking upward and
stopping at the folder that holds `.git`. A seat's `cwd` is optional and defaults to the project root (the parent of
`.crew/`); a relative `cwd` is resolved against the `.crew/` folder.

## Moving from Rigs

Crew was called Rigs, with the CLI `rig`. Do these steps in order on a machine that ran Rigs:

1. Stop the old daemon: `rig daemon stop`.
2. End the old seats with `HC_SESSION=rigs hc server stop`. This keeps their Claude sessions, so they can resume.
3. Pull, then `bun run build`.
4. Replace the `~/bin` links `rig`, `rig-hook` and `rigs-daemon` with `crew`, `crew-hook` and `crew-daemon`.
5. Rename any exported `RIGS_*` variables to `CREW_*` (for example `RIGS_CLAUDE` becomes `CREW_CLAUDE`).
6. Relink the Hermes skill to `skills/hermes/crew` (see Hermes above), and remove the old `~/.hermes/skills/rigs` link.
7. Run `crew daemon start`. It moves `~/.local/state/rigs` to `~/.local/state/crew`.
8. Run `crew up` (in the project folder) or `crew up <spec>` for each team. It resumes the team's seats with their old Claude sessions.
9. If you use the desktop app, rebuild it (see [docs/app.md](docs/app.md)).

Renaming the GitHub repository and the checkout folder is done by hand.
