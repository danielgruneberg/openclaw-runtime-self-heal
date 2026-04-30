#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  writeFileSync
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir, platform } from "node:os";

const repoRoot = dirname(fileURLToPath(import.meta.url));
const sourceScript = join(repoRoot, "bin", "openclaw-runtime-self-heal.mjs");
const home = process.env.HOME || homedir();
const openclawHome = process.env.OPENCLAW_HOME || join(home, ".openclaw");
const installDir = join(openclawHome, "workspace", "scripts");
const installPath = join(installDir, "openclaw_runtime_self_heal.mjs");
const launchAgentsDir = join(home, "Library", "LaunchAgents");
const plistPath = join(launchAgentsDir, "ai.openclaw.runtime-self-heal.plist");
const logDir = join(openclawHome, "logs");

const argv = process.argv.slice(2);
const noLaunchAgent = argv.includes("--no-launch-agent");
const verify = argv.includes("--verify");
const dryRun = argv.includes("--dry-run");
const intervalIndex = argv.indexOf("--interval");
const intervalSeconds = intervalIndex >= 0 ? Number(argv[intervalIndex + 1]) : 300;

if (argv.includes("--help") || argv.includes("-h")) {
  console.log(`Install OpenClaw runtime self-heal

Usage:
  node install.mjs [options]

Options:
  --verify             Run the installed self-heal script with --verify.
  --interval <secs>    macOS LaunchAgent interval. Default: 300.
  --no-launch-agent    Copy the script but do not install a LaunchAgent.
  --dry-run            Print intended actions without writing.
  --help               Show this help.

Environment:
  OPENCLAW_HOME        Defaults to ~/.openclaw.
`);
  process.exit(0);
}

if (!Number.isFinite(intervalSeconds) || intervalSeconds < 60) {
  throw new Error("--interval must be at least 60 seconds");
}

function run(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    stdio: options.stdio || ["ignore", "pipe", "pipe"],
    timeout: options.timeoutMs || 120000
  });
}

function userDomain() {
  const uid = typeof process.getuid === "function" ? process.getuid() : null;
  return uid == null ? null : `gui/${uid}`;
}

function writeLaunchAgent() {
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>ai.openclaw.runtime-self-heal</string>
  <key>ProgramArguments</key>
  <array>
    <string>${process.execPath}</string>
    <string>${installPath}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>StartInterval</key>
  <integer>${Math.trunc(intervalSeconds)}</integer>
  <key>WatchPaths</key>
  <array>
    <string>${join(openclawHome, "plugin-runtime-deps")}</string>
  </array>
  <key>StandardOutPath</key>
  <string>${join(logDir, "runtime-self-heal.log")}</string>
  <key>StandardErrorPath</key>
  <string>${join(logDir, "runtime-self-heal.err.log")}</string>
</dict>
</plist>
`;
  if (!dryRun) writeFileSync(plistPath, plist, { mode: 0o644 });
}

function loadLaunchAgent() {
  if (platform() !== "darwin" || noLaunchAgent) return { skipped: true };
  const domain = userDomain();
  if (!domain) return { skipped: true, reason: "no-user-domain" };
  if (dryRun) return { dryRun: true, plistPath };

  try {
    run("launchctl", ["bootout", domain, plistPath], { stdio: "ignore" });
  } catch {}
  run("launchctl", ["bootstrap", domain, plistPath], { stdio: "inherit" });
  run("launchctl", ["kickstart", "-k", `${domain}/ai.openclaw.runtime-self-heal`], { stdio: "inherit" });
  return { loaded: true, plistPath };
}

const result = {
  ok: false,
  openclawHome,
  installPath: resolve(installPath),
  launchAgent: { skipped: true }
};

try {
  if (!existsSync(sourceScript)) throw new Error(`missing source script: ${sourceScript}`);
  if (!dryRun) {
    mkdirSync(installDir, { recursive: true, mode: 0o700 });
    mkdirSync(logDir, { recursive: true, mode: 0o700 });
    copyFileSync(sourceScript, installPath);
    chmodSync(installPath, 0o755);
  }

  if (platform() === "darwin" && !noLaunchAgent) {
    if (!dryRun) mkdirSync(launchAgentsDir, { recursive: true });
    writeLaunchAgent();
    result.launchAgent = loadLaunchAgent();
  }

  if (verify && !dryRun) {
    run(process.execPath, [installPath, "--verify", "--json"], { stdio: "inherit", timeoutMs: 240000 });
  }

  result.ok = true;
} catch (error) {
  result.error = error instanceof Error ? error.message : String(error);
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
