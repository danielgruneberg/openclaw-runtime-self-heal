import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const script = join(repoRoot, "bin", "openclaw-runtime-self-heal.mjs");
const tmp = mkdtempSync(join(tmpdir(), "openclaw-runtime-self-heal-"));

function mkdirp(path) {
  mkdirSync(path, { recursive: true });
}

function write(path, value) {
  mkdirp(dirname(path));
  writeFileSync(path, value);
}

try {
  const openclawHome = join(tmp, ".openclaw");
  const installRoot = join(tmp, "node_modules", "openclaw");
  const runtimeRoot = join(openclawHome, "plugin-runtime-deps", "openclaw-test", "node_modules");

  write(join(installRoot, "package.json"), JSON.stringify({ name: "openclaw" }));
  write(join(installRoot, "node_modules", "chokidar", "package.json"), JSON.stringify({ name: "chokidar" }));
  write(join(installRoot, "node_modules", "sqlite-vec", "package.json"), JSON.stringify({ name: "sqlite-vec" }));
  write(join(installRoot, "node_modules", "sqlite-vec-darwin-arm64", "package.json"), JSON.stringify({ name: "sqlite-vec-darwin-arm64" }));
  write(join(installRoot, "node_modules", "sqlite-vec-darwin-arm64", "vec0.dylib"), "fake");
  mkdirp(runtimeRoot);
  write(join(openclawHome, "openclaw.json"), JSON.stringify({ agents: { defaults: {} } }, null, 2));

  const result = spawnSync(process.execPath, [script, "--json"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: tmp,
      OPENCLAW_HOME: openclawHome,
      OPENCLAW_INSTALL_DIR: installRoot
    }
  });

  if (result.status !== 0) {
    throw new Error(`self-heal exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  }

  const record = JSON.parse(result.stdout);
  if (!record.ok) throw new Error(`record not ok: ${result.stdout}`);
  for (const name of ["chokidar", "sqlite-vec", "sqlite-vec-darwin-arm64"]) {
    if (!existsSync(join(runtimeRoot, name))) throw new Error(`missing repaired dependency: ${name}`);
  }

  const config = JSON.parse(readFileSync(join(openclawHome, "openclaw.json"), "utf8"));
  const vector = config.agents.defaults.memorySearch.store.vector;
  if (vector.enabled !== true || !String(vector.extensionPath).endsWith("vec0.dylib")) {
    throw new Error("vector config was not repaired");
  }

  console.log("smoke ok");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
