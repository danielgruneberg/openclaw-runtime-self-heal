#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { homedir, platform } from "node:os";

const VERSION = "0.1.0";
const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const verify = args.has("--verify");
const runIndex = args.has("--index");
const jsonOutput = args.has("--json") || args.has("--verify");
const quiet = args.has("--quiet");
const force = args.has("--force");
const skipConfig = args.has("--no-config-repair");

if (args.has("--help") || args.has("-h")) {
  console.log(`OpenClaw runtime self-heal ${VERSION}

Repairs generated OpenClaw plugin runtime dependency folders when packages
required by memory indexing are missing.

Usage:
  node bin/openclaw-runtime-self-heal.mjs [options]

Options:
  --verify             Run openclaw memory status after repair.
  --index              Run openclaw memory index after repair.
  --dry-run            Report intended changes without writing.
  --force              Replace existing non-symlink dependency targets.
  --no-config-repair   Do not pin sqlite-vec extensionPath in openclaw.json.
  --json               Print JSON output.
  --quiet              Suppress human-readable output.
  --help               Show this help.

Environment:
  OPENCLAW_HOME        Defaults to ~/.openclaw.
  OPENCLAW_CONFIG_PATH Defaults to $OPENCLAW_HOME/openclaw.json.
  OPENCLAW_INSTALL_DIR Optional path to the installed OpenClaw package root.
`);
  process.exit(0);
}

const home = process.env.HOME || homedir();
const openclawHome = process.env.OPENCLAW_HOME || join(home, ".openclaw");
const configPath = process.env.OPENCLAW_CONFIG_PATH || join(openclawHome, "openclaw.json");
const runtimeDepsRoot = join(openclawHome, "plugin-runtime-deps");
const stateDir = join(openclawHome, "workspace", "maintenance");
const statePath = join(stateDir, "runtime-self-heal.json");

function commandPath() {
  return [
    join(home, ".npm-global", "bin"),
    join(home, ".local", "bin"),
    "/opt/homebrew/opt/node/bin",
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
    process.env.PATH || ""
  ].filter(Boolean).join(":");
}

function run(cmd, runArgs, options = {}) {
  return execFileSync(cmd, runArgs, {
    cwd: options.cwd || home,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: options.timeoutMs || 120000,
    env: {
      ...process.env,
      HOME: home,
      PATH: commandPath()
    }
  });
}

function readPackageName(root) {
  try {
    return JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name;
  } catch {
    return null;
  }
}

