#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { homedir, platform } from "node:os";

const home = process.env.HOME || homedir();
const openclawHome = process.env.OPENCLAW_HOME || join(home, ".openclaw");
const installPath = join(openclawHome, "workspace", "scripts", "openclaw_runtime_self_heal.mjs");
const plistPath = join(home, "Library", "LaunchAgents", "ai.openclaw.runtime-self-heal.plist");
const argv = process.argv.slice(2);
const keepScript = argv.includes("--keep-script");
const dryRun = argv.includes("--dry-run");

if (argv.includes("--help") || argv.includes("-h")) {
  console.log(`Uninstall OpenClaw runtime self-heal

Usage:
  node uninstall.mjs [options]

Options:
  --keep-script   Remove LaunchAgent only.
  --dry-run       Print intended actions without removing files.
  --help          Show this help.
`);
  process.exit(0);
}

function run(cmd, args) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: "ignore", timeout: 60000 });
}

function userDomain() {
  const uid = typeof process.getuid === "function" ? process.getuid() : null;
  return uid == null ? null : `gui/${uid}`;
}

const removed = [];
const domain = userDomain();

if (platform() === "darwin" && domain && existsSync(plistPath)) {
  if (!dryRun) {
    try {
      run("launchctl", ["bootout", domain, plistPath]);
    } catch {}
  }
  removed.push({ type: "launch-agent", path: plistPath });
  if (!dryRun) rmSync(plistPath, { force: true });
}

if (!keepScript && existsSync(installPath)) {
  removed.push({ type: "script", path: installPath });
  if (!dryRun) rmSync(installPath, { force: true });
}

console.log(JSON.stringify({ ok: true, dryRun, removed }, null, 2));
