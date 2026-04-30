# OpenClaw Runtime Self-Heal

A small guardrail for OpenClaw installs where memory indexing breaks because the
generated plugin runtime dependency folder is missing packages that OpenClaw
expects at runtime.

This is meant as a temporary, shareable repair tool until the underlying
OpenClaw dependency-generation issue is fixed upstream.

## What It Fixes

Symptoms this tool is designed for:

- `openclaw memory index` fails with `Cannot find package 'chokidar'`.
- OpenClaw reports `memory-index` as a failing maintenance check.
- Vector memory is shown as degraded or unavailable.
- `sqlite-vec` is installed in OpenClaw's main package, but the generated
  `~/.openclaw/plugin-runtime-deps/openclaw-*/node_modules` folder does not
  contain the packages needed by the memory CLI.

The tool repairs that by:

- Finding the installed OpenClaw package.
- Linking missing runtime dependencies into every generated OpenClaw
  `plugin-runtime-deps` folder.
- Pinning the sqlite-vec extension path in `~/.openclaw/openclaw.json`.
- Optionally verifying `openclaw memory status --deep --json`.
- On macOS, installing a LaunchAgent that runs at login, every few minutes, and
  whenever `~/.openclaw/plugin-runtime-deps` changes.

It does not send network requests, read secrets, or change chat-channel
configuration.

## Quick Start

```bash
git clone https://github.com/YOUR-ORG/openclaw-runtime-self-heal.git
cd openclaw-runtime-self-heal
node install.mjs --verify
```

After installation, verify manually:

```bash
node ~/.openclaw/workspace/scripts/openclaw_runtime_self_heal.mjs --verify
openclaw memory index
openclaw memory status --deep --json
```

## One-Time Repair Without Installing

```bash
node bin/openclaw-runtime-self-heal.mjs --verify
```

Use `--dry-run` to see intended changes:

```bash
node bin/openclaw-runtime-self-heal.mjs --dry-run --json
```

## macOS Background Self-Heal

`node install.mjs` installs:

- Script:
  `~/.openclaw/workspace/scripts/openclaw_runtime_self_heal.mjs`
- LaunchAgent:
  `~/Library/LaunchAgents/ai.openclaw.runtime-self-heal.plist`
- Logs:
  `~/.openclaw/logs/runtime-self-heal.log`
  `~/.openclaw/logs/runtime-self-heal.err.log`
- State:
  `~/.openclaw/workspace/maintenance/runtime-self-heal.json`

Change the interval:

```bash
node install.mjs --interval 600 --verify
```

Install the script only, without a LaunchAgent:

```bash
node install.mjs --no-launch-agent
```

## Uninstall

```bash
node uninstall.mjs
```

Keep the installed script but remove the LaunchAgent:

```bash
node uninstall.mjs --keep-script
```

## Environment Variables

- `OPENCLAW_HOME`: defaults to `~/.openclaw`.
- `OPENCLAW_CONFIG_PATH`: defaults to `$OPENCLAW_HOME/openclaw.json`.
- `OPENCLAW_INSTALL_DIR`: optional path to the installed OpenClaw package root.

Most users should not need to set these.

## Safety Notes

This tool writes only inside the user's OpenClaw state/config area and, on
macOS, the user's LaunchAgents folder.

It may:

- Create symlinks inside `~/.openclaw/plugin-runtime-deps/*/node_modules`.
- Update `agents.defaults.memorySearch.store.vector` in OpenClaw config.
- Write a small JSON status file under OpenClaw maintenance state.
- Install or remove one user LaunchAgent.

It does not:

- Modify OpenClaw source code.
- Install npm packages.
- Send notifications.
- Read or write API keys.
- Use any team-specific paths or identities.

## Development

Run the local smoke test:

```bash
npm run check
```

The smoke test builds a fake OpenClaw install in a temporary directory and
checks that dependencies are linked and vector config is repaired.

## Recommended Upstream Fix

This project is a workaround. The durable upstream fix is for OpenClaw's runtime
dependency generation to include the packages required by the memory CLI, or for
the memory CLI to resolve those packages from the main OpenClaw installation
without needing repair-time symlinks.