function findPackageRootFromPath(start) {
  let current = start;
  for (let i = 0; i < 8; i += 1) {
    if (readPackageName(current) === "openclaw") return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

function whichOpenClaw() {
  try {
    return run("sh", ["-lc", "command -v openclaw"]).trim();
  } catch {
    return null;
  }
}

function discoverOpenClawInstall() {
  const candidates = [
    process.env.OPENCLAW_INSTALL_DIR,
    join(home, ".npm-global", "lib", "node_modules", "openclaw"),
    "/opt/homebrew/lib/node_modules/openclaw",
    "/usr/local/lib/node_modules/openclaw"
  ].filter(Boolean);

  const openclawBin = whichOpenClaw();
  if (openclawBin) {
    try {
      const resolvedBin = realpathSync(openclawBin);
      candidates.unshift(findPackageRootFromPath(dirname(resolvedBin)));
    } catch {}
  }

  try {
    const npmRoot = run("npm", ["root", "-g"]).trim();
    if (npmRoot) candidates.push(join(npmRoot, "openclaw"));
  } catch {}

  for (const candidate of candidates.filter(Boolean)) {
    const root = resolve(candidate);
    if (readPackageName(root) === "openclaw" && existsSync(join(root, "node_modules"))) {
      return root;
    }
  }
  return null;
}

function listRuntimeRoots() {
  if (!existsSync(runtimeDepsRoot)) return [];
  return readdirSync(runtimeDepsRoot)
    .filter((name) => name.startsWith("openclaw-"))
    .map((name) => join(runtimeDepsRoot, name))
    .filter((root) => existsSync(join(root, "node_modules")));
}

function listRuntimeDependencies(openclawInstall) {
  const nodeModules = join(openclawInstall, "node_modules");
  if (!existsSync(nodeModules)) return ["chokidar", "sqlite-vec"];
  const sqliteVecNative = readdirSync(nodeModules).filter((name) => /^sqlite-vec-/.test(name));
  return [...new Set(["chokidar", "sqlite-vec", ...sqliteVecNative])];
}

function removePath(target) {
  if (dryRun) return;
  rmSync(target, { recursive: true, force: true });
}

function ensureRuntimeDependencyLinks(openclawInstall) {
  const actions = [];
  const dependencyNames = listRuntimeDependencies(openclawInstall);

  for (const root of listRuntimeRoots()) {
    const nodeModules = join(root, "node_modules");
    for (const name of dependencyNames) {
      const source = join(openclawInstall, "node_modules", name);
      const target = join(nodeModules, name);
      if (!existsSync(source)) {
        actions.push({ root, name, ok: false, action: "source-missing" });
        continue;
      }

      let action = "present";
      let shouldLink = true;
      try {
        const stat = lstatSync(target);
        if (stat.isSymbolicLink()) {
          if (existsSync(target)) shouldLink = false;
          else action = "replace-broken-symlink";
        } else if (existsSync(target) && !force) {
          shouldLink = false;
        } else if (existsSync(target) && force) {
          action = "replace-existing";
        }
      } catch {
        action = "linked";
      }

      if (shouldLink) {
        removePath(target);
        if (!dryRun) symlinkSync(source, target, "dir");
        if (action === "present") action = "linked";
      }
      actions.push({ root, name, ok: true, action });
    }
  }
  return actions;
}

function findVecExtension(openclawInstall) {
  const nodeModules = join(openclawInstall, "node_modules");
  if (!existsSync(nodeModules)) return null;
  const nativeDirs = readdirSync(nodeModules)
    .filter((name) => /^sqlite-vec-/.test(name))
    .map((name) => join(nodeModules, name));

  const suffixes = platform() === "win32" ? [".dll"] : platform() === "darwin" ? [".dylib"] : [".so"];
  for (const dir of nativeDirs) {
    const stack = [dir];
    while (stack.length) {
      const current = stack.pop();
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const path = join(current, entry.name);
        if (entry.isDirectory()) stack.push(path);
        if (entry.isFile() && basename(path).startsWith("vec0.") && suffixes.some((suffix) => path.endsWith(suffix))) {
          return path;
        }
      }
    }
  }
  return null;
}

function repairConfigVectorPath(openclawInstall) {
  if (skipConfig) return { skipped: true };
  const vecPath = findVecExtension(openclawInstall);
  if (!existsSync(configPath) || !vecPath) {
    return { ok: false, reason: "missing-config-or-sqlite-vec-extension" };
  }

  const config = JSON.parse(readFileSync(configPath, "utf8"));
  config.agents ??= {};
  config.agents.defaults ??= {};
  config.agents.defaults.memorySearch ??= {};
  config.agents.defaults.memorySearch.store ??= {};
  const current = config.agents.defaults.memorySearch.store.vector ?? {};
  const next = { ...current, enabled: true, extensionPath: vecPath };
  const changed =
    current.enabled !== next.enabled ||
    current.extensionPath !== next.extensionPath;
  config.agents.defaults.memorySearch.store.vector = next;

  if (changed && !dryRun) {
    writeFileSync(configPath, JSON.stringify({
      ...config,
      agents: config.agents
    }, null, 2) + "\n", { mode: 0o600 });
  }
  return { ok: true, changed, extensionPath: vecPath };
}

function openclawMemoryStatus() {
  return run("openclaw", ["memory", "status", "--deep", "--json"], {
    cwd: join(openclawHome, "workspace"),
    timeoutMs: 180000
  });
}

function verifyMemory(openclawInstall) {
  if (!verify && !runIndex) return { skipped: true };
  const attempts = [];
  for (let i = 0; i < 2; i += 1) {
    try {
      const stdout = verify ? openclawMemoryStatus() : "";
      if (runIndex) {
        run("openclaw", ["memory", "index"], {
          cwd: join(openclawHome, "workspace"),
          timeoutMs: 180000
        });
      }
      return { ok: true, attempts, stdout: stdout.trim().slice(-4000) };
    } catch (error) {
      const text = `${String(error.stderr || "")}\n${String(error.stdout || "")}`.trim();
      attempts.push(text.slice(-2000));
      if (!/Cannot find package|sqlite-vec|chokidar/i.test(text) || i === 1) {
        return { ok: false, attempts };
      }
      ensureRuntimeDependencyLinks(openclawInstall);
    }
  }
  return { ok: false, attempts };
}

function summarize(record) {
  const linked = record.actions.filter((action) => action.action !== "present").length;
  const failures = record.actions.filter((action) => !action.ok).length;
  const lines = [
    `OpenClaw runtime self-heal: ${record.ok ? "ok" : "failed"}`,
    `OpenClaw install: ${record.openclawInstall || "not found"}`,
    `Runtime roots: ${record.runtimeRoots}`,
    `Dependency actions: ${linked} changed, ${failures} failed`,
    `Vector config: ${record.vector.ok ? record.vector.extensionPath : record.vector.reason || "skipped"}`,
    `Verification: ${record.verify.skipped ? "skipped" : record.verify.ok ? "ok" : "failed"}`,
    `State: ${statePath}`
  ];
  return lines.join("\n");
}

const openclawInstall = discoverOpenClawInstall();
const record = {
  ok: false,
  version: VERSION,
  checkedAt: new Date().toISOString(),
  openclawHome,
  configPath,
  openclawInstall,
  runtimeRoots: listRuntimeRoots().length,
  dryRun,
  actions: [],
  vector: { skipped: true },
  verify: { skipped: true }
};

try {
  if (!openclawInstall) throw new Error("Could not find installed OpenClaw package root. Set OPENCLAW_INSTALL_DIR.");
  record.actions = ensureRuntimeDependencyLinks(openclawInstall);
  record.vector = repairConfigVectorPath(openclawInstall);
  record.verify = verifyMemory(openclawInstall);
  record.ok =
    record.actions.every((action) => action.ok) &&
    (record.vector.skipped || record.vector.ok) &&
    (record.verify.skipped || record.verify.ok);
} catch (error) {
  record.error = error instanceof Error ? error.message : String(error);
}

if (!dryRun) {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  writeFileSync(statePath, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
}

if (jsonOutput) console.log(JSON.stringify(record, null, 2));
else if (!quiet) console.log(summarize(record));

process.exit(record.ok ? 0 : 1);
