#!/usr/bin/env node
/**
 * Self-contained Yokhan Project Rails Launcher (v8.10.1, zero external deps, zero LLM required).
 * Materializes exact Git-tagged tool releases from rails.lock.json into an immutable local cache
 * with supply-chain allowlist enforcement, SHA-256 cache integrity checks, and PID locking.
 *
 * Usage:
 *   node scripts/rails.mjs status [--json] [--verify-cache] [--cache <dir>]
 *   node scripts/rails.mjs studio [--port 4173] [--host 127.0.0.1] [--tab overview|ui|code|reviews] [--local-dev] [--cache <dir>]
 *   node scripts/rails.mjs ui [--port 4173] [--host 127.0.0.1] [--legacy-portal] [--local-dev] [--cache <dir>]
 *   node scripts/rails.mjs code [--port 4173] [--host 127.0.0.1] [--legacy-portal] [--local-dev] [--cache <dir>]
 *   node scripts/rails.mjs ds <subcmd> [args...] [--local-dev] [--cache <dir>]
 *   node scripts/rails.mjs cds <subcmd> [args...] [--local-dev] [--cache <dir>]
 *   node scripts/rails.mjs blocks <list|search|add|check> [args...] [--dir <relDir>] [--force] [--json] [--local-dev] [--cache <dir>]
 *   node scripts/rails.mjs assets <check|init|register|bump-style|queue> [args...] [--local-dev] [--cache <dir>]
 *   node scripts/rails.mjs check [--strict] [--fast] [--ratchet] [--local-dev] [--verify-cache] [--cache <dir>]
 *   node scripts/rails.mjs verify-live [--base-url <url>] [--url <url>] [--timeout <ms>] [--local-dev] [--json]
 *   node scripts/rails.mjs upgrade --tool <agent|ds|cds|codeLibrary> --to <tag> [--apply] [--strict] [--force] [--with-tests] [--cache <dir>]
 *   node scripts/rails.mjs upgrade --rollback [--backup <name>]
 *   node scripts/rails.mjs doctor [--json] [--cache <dir>]
 *   node scripts/rails.mjs clean-cache [--keep-referenced] [--dry-run] [--json] [--cache <dir>]
 *   node scripts/rails.mjs diff --tool <agent|ds|cds|codeLibrary> --to <tag>
 *   node scripts/rails.mjs baseline --init [--local-dev] [--cache <dir>]
 *   node scripts/rails.mjs sync [--preview|--apply|--rollback] [--local-dev] [--cache <dir>]
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, "..");

const ALLOWED_REPO_PREFIXES = ["https://github.com/Yokhan/", "https://github.com/Yokhan-infra/"];
const DEFAULT_CODE_LIBRARY_REPO = "https://github.com/Yokhan-infra/yokhan-code-library.git";
const SIBLING_NAMES = {
  agent: "agent-project-template",
  ds: "design-system-template",
  cds: "code-design-system",
  codeLibrary: "yokhan-code-library",
};
const RESOLVED_STATUSES = new Set([
  "resolved", "closed", "fixed", "done", "dismissed", "approved", "accepted", "archived", "wontfix", "verified",
]);
const RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"]);
const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  if (ms > 0) Atomics.wait(SLEEP_BUF, 0, 0, ms);
}

function expandTilde(p) {
  const s = String(p || "").trim();
  if (!s) return "";
  if (s === "~") return os.homedir();
  if (s.startsWith("~/") || s.startsWith("~\\")) return path.join(os.homedir(), s.slice(2));
  return s;
}

function resolveHubDir() {
  return process.env.YOKHAN_HUB_DIR
    ? path.resolve(expandTilde(process.env.YOKHAN_HUB_DIR))
    : path.join(os.homedir(), ".yokhan-agent");
}

function readJsonSafe(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try { return JSON.parse(fs.readFileSync(filePath, "utf8")); } catch { return null; }
}

function sanitizeRef(ref) {
  return String(ref || "").trim().replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "_") || "_";
}

function isRemoteUrl(source) {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(source) || /^git@/.test(source);
}

function isSameOrInside(candidate, baseDir) {
  if (!candidate || !baseDir) return false;
  const c = path.resolve(candidate).toLowerCase();
  const b = path.resolve(baseDir).toLowerCase();
  return c === b || c.startsWith(b + path.sep);
}

function getAllowedRepoPrefixes() {
  const extra = String(process.env.YOKHAN_ALLOWED_REPO_PREFIXES || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [...ALLOWED_REPO_PREFIXES, ...extra];
}

function listTrustedLocalPaths(toolKey, projectRoot) {
  const trusted = [];
  const hubDir = resolveHubDir();
  trusted.push(hubDir);

  const hubMf = readJsonSafe(path.join(hubDir, "hub-manifest.json"));
  const hubToolSrc = hubMf?.tools?.[toolKey]?.source;
  if (hubToolSrc && fs.existsSync(hubToolSrc)) trusted.push(path.resolve(hubToolSrc));
  if (hubMf?.source && fs.existsSync(hubMf.source)) {
    const infraRoot = path.dirname(path.resolve(hubMf.source));
    const dirName = SIBLING_NAMES[toolKey];
    if (dirName) {
      const sib = path.join(infraRoot, dirName);
      if (fs.existsSync(sib)) trusted.push(path.resolve(sib));
    }
  }

  const dirName = SIBLING_NAMES[toolKey];
  if (dirName) {
    let cur = path.resolve(projectRoot);
    for (let d = 0; d < 5; d++) {
      const parent = path.dirname(cur);
      for (const p of [path.join(parent, dirName), path.join(parent, "infra", dirName), path.join(parent, "Yokhan", "infra", dirName)]) {
        if (fs.existsSync(p)) trusted.push(path.resolve(p));
      }
      if (parent === cur) break;
      cur = parent;
    }
  }
  return [...new Set(trusted)];
}

function assertTrustedSource(source, { toolKey, projectRoot }) {
  const raw = String(source || "").trim();
  if (!raw) throw new Error(`SecurityError: Empty source for "${toolKey}".`);
  if (process.env.YOKHAN_ALLOW_UNTRUSTED_REPOS === "1") return true;
  if (isRemoteUrl(raw)) {
    const lower = raw.toLowerCase();
    const prefixes = getAllowedRepoPrefixes();
    if (!prefixes.some((p) => lower.startsWith(p.toLowerCase())) || raw.includes("..")) {
      throw new Error(
        `SecurityError: Untrusted repo URL "${raw}" for "${toolKey}". Allowed prefixes: ${prefixes.join(", ")}. Set YOKHAN_ALLOW_UNTRUSTED_REPOS=1 to override.`
      );
    }
    return true;
  }
  const abs = path.resolve(expandTilde(raw));
  if (listTrustedLocalPaths(toolKey, projectRoot).some((td) => isSameOrInside(abs, td))) {
    return true;
  }
  throw new Error(
    `SecurityError: Untrusted localSource "${raw}" for "${toolKey}" (outside known sibling/hub paths). Set YOKHAN_ALLOW_UNTRUSTED_REPOS=1 to override.`
  );
}

function computeContentSha256(dirPath) {
  const root = path.resolve(dirPath);
  const relFiles = [];
  const walk = (d) => {
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const ent of ents) {
      if (ent.name === ".git" || ent.name === ".yokhan-release.json") continue;
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) relFiles.push(path.relative(root, full).replace(/\\/g, "/"));
    }
  };
  walk(root);
  relFiles.sort();
  const h = crypto.createHash("sha256");
  for (const rel of relFiles) {
    h.update(rel);
    h.update("\0");
    h.update(fs.readFileSync(path.join(root, rel)));
    h.update("\0");
  }
  return h.digest("hex");
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return err?.code === "EPERM"; }
}

function withCacheLock(cacheRoot, lockName, fn, timeoutMs = 15000) {
  fs.mkdirSync(cacheRoot, { recursive: true });
  const lockPath = path.join(cacheRoot, `.lock-${sanitizeRef(lockName)}.pid`);
  const deadline = Date.now() + timeoutMs;
  let delay = 30;
  while (true) {
    try {
      fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, ts: Date.now() }) + "\n", { flag: "wx", encoding: "utf8" });
      break;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      const existing = readJsonSafe(lockPath);
      const stale = !existing?.ts || Date.now() - Number(existing.ts) > 60000 || (existing?.pid && !isPidAlive(Number(existing.pid)));
      if (stale) {
        try { fs.rmSync(lockPath, { force: true }); } catch {}
        continue;
      }
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for cache lock ${lockPath}`);
      sleepSync(delay);
      delay = Math.min(delay * 2, 400);
    }
  }
  try { return fn(); } finally { try { fs.rmSync(lockPath, { force: true }); } catch {} }
}

function rmSyncRetry(target) {
  if (!fs.existsSync(target)) return;
  let delay = 50;
  for (let i = 0; i < 6; i++) {
    try { fs.rmSync(target, { recursive: true, force: true }); return; } catch (err) {
      if (!RETRY_CODES.has(err?.code) || i === 5) throw err;
      sleepSync(delay);
      delay = Math.min(delay * 2, 800);
    }
  }
}

function renameSyncRetry(src, dst) {
  let delay = 50;
  for (let i = 0; i < 6; i++) {
    try { fs.renameSync(src, dst); return; } catch (err) {
      if (!RETRY_CODES.has(err?.code) || i === 5) throw err;
      sleepSync(delay);
      delay = Math.min(delay * 2, 800);
    }
  }
}

function readGitHead(dir) {
  if (!dir || !fs.existsSync(path.join(dir, ".git"))) return null;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch { return null; }
}

function hasGitRef(dir, ref) {
  if (!dir || !ref || !fs.existsSync(path.join(dir, ".git"))) return false;
  for (const cand of [`refs/tags/${ref}`, `refs/heads/${ref}`, ref]) {
    const r = spawnSync("git", ["rev-parse", "--verify", "--quiet", cand], { cwd: dir, stdio: "ignore", timeout: 5000 });
    if (r.status === 0) return true;
  }
  return false;
}

function findLocalSource(toolKey, spec, projectRoot) {
  if (spec?.localSource) {
    const exp = expandTilde(spec.localSource);
    const abs = path.isAbsolute(exp) ? path.resolve(exp) : path.resolve(projectRoot, exp);
    if (fs.existsSync(abs)) return abs;
  }
  const hubDir = resolveHubDir();
  const hubMf = readJsonSafe(path.join(hubDir, "hub-manifest.json"));
  const hubSrc = hubMf?.tools?.[toolKey]?.source;
  if (hubSrc) {
    const absHub = path.resolve(expandTilde(hubSrc));
    if (absHub.toLowerCase() !== path.resolve(projectRoot).toLowerCase() && fs.existsSync(absHub)) return absHub;
  }
  const dirName = SIBLING_NAMES[toolKey];
  if (!dirName) return null;
  let cur = path.resolve(projectRoot);
  for (let d = 0; d < 5; d++) {
    const parent = path.dirname(cur);
    for (const p of [path.join(parent, dirName), path.join(parent, "infra", dirName), path.join(parent, "Yokhan", "infra", dirName)]) {
      if (p.toLowerCase() !== path.resolve(projectRoot).toLowerCase() && fs.existsSync(p)) return p;
    }
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

function resolveCacheRoot(cliCache, lock) {
  return path.resolve(expandTilde(cliCache || process.env.YOKHAN_CACHE_DIR || lock?.cacheDir || "~/.yokhan-cache"));
}

function getCachedRelease(toolKey, spec, cacheRoot, { verifyIntegrity = false } = {}) {
  const ref = String(spec?.ref || "").trim();
  if (!ref) return null;
  const cacheDir = path.join(cacheRoot, `${toolKey}@${sanitizeRef(ref)}`);
  const meta = readJsonSafe(path.join(cacheDir, ".yokhan-release.json"));
  if (!meta || meta.ref !== ref) return null;
  if (spec?.commit && meta.commit !== spec.commit) return null;
  let integrity = meta.contentSha256 ? "unverified" : "legacy";
  if (verifyIntegrity && meta.contentSha256) {
    const actual = computeContentSha256(cacheDir);
    if (actual !== meta.contentSha256) {
      throw new Error(
        `Cache tampering detected for ${toolKey}@${ref}: expected contentSha256 ${meta.contentSha256}, got ${actual}. Run "node scripts/rails.mjs clean-cache" to rebuild.`
      );
    }
    integrity = "ok";
  }
  return { toolKey, dir: cacheDir, mode: "cache", ref, commit: meta.commit || null, contentSha256: meta.contentSha256 || null, integrity };
}

function resolveToolRelease(toolKey, spec, { cacheRoot, projectRoot, localDev = false, strict = false, verifyCache = true }) {
  if (!spec || typeof spec !== "object") throw new Error(`Tool "${toolKey}" is not configured in rails.lock.json.`);
  if (spec.repo) assertTrustedSource(spec.repo, { toolKey, projectRoot });
  if (spec.localSource) {
    const exp = expandTilde(spec.localSource);
    const abs = path.isAbsolute(exp) ? path.resolve(exp) : path.resolve(projectRoot, exp);
    assertTrustedSource(abs, { toolKey, projectRoot });
  }
  if (localDev) {
    const localDir = findLocalSource(toolKey, spec, projectRoot);
    if (localDir) {
      assertTrustedSource(localDir, { toolKey, projectRoot });
      return { toolKey, dir: localDir, mode: "local-dev", ref: spec.ref || "local-dev", commit: readGitHead(localDir) };
    }
  }
  const ref = String(spec.ref || "").trim();
  if (!ref) throw new Error(`Tool "${toolKey}" is missing "ref" in rails.lock.json.`);
  if (strict && !spec.commit) {
    throw new Error(`Strict mode refused ${toolKey}@${ref}: pinned "commit" SHA is missing in rails.lock.json.`);
  }
  const cached = getCachedRelease(toolKey, spec, cacheRoot, { verifyIntegrity: verifyCache });
  if (cached) return cached;

  const safeRef = sanitizeRef(ref);
  const cacheDir = path.join(cacheRoot, `${toolKey}@${safeRef}`);
  return withCacheLock(cacheRoot, `${toolKey}@${safeRef}`, () => {
    const afterLock = getCachedRelease(toolKey, spec, cacheRoot, { verifyIntegrity: verifyCache });
    if (afterLock) return afterLock;

    const localMirror = findLocalSource(toolKey, spec, projectRoot);
    let cloneSource = "";
    if (localMirror && hasGitRef(localMirror, ref)) {
      assertTrustedSource(localMirror, { toolKey, projectRoot });
      cloneSource = localMirror;
    } else if (spec.repo) {
      assertTrustedSource(spec.repo, { toolKey, projectRoot });
      cloneSource = String(spec.repo).trim();
    }
    if (!cloneSource) throw new Error(`Cannot materialize ${toolKey}@${ref}: no local git mirror or repo URL.`);

    const tmpDir = path.join(cacheRoot, `.tmp-${toolKey}-${safeRef}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`);
    try {
      const r = spawnSync("git", ["clone", "-c", "advice.detachedHead=false", "-c", "core.autocrlf=false", "--branch", ref, "--depth", "1", "--quiet", cloneSource, tmpDir], {
        encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "pipe"],
      });
      if (r.status !== 0) {
        throw new Error(`git clone failed for ${toolKey}@${ref} (${cloneSource}): ${(r.stderr || r.stdout || r.error?.message || "").trim()}`);
      }
      const commit = readGitHead(tmpDir);
      if (!commit) throw new Error(`Failed to resolve commit for ${toolKey}@${ref}.`);
      if (spec.commit && commit !== spec.commit) {
        throw new Error(`Integrity mismatch for ${toolKey}@${ref}: expected ${spec.commit}, got ${commit}`);
      }
      const contentSha256 = computeContentSha256(tmpDir);
      fs.writeFileSync(
        path.join(tmpDir, ".yokhan-release.json"),
        JSON.stringify({ toolKey, ref, commit, contentSha256, materializedAt: new Date().toISOString() }, null, 2) + "\n",
        "utf8"
      );
      if (fs.existsSync(cacheDir)) rmSyncRetry(cacheDir);
      renameSyncRetry(tmpDir, cacheDir);
      return { toolKey, dir: cacheDir, mode: "materialized", ref, commit, contentSha256, integrity: "ok" };
    } catch (err) {
      if (fs.existsSync(tmpDir)) { try { rmSyncRetry(tmpDir); } catch {} }
      throw err;
    }
  });
}

function parseSemver(raw) {
  const m = String(raw || "").trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compareSemver(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

function satisfiesRange(versionStr, rangeStr) {
  const ver = parseSemver(versionStr);
  if (!ver || !rangeStr) return true;
  for (const token of String(rangeStr).trim().split(/\s+/).filter(Boolean)) {
    const m = token.match(/^(>=|<=|>|<|=|\^|~)?v?(\d+\.\d+\.\d+)$/);
    if (!m) continue;
    const op = m[1] || "=";
    const target = parseSemver(m[2]);
    if (!target) continue;
    const cmp = compareSemver(ver, target);
    if (op === ">=" && cmp < 0) return false;
    if (op === ">" && cmp <= 0) return false;
    if (op === "<=" && cmp > 0) return false;
    if (op === "<" && cmp >= 0) return false;
    if (op === "=" && cmp !== 0) return false;
    if (op === "^" && (cmp < 0 || ver[0] !== target[0])) return false;
    if (op === "~" && (cmp < 0 || ver[0] !== target[0] || ver[1] !== target[1])) return false;
  }
  return true;
}

function loadAdvisories(projectRoot, cacheRoot, lock) {
  const paths = [path.join(resolveHubDir(), "advisories.json")];
  const localAgent = findLocalSource("agent", lock?.tools?.agent, projectRoot);
  if (localAgent) paths.push(path.join(localAgent, "advisories.json"));
  if (lock?.tools?.agent?.ref) {
    paths.push(path.join(cacheRoot, `agent@${sanitizeRef(lock.tools.agent.ref)}`, "advisories.json"));
  }
  const hits = [];
  const seen = new Set();
  for (const p of paths) {
    const doc = readJsonSafe(p);
    if (!Array.isArray(doc?.yanked)) continue;
    for (const item of doc.yanked) {
      if (!item?.tool || !item?.ref) continue;
      const k = `${item.tool}@${item.ref}`;
      if (seen.has(k)) continue;
      seen.add(k);
      hits.push(item);
    }
  }
  return hits;
}

function findYankedPins(lock, advisories) {
  const out = [];
  for (const [toolKey, spec] of Object.entries(lock?.tools || {})) {
    const ref = String(spec?.ref || "").trim();
    const hit = advisories.find((a) => a.tool === toolKey && a.ref === ref);
    if (hit) out.push(hit);
  }
  return out;
}

const COMPAT_KEY_MAP = {
  agent: "agent",
  agentTemplate: "agent",
  ds: "ds",
  designSystemTemplate: "ds",
  cds: "cds",
  codeDesignSystem: "cds",
  codeLibrary: "codeLibrary",
  codeLib: "codeLibrary",
};

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function collectNestedFiles(projectRoot, targetFileName, maxDepth = 2) {
  const found = [];
  const skip = new Set([".git", "node_modules", "target", "dist", "build", "vendor", ".rails-backups"]);
  const walk = (dir, depth) => {
    if (depth > maxDepth || !fs.existsSync(dir)) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of ents) {
      const full = path.join(dir, ent.name);
      if (ent.isFile() && ent.name === targetFileName) {
        found.push(full);
      } else if (ent.isDirectory() && depth < maxDepth && !skip.has(ent.name) && !ent.name.startsWith(".")) {
        walk(full, depth + 1);
      }
    }
  };
  walk(projectRoot, 0);
  return found;
}

function collectCargoManifests(projectRoot) {
  const out = [];
  const rootCargo = path.join(projectRoot, "Cargo.toml");
  if (fs.existsSync(rootCargo)) out.push(rootCargo);
  for (const sub of ["crates", "packages"]) {
    const subDir = path.join(projectRoot, sub);
    if (!fs.existsSync(subDir)) continue;
    let ents;
    try { ents = fs.readdirSync(subDir, { withFileTypes: true }); } catch { continue; }
    for (const ent of ents) {
      if (!ent.isDirectory()) continue;
      const candidate = path.join(subDir, ent.name, "Cargo.toml");
      if (fs.existsSync(candidate)) out.push(candidate);
    }
  }
  return out;
}

function checkCrossToolCompatibility(projectRoot, lock, cacheRoot, overrides = {}) {
  const errors = [];
  const toolKeys = Object.keys(lock?.tools || {});
  const effectiveRefs = {};
  const effectiveDirs = {};

  for (const k of toolKeys) {
    const ov = overrides[k];
    const spec = lock.tools[k];
    effectiveRefs[k] = String(ov?.ref || spec?.ref || "").trim();
    if (ov?.dir && fs.existsSync(ov.dir)) {
      effectiveDirs[k] = ov.dir;
    } else {
      let cached = null;
      try { cached = getCachedRelease(k, spec, cacheRoot, { verifyIntegrity: false }); } catch {}
      effectiveDirs[k] = cached?.dir || findLocalSource(k, spec, projectRoot) || null;
    }
  }

  for (const a of toolKeys) {
    const dirA = effectiveDirs[a];
    if (!dirA) continue;
    const pkgA = readJsonSafe(path.join(dirA, "package.json"));
    if (!pkgA?.compatibility || typeof pkgA.compatibility !== "object") continue;
    for (const [rawKey, range] of Object.entries(pkgA.compatibility)) {
      const b = COMPAT_KEY_MAP[rawKey];
      if (!b || b === a || !effectiveRefs[b]) continue;
      if (!satisfiesRange(effectiveRefs[b], range)) {
        errors.push(`Compatibility mismatch: ${a}@${effectiveRefs[a] || "?"} requires ${b} ${range}, got ${b}@${effectiveRefs[b]}`);
      }
    }
  }
  return errors;
}

function verifyCodeLibraryPins(projectRoot, codeLibRes, lock) {
  const expectedRef = String(codeLibRes?.ref || lock?.tools?.codeLibrary?.ref || "").trim();
  const expectedVer = expectedRef.replace(/^v/i, "");
  const errors = [];

  // 1. Check .cds-sync.json manifests (version pin + per-file sha256 parity vs local & codeLibrary source)
  const cdsManifest = readJsonSafe(path.join(projectRoot, ".agents", "cds.json"));
  const syncCandidates = [
    path.join(projectRoot, "packages", "cds-runtime", ".cds-sync.json"),
    path.join(projectRoot, "cds", ".cds-sync.json"),
  ];
  if (cdsManifest?.mirrorDir) {
    syncCandidates.push(path.join(projectRoot, cdsManifest.mirrorDir, ".cds-sync.json"));
  }
  const seenSync = new Set();
  for (const syncPath of syncCandidates) {
    const key = path.resolve(syncPath).toLowerCase();
    if (seenSync.has(key) || !fs.existsSync(syncPath)) continue;
    seenSync.add(key);
    const relSync = path.relative(projectRoot, syncPath).replace(/\\/g, "/");
    const syncDoc = readJsonSafe(syncPath);
    if (!syncDoc) {
      errors.push(`${relSync} is malformed JSON`);
      continue;
    }
    const pinned = String(syncDoc.libraryRef || syncDoc.ref || syncDoc.libraryVersion || syncDoc.version || "").trim();
    if (pinned && pinned !== expectedRef && pinned.replace(/^v/i, "") !== expectedVer) {
      errors.push(`${relSync} pinned to ${pinned}, expected ${expectedRef}`);
    }

    const syncBaseDir = path.dirname(syncPath);
    const entries = [];
    if (syncDoc.modules && typeof syncDoc.modules === "object" && !Array.isArray(syncDoc.modules)) {
      for (const [modId, info] of Object.entries(syncDoc.modules)) {
        if (info?.path) entries.push({ id: modId, relPath: String(info.path), sha256: info.sha256 || "" });
      }
    }
    if (Array.isArray(syncDoc.files)) {
      for (const item of syncDoc.files) {
        if (item?.path) entries.push({ id: item.path, relPath: String(item.path), sha256: item.sha256 || "" });
      }
    } else if (syncDoc.files && typeof syncDoc.files === "object") {
      for (const [relPath, sha] of Object.entries(syncDoc.files)) {
        entries.push({ id: relPath, relPath, sha256: typeof sha === "string" ? sha : (sha?.sha256 || "") });
      }
    }

    for (const entry of entries) {
      const localAbs = fs.existsSync(path.join(syncBaseDir, entry.relPath))
        ? path.join(syncBaseDir, entry.relPath)
        : path.join(projectRoot, entry.relPath);
      if (!fs.existsSync(localAbs)) {
        errors.push(`${relSync} lists missing synced file ${entry.relPath}`);
        continue;
      }
      const localSha = sha256File(localAbs);
      if (entry.sha256 && localSha !== entry.sha256) {
        errors.push(`${relSync} sha256 drift for ${entry.relPath} (manifest ${entry.sha256.slice(0, 10)}, disk ${localSha.slice(0, 10)})`);
      }
      if (codeLibRes?.dir) {
        const srcAbs = path.join(codeLibRes.dir, entry.relPath);
        if (fs.existsSync(srcAbs)) {
          const srcSha = sha256File(srcAbs);
          if (localSha !== srcSha) {
            errors.push(`${relSync} sha256 mismatch vs codeLibrary@${expectedRef} for ${entry.relPath}`);
          }
        }
      }
    }
  }

  // 2. Check root + nested Cargo workspace manifests (Cargo.toml, crates/*/Cargo.toml, packages/*/Cargo.toml)
  for (const cargoPath of collectCargoManifests(projectRoot)) {
    const relCargo = path.relative(projectRoot, cargoPath).replace(/\\/g, "/");
    const cargo = fs.readFileSync(cargoPath, "utf8");
    for (const m of cargo.matchAll(/yokhan-code-library[^\n]*tag\s*=\s*"([^"]+)"/gi)) {
      if (m[1] !== expectedRef) {
        errors.push(`${relCargo} references yokhan-code-library tag="${m[1]}", expected "${expectedRef}"`);
      }
    }
  }

  // 3. Check root + nested Go sub-modules (go.mod, */go.mod, */*/go.mod; depth <= 2)
  for (const goModPath of collectNestedFiles(projectRoot, "go.mod", 2)) {
    const relGo = path.relative(projectRoot, goModPath).replace(/\\/g, "/");
    const goMod = fs.readFileSync(goModPath, "utf8");
    for (const m of goMod.matchAll(/yokhan-code-library[^\s]*\s+(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/gi)) {
      if (m[1] !== expectedRef) {
        errors.push(`${relGo} references yokhan-code-library ${m[1]}, expected ${expectedRef}`);
      }
    }
  }

  // 4. Check compatibility matrix if codeLibrary package.json declares compatibility ranges
  const libPkg = codeLibRes?.dir ? readJsonSafe(path.join(codeLibRes.dir, "package.json")) : null;
  if (libPkg?.compatibility && typeof libPkg.compatibility === "object") {
    for (const [rawKey, range] of Object.entries(libPkg.compatibility)) {
      const targetKey = COMPAT_KEY_MAP[rawKey];
      if (!targetKey || !lock?.tools?.[targetKey]?.ref) continue;
      if (!satisfiesRange(lock.tools[targetKey].ref, range)) {
        errors.push(`codeLibrary@${expectedRef} requires ${targetKey} ${range}, got ${lock.tools[targetKey].ref}`);
      }
    }
  }

  return errors;
}

function runProjectFastTests(projectRoot) {
  const pkg = readJsonSafe(path.join(projectRoot, "package.json"));
  if (pkg?.scripts?.test) {
    const r = process.platform === "win32"
      ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npm test"], { cwd: projectRoot, stdio: "inherit" })
      : spawnSync("npm", ["test"], { cwd: projectRoot, stdio: "inherit" });
    return { ran: true, cmd: "npm test", ok: r.status === 0 };
  }
  if (fs.existsSync(path.join(projectRoot, "Cargo.toml"))) {
    const r = spawnSync("cargo", ["test"], { cwd: projectRoot, stdio: "inherit" });
    return { ran: true, cmd: "cargo test", ok: r.status === 0 };
  }
  if (fs.existsSync(path.join(projectRoot, "go.mod"))) {
    const r = spawnSync("go", ["test", "./..."], { cwd: projectRoot, stdio: "inherit" });
    return { ran: true, cmd: "go test ./...", ok: r.status === 0 };
  }
  return { ran: false, cmd: "", ok: true };
}

function parsePassthroughArgs(rawArgs) {
  const railsFlags = { localDev: false, strict: false, verifyCache: true, cache: null, root: null };
  const forwarded = [];
  let hasRootFlag = false;
  for (let i = 0; i < rawArgs.length; i++) {
    const tok = rawArgs[i];
    if (tok === "--local-dev") {
      railsFlags.localDev = true;
      continue;
    }
    if (tok === "--cache" && rawArgs[i + 1]) {
      railsFlags.cache = rawArgs[++i];
      continue;
    }
    if (tok.startsWith("--cache=")) {
      railsFlags.cache = tok.slice("--cache=".length);
      continue;
    }
    if (tok === "--verify-cache") {
      railsFlags.verifyCache = true;
      continue;
    }
    if (tok === "--root" && rawArgs[i + 1]) {
      hasRootFlag = true;
      railsFlags.root = rawArgs[i + 1];
      forwarded.push(tok, rawArgs[++i]);
      continue;
    }
    if (tok.startsWith("--root=")) {
      hasRootFlag = true;
      railsFlags.root = tok.slice("--root=".length);
      forwarded.push(tok);
      continue;
    }
    forwarded.push(tok);
  }
  return { railsFlags, forwarded, hasRootFlag };
}

function countOpenBlockers(projectRoot, reviewDirs) {
  let total = 0;
  const countNode = (node) => {
    if (!node || typeof node !== "object") return 0;
    if (Array.isArray(node)) return node.reduce((s, el) => s + countNode(el), 0);
    const keys = ["items", "issues", "reviews", "entries", "threads", "findings", "comments"];
    let found = false;
    let sum = 0;
    for (const k of keys) {
      if (Array.isArray(node[k])) { found = true; sum += countNode(node[k]); }
    }
    if (found) return sum;
    const sev = String(node.severity || node.priority || node.level || "").toLowerCase();
    const status = String(node.status || node.state || "open").toLowerCase();
    return (sev === "blocker" || node.blocker === true) && node.resolved !== true && !RESOLVED_STATUSES.has(status) ? 1 : 0;
  };
  const walk = (d, depth) => {
    if (depth > 3 || !fs.existsSync(d)) return;
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory() && !ent.name.startsWith(".") && ent.name !== "node_modules") walk(full, depth + 1);
      else if (ent.isFile() && ent.name.toLowerCase().endsWith(".json")) total += countNode(readJsonSafe(full));
    }
  };
  for (const rel of reviewDirs) walk(path.isAbsolute(rel) ? rel : path.join(projectRoot, rel), 0);
  return total;
}

function parseArgs(argv) {
  const cmd = argv[0] || "help";
  const flags = {};
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) flags[k] = true;
      else { flags[k] = next; i++; }
    }
  }
  return { cmd, flags };
}

function loadLock(projectRoot) {
  const lockPath = path.join(projectRoot, "rails.lock.json");
  const lock = readJsonSafe(lockPath);
  if (!lock || !lock.tools) {
    console.error(`Missing or invalid rails.lock.json at ${lockPath}`);
    process.exit(1);
  }
  return { lockPath, lock };
}

function runChecks(projectRoot, lock, cacheRoot, { strict = false, fast = false, ratchet = false, localDev = false, verifyCache = true, overrides = {} } = {}) {
  const dsManifest = readJsonSafe(path.join(projectRoot, ".agents", "ds.json"));
  const cdsManifest = readJsonSafe(path.join(projectRoot, ".agents", "cds.json"));
  const results = [];

  const runTool = (toolKey, relScript, args) => {
    const resolved = overrides[toolKey] || resolveToolRelease(toolKey, lock.tools[toolKey], { cacheRoot, projectRoot, localDev, strict, verifyCache });
    const scriptPath = path.join(resolved.dir, relScript);
    if (!fs.existsSync(scriptPath)) {
      results.push({ tool: toolKey, ref: resolved.ref, mode: resolved.mode, ok: false, error: `Missing ${relScript} in ${resolved.dir}` });
      return false;
    }
    const r = spawnSync(process.execPath, [scriptPath, ...args], { cwd: projectRoot, stdio: "inherit" });
    const ok = r.status === 0;
    results.push({ tool: toolKey, ref: resolved.ref, mode: resolved.mode, ok });
    return ok;
  };

  if (dsManifest && dsManifest.enabled !== false && lock.tools.ds) {
    const args = ["validate", "--root", projectRoot];
    if (strict) args.push("--strict");
    if (fast) args.push("--fast");
    if (ratchet) args.push("--ratchet");
    runTool("ds", path.join("scripts", "ds-cli.mjs"), args);
  }
  if (cdsManifest && cdsManifest.enabled !== false && lock.tools.cds) {
    const args = ["validate", "--root", projectRoot];
    if (strict) args.push("--strict");
    if (fast) args.push("--fast");
    if (ratchet) args.push("--ratchet");
    runTool("cds", path.join("engine", "cds-cli.mjs"), args);
  }
  if (lock.tools.agent) {
    const agentResolved = overrides.agent || resolveToolRelease("agent", lock.tools.agent, { cacheRoot, projectRoot, localDev, strict, verifyCache });
    const driftScript = path.join(agentResolved.dir, "scripts", "check-drift.mjs");
    if (!fs.existsSync(driftScript)) {
      results.push({ tool: "agent", ref: agentResolved.ref, mode: agentResolved.mode, ok: false, error: `Missing scripts/check-drift.mjs in ${agentResolved.dir}` });
    } else {
      const driftArgs = [driftScript, "--root", projectRoot];
      if (ratchet) driftArgs.push("--ratchet");
      const r = spawnSync(process.execPath, driftArgs, { cwd: projectRoot, stdio: "inherit" });
      results.push({ tool: "agent", ref: agentResolved.ref, mode: agentResolved.mode, ok: r.status === 0 });
    }
  }
  const effectiveLock = {
    ...lock,
    tools: Object.fromEntries(
      Object.entries(lock.tools || {}).map(([k, spec]) => [
        k,
        overrides[k] ? { ...spec, ref: overrides[k].ref, commit: overrides[k].commit || spec.commit } : spec,
      ])
    ),
  };
  if (lock.tools.codeLibrary || overrides.codeLibrary) {
    const libResolved = overrides.codeLibrary || resolveToolRelease("codeLibrary", lock.tools.codeLibrary, { cacheRoot, projectRoot, localDev, strict, verifyCache });
    const pinErrors = verifyCodeLibraryPins(projectRoot, libResolved, effectiveLock);
    results.push({
      tool: "codeLibrary",
      ref: libResolved.ref,
      mode: libResolved.mode,
      ok: pinErrors.length === 0,
      error: pinErrors.join("; ") || undefined,
    });
  }

  // Advisory yanked check
  const advisories = loadAdvisories(projectRoot, cacheRoot, effectiveLock);
  const yanked = findYankedPins(effectiveLock, advisories);
  for (const y of yanked) {
    console.warn(`[rails check] WARNING: Pinned ${y.tool}@${y.ref} is YANKED (${y.reason || "security/regression"}). Fixed in: ${y.fixedIn || "latest"}`);
    if (strict) {
      results.push({ tool: y.tool, ref: y.ref, mode: "advisory", ok: false, error: `Yanked release: ${y.reason || "see advisories.json"}` });
    }
  }

  return results;
}

function collectReferencedCacheNames(projectRoot, lock) {
  const keep = new Set();
  for (const [k, v] of Object.entries(lock?.tools || {})) {
    if (v?.ref) keep.add(`${k}@${sanitizeRef(v.ref)}`);
  }
  const fleetCfg = readJsonSafe(path.join(resolveHubDir(), "fleet-roots.json"));
  const roots = Array.isArray(fleetCfg) ? fleetCfg : (Array.isArray(fleetCfg?.roots) ? fleetCfg.roots : []);
  const scanLock = (dir, depth) => {
    if (depth > 2 || !fs.existsSync(dir)) return;
    const lp = path.join(dir, "rails.lock.json");
    if (fs.existsSync(lp)) {
      const doc = readJsonSafe(lp);
      for (const [k, v] of Object.entries(doc?.tools || {})) {
        if (v?.ref) keep.add(`${k}@${sanitizeRef(v.ref)}`);
      }
    }
    if (depth >= 2) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (!e.isDirectory() || e.name.startsWith(".") || e.name === "node_modules") continue;
      scanLock(path.join(dir, e.name), depth + 1);
    }
  };
  for (const r of roots) scanLock(path.resolve(expandTilde(String(r))), 0);
  return keep;
}

function parseBlocksArgs(rawArgs) {
  const boolFlags = new Set(["json", "force", "local-dev", "verify-cache", "strict", "help"]);
  const valueFlags = new Set(["dir", "cache", "root"]);
  const flags = {};
  const positionals = [];
  for (let i = 0; i < rawArgs.length; i++) {
    const tok = rawArgs[i];
    if (tok === "-h") {
      flags.help = true;
      continue;
    }
    if (tok.startsWith("--")) {
      const eq = tok.indexOf("=");
      const key = eq >= 0 ? tok.slice(2, eq) : tok.slice(2);
      if (eq >= 0) {
        flags[key] = tok.slice(eq + 1);
      } else if (boolFlags.has(key)) {
        flags[key] = true;
      } else if (valueFlags.has(key) && rawArgs[i + 1] && !rawArgs[i + 1].startsWith("--")) {
        flags[key] = rawArgs[++i];
      } else {
        flags[key] = true;
      }
      continue;
    }
    positionals.push(tok);
  }
  const subcmd = positionals[0] || "help";
  return { subcmd, positionals: positionals.slice(1), flags };
}

function readLocalToolVersion(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return null;
  const verPath = path.join(dirPath, "VERSION");
  if (fs.existsSync(verPath)) {
    try {
      const v = fs.readFileSync(verPath, "utf8").replace(/^\uFEFF/, "").trim();
      if (v) return v.startsWith("v") ? v : `v${v}`;
    } catch {}
  }
  const pkg = readJsonSafe(path.join(dirPath, "package.json"));
  if (pkg?.version) {
    const v = String(pkg.version).trim();
    return v.startsWith("v") ? v : `v${v}`;
  }
  return null;
}

function resolveCodeLibraryForBlocks(projectRoot, lock, cacheRoot, { localDev = false, verifyCache = true } = {}) {
  const configured = lock?.tools?.codeLibrary;
  if (configured && typeof configured === "object") {
    const spec = {
      repo: DEFAULT_CODE_LIBRARY_REPO,
      ...configured,
    };
    if (spec.repo) assertTrustedSource(spec.repo, { toolKey: "codeLibrary", projectRoot });
    if (spec.localSource) {
      const exp = expandTilde(spec.localSource);
      const abs = path.isAbsolute(exp) ? path.resolve(exp) : path.resolve(projectRoot, exp);
      assertTrustedSource(abs, { toolKey: "codeLibrary", projectRoot });
    }
    if (localDev) {
      const localDir = findLocalSource("codeLibrary", spec, projectRoot);
      if (localDir) {
        assertTrustedSource(localDir, { toolKey: "codeLibrary", projectRoot });
        return {
          toolKey: "codeLibrary",
          dir: localDir,
          mode: "local-dev",
          ref: spec.ref || readLocalToolVersion(localDir) || "local-dev",
          commit: readGitHead(localDir),
        };
      }
    }
    const localMirror = findLocalSource("codeLibrary", spec, projectRoot);
    if (localMirror && !fs.existsSync(path.join(localMirror, ".git")) && fs.existsSync(path.join(localMirror, "catalog.json"))) {
      assertTrustedSource(localMirror, { toolKey: "codeLibrary", projectRoot });
      return {
        toolKey: "codeLibrary",
        dir: localMirror,
        mode: "local-dir",
        ref: spec.ref || readLocalToolVersion(localMirror) || "local",
        commit: null,
      };
    }
    if (spec.ref) {
      return resolveToolRelease("codeLibrary", spec, { cacheRoot, projectRoot, localDev, strict: false, verifyCache });
    }
    if (localMirror) {
      assertTrustedSource(localMirror, { toolKey: "codeLibrary", projectRoot });
      return {
        toolKey: "codeLibrary",
        dir: localMirror,
        mode: "local-source",
        ref: readLocalToolVersion(localMirror) || "local",
        commit: readGitHead(localMirror),
      };
    }
    return resolveToolRelease("codeLibrary", { ...spec, ref: "main" }, { cacheRoot, projectRoot, localDev, strict: false, verifyCache });
  }

  const defaultSpec = { repo: DEFAULT_CODE_LIBRARY_REPO, localSource: null, ref: "main", commit: null };
  const directSibling = path.join(path.dirname(path.resolve(projectRoot)), SIBLING_NAMES.codeLibrary);
  const localSibling = (directSibling.toLowerCase() !== path.resolve(projectRoot).toLowerCase() && fs.existsSync(directSibling))
    ? directSibling
    : findLocalSource("codeLibrary", defaultSpec, projectRoot);
  if (localSibling) {
    assertTrustedSource(localSibling, { toolKey: "codeLibrary", projectRoot });
    return {
      toolKey: "codeLibrary",
      dir: localSibling,
      mode: "local-sibling",
      ref: readLocalToolVersion(localSibling) || "local",
      commit: readGitHead(localSibling),
    };
  }
  return resolveToolRelease("codeLibrary", defaultSpec, { cacheRoot, projectRoot, localDev, strict: false, verifyCache });
}

function normalizeUiBindings(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      out.push({ dsComponent: item.trim(), role: "", required: true });
    } else if (item && typeof item === "object") {
      const dsComponent = String(item.dsComponent || item.component || item.name || item.id || "").trim();
      if (dsComponent) {
        out.push({
          dsComponent,
          role: String(item.role || item.slot || "").trim(),
          required: item.required !== false,
        });
      }
    }
  }
  return out;
}

function normalizeCatalogBlock(raw, libDir) {
  const id = String(raw?.id || "").trim();
  const dirField = raw?.dir ? String(raw.dir) : (raw?.path ? String(raw.path) : "");
  const blockDirRel = dirField
    ? (dirField.toLowerCase().endsWith(".json") ? path.posix.dirname(dirField.replace(/\\/g, "/")) : dirField.replace(/\\/g, "/"))
    : `blocks/${id}`;
  const manifestRel = raw?.manifestPath
    ? String(raw.manifestPath).replace(/\\/g, "/")
    : (raw?.manifest
      ? String(raw.manifest).replace(/\\/g, "/")
      : path.posix.join(blockDirRel, "block.manifest.json"));
  const manifestAbs = libDir ? path.resolve(libDir, manifestRel) : "";
  const manifestDoc = (manifestAbs && libDir && isSameOrInside(manifestAbs, libDir)) ? readJsonSafe(manifestAbs) : null;

  const pickArr = (...cands) => {
    for (const c of cands) {
      if (Array.isArray(c)) return c.map((s) => String(s).trim()).filter(Boolean);
    }
    return [];
  };

  const capabilities = pickArr(raw?.capabilities, manifestDoc?.capabilities);
  const stack = pickArr(raw?.stack, raw?.languages, raw?.langs, manifestDoc?.stack, manifestDoc?.languages, manifestDoc?.langs);
  const uiBindings = normalizeUiBindings(
    Array.isArray(manifestDoc?.uiBindings) && manifestDoc.uiBindings.length > 0 ? manifestDoc.uiBindings : raw?.uiBindings
  );
  const files = Array.isArray(manifestDoc?.files)
    ? manifestDoc.files
    : (Array.isArray(raw?.files) ? raw.files : []);

  return {
    id,
    name: String(manifestDoc?.name || raw?.name || id).trim(),
    version: String(manifestDoc?.version || raw?.version || "1.0.0").trim(),
    layer: String(manifestDoc?.layer || raw?.layer || "L2").trim(),
    domain: String(manifestDoc?.domain || raw?.domain || "core").trim(),
    summary: String(manifestDoc?.summary || raw?.summary || manifestDoc?.description || raw?.description || "").trim(),
    capabilities,
    stack,
    uiBindings,
    files,
    blockDirRel,
    manifestRel,
    manifestAbs,
    manifestDoc,
  };
}

function loadBlocksCatalog(libDir) {
  const catalogPath = path.join(libDir, "catalog.json");
  if (!fs.existsSync(catalogPath)) {
    throw new Error(`Missing catalog.json in codeLibrary at ${libDir}. Upgrade yokhan-code-library to a City-Blocks release.`);
  }
  const doc = readJsonSafe(catalogPath);
  const rawList = Array.isArray(doc) ? doc : (Array.isArray(doc?.blocks) ? doc.blocks : null);
  if (!rawList) {
    throw new Error(`Invalid catalog.json at ${catalogPath}: expected a "blocks" array.`);
  }
  const blocks = rawList
    .filter((b) => b && typeof b === "object" && String(b.id || "").trim())
    .map((b) => normalizeCatalogBlock(b, libDir));
  return { catalogPath, doc, blocks };
}

function truncateCell(str, maxLen) {
  const s = String(str || "");
  if (s.length <= maxLen) return s;
  return maxLen > 3 ? s.slice(0, maxLen - 3) + "..." : s.slice(0, maxLen);
}

function formatTable(headers, rows) {
  const widths = headers.map((h, idx) => Math.max(h.length, ...rows.map((r) => String(r[idx] ?? "").length)));
  const fmtRow = (cols) => cols.map((c, idx) => String(c ?? "").padEnd(widths[idx])).join("  ").trimEnd();
  return [fmtRow(headers), fmtRow(widths.map((w) => "-".repeat(w))), ...rows.map(fmtRow)].join("\n");
}

function scoreBlockSearch(block, query) {
  const qLower = String(query || "").toLowerCase().trim();
  const tokens = qLower.split(/[\s,]+/).filter(Boolean);
  if (tokens.length === 0) return 0;

  const idL = block.id.toLowerCase();
  const nameL = block.name.toLowerCase();
  const domainL = block.domain.toLowerCase();
  const summaryL = block.summary.toLowerCase();
  const capsL = block.capabilities.map((c) => c.toLowerCase());
  const stackL = block.stack.map((s) => s.toLowerCase());
  const uiL = block.uiBindings.map((u) => u.dsComponent.toLowerCase());

  let score = 0;
  if (idL === qLower) score += 100;
  else if (idL.includes(qLower)) score += 45;

  let matchedTokens = 0;
  for (const tok of tokens) {
    let tokScore = 0;
    if (idL === tok) tokScore += 60;
    else if (idL.includes(tok)) tokScore += 30;
    if (nameL.includes(tok)) tokScore += 24;
    if (capsL.some((c) => c === tok)) tokScore += 28;
    else if (capsL.some((c) => c.includes(tok))) tokScore += 18;
    if (domainL === tok) tokScore += 22;
    else if (domainL.includes(tok)) tokScore += 14;
    if (uiL.some((u) => u === tok)) tokScore += 22;
    else if (uiL.some((u) => u.includes(tok))) tokScore += 12;
    if (stackL.some((s) => s === tok)) tokScore += 16;
    else if (stackL.some((s) => s.includes(tok))) tokScore += 10;
    if (summaryL.includes(tok)) tokScore += 10;
    if (tokScore > 0) {
      matchedTokens++;
      score += tokScore;
    }
  }
  if (matchedTokens === tokens.length && tokens.length > 1) score += 25;
  return score;
}

const BINARY_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".woff", ".woff2", ".ttf", ".otf", ".wasm", ".bin", ".pdf", ".zip", ".glb"]);

function isBinaryBuffer(buf, filePath) {
  if (BINARY_EXTS.has(path.extname(filePath).toLowerCase())) return true;
  const checkLen = Math.min(buf.length, 8192);
  for (let i = 0; i < checkLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function copyFileUtf8Lf(srcAbs, dstAbs) {
  fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
  const raw = fs.readFileSync(srcAbs);
  if (isBinaryBuffer(raw, srcAbs)) {
    fs.writeFileSync(dstAbs, raw);
    return;
  }
  const text = raw.toString("utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  fs.writeFileSync(dstAbs, text, "utf8");
}

function writeJsonUtf8Lf(dstAbs, data) {
  fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
  fs.writeFileSync(dstAbs, JSON.stringify(data, null, 2).replace(/\r\n/g, "\n") + "\n", "utf8");
}

function findDsComponentContracts(projectRoot) {
  const dsManifest = readJsonSafe(path.join(projectRoot, ".agents", "ds.json"));
  const dsEnabled = Boolean(dsManifest && dsManifest.enabled !== false);
  const candidates = [];
  const declared = dsManifest?.componentContract || dsManifest?.contracts?.components;
  if (declared) {
    const abs = path.isAbsolute(declared) ? path.resolve(declared) : path.resolve(projectRoot, declared);
    if (fs.existsSync(abs)) candidates.push(abs);
  }
  const contractsDir = path.join(projectRoot, "contracts");
  if (fs.existsSync(contractsDir)) {
    let ents = [];
    try { ents = fs.readdirSync(contractsDir, { withFileTypes: true }); } catch {}
    for (const ent of ents) {
      if (ent.isFile() && /^component-contract.*\.json$/i.test(ent.name)) {
        candidates.push(path.join(contractsDir, ent.name));
      }
    }
  }
  const seen = new Set();
  const unique = [];
  for (const c of candidates) {
    const key = path.resolve(c).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(path.resolve(c));
  }
  unique.sort();
  return { dsEnabled, contractPaths: unique };
}

function extractDsContractComponents(doc) {
  const names = new Set();
  if (!doc || typeof doc !== "object") return names;
  const addName = (val) => {
    if (typeof val === "string" && val.trim()) names.add(val.trim().toLowerCase());
  };
  const collectItem = (item) => {
    if (typeof item === "string") { addName(item); return; }
    if (!item || typeof item !== "object") return;
    addName(item.id);
    addName(item.name);
    addName(item.component);
    addName(item.dsComponent);
    if (Array.isArray(item.exports)) {
      for (const ex of item.exports) addName(ex);
    }
  };
  if (Array.isArray(doc.components)) {
    for (const c of doc.components) collectItem(c);
  } else if (doc.components && typeof doc.components === "object") {
    for (const [k, v] of Object.entries(doc.components)) {
      addName(k);
      collectItem(v);
    }
  }
  if (Array.isArray(doc.lifecycle?.groups)) {
    for (const g of doc.lifecycle.groups) {
      if (Array.isArray(g?.components)) {
        for (const c of g.components) collectItem(c);
      }
    }
  }
  for (const k of ["items", "primitives", "molecules", "organisms", "atoms", "organs", "templates", "screens"]) {
    if (Array.isArray(doc[k])) {
      for (const c of doc[k]) collectItem(c);
    }
  }
  return names;
}

function evaluateUiBindings(projectRoot, uiBindings) {
  const normalized = normalizeUiBindings(uiBindings);
  const { dsEnabled, contractPaths } = findDsComponentContracts(projectRoot);
  const relContracts = contractPaths.map((p) => path.relative(projectRoot, p).replace(/\\/g, "/"));
  const declaredSet = new Set();
  for (const cp of contractPaths) {
    const doc = readJsonSafe(cp);
    for (const n of extractDsContractComponents(doc)) declaredSet.add(n);
  }
  const matched = [];
  const missing = [];
  for (const b of normalized) {
    if (declaredSet.has(b.dsComponent.toLowerCase())) matched.push(b);
    else missing.push(b);
  }
  return {
    dsEnabled,
    hasContract: contractPaths.length > 0,
    contractPaths: relContracts,
    total: normalized.length,
    matched,
    missing,
    missingRequired: missing.filter((b) => b.required !== false),
  };
}

function handleBlocksCommand(rawArgs) {
  const { subcmd, positionals, flags: bFlags } = parseBlocksArgs(rawArgs);
  if (subcmd === "help" || bFlags.help) {
    console.log("Yokhan City-Blocks CLI (rails.mjs v8.7.0)");
    console.log("Usage:");
    console.log("  node scripts/rails.mjs blocks list [--json] [--local-dev] [--cache <dir>]");
    console.log("  node scripts/rails.mjs blocks search <query> [--json] [--local-dev] [--cache <dir>]");
    console.log("  node scripts/rails.mjs blocks add <block-id> [--dir <relDir>] [--force] [--json] [--local-dev] [--cache <dir>]");
    console.log("  node scripts/rails.mjs blocks check [--strict] [--json]");
    process.exit(0);
  }

  const effectiveRoot = bFlags.root ? path.resolve(bFlags.root) : DEFAULT_ROOT;
  const lockPath = path.join(effectiveRoot, "rails.lock.json");
  const existingLock = readJsonSafe(lockPath);
  const lock = existingLock && typeof existingLock === "object"
    ? existingLock
    : { schemaVersion: 1, cacheDir: "~/.yokhan-cache", tools: {} };
  const effectiveCache = resolveCacheRoot(bFlags.cache, lock);
  const effectiveLocalDev = Boolean(bFlags["local-dev"]);
  const asJson = Boolean(bFlags.json);

  if (subcmd === "list") {
    const libRes = resolveCodeLibraryForBlocks(effectiveRoot, lock, effectiveCache, {
      localDev: effectiveLocalDev,
      verifyCache: true,
    });
    const { blocks } = loadBlocksCatalog(libRes.dir);
    const payload = {
      libraryRef: libRes.ref,
      libraryCommit: libRes.commit || null,
      libraryMode: libRes.mode,
      count: blocks.length,
      blocks: blocks.map((b) => ({
        id: b.id,
        name: b.name,
        version: b.version,
        layer: b.layer,
        domain: b.domain,
        capabilities: b.capabilities,
        stack: b.stack,
        uiBindings: b.uiBindings,
        uiBindingsCount: b.uiBindings.length,
        summary: b.summary,
      })),
    };
    if (asJson) {
      console.log(JSON.stringify(payload, null, 2));
    } else {
      console.log(`=== Yokhan City-Blocks Catalog (codeLibrary@${libRes.ref}, ${libRes.mode}) ===`);
      if (blocks.length === 0) {
        console.log("(Catalog contains 0 blocks.)");
      } else {
        const rows = blocks.map((b) => [
          b.id,
          b.version,
          b.layer,
          b.domain,
          truncateCell(b.capabilities.join(", "), 32),
          String(b.uiBindings.length),
          truncateCell(b.summary, 48),
        ]);
        console.log(formatTable(["ID", "VERSION", "LAYER", "DOMAIN", "CAPABILITIES", "UI", "SUMMARY"], rows));
        console.log(`\nTotal: ${blocks.length} block(s). Install with: node scripts/rails.mjs blocks add <id>`);
      }
    }
    process.exit(0);
  }

  if (subcmd === "search") {
    const query = positionals.join(" ").trim();
    if (!query) {
      console.error('Usage: node scripts/rails.mjs blocks search "<query>" [--json] [--local-dev] [--cache <dir>]');
      process.exit(1);
    }
    const libRes = resolveCodeLibraryForBlocks(effectiveRoot, lock, effectiveCache, {
      localDev: effectiveLocalDev,
      verifyCache: true,
    });
    const { blocks } = loadBlocksCatalog(libRes.dir);
    const ranked = blocks
      .map((b) => ({ block: b, score: scoreBlockSearch(b, query) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.block.id.localeCompare(b.block.id)));

    const payload = {
      query,
      libraryRef: libRes.ref,
      libraryCommit: libRes.commit || null,
      libraryMode: libRes.mode,
      count: ranked.length,
      results: ranked.map(({ block: b, score }) => ({
        id: b.id,
        name: b.name,
        version: b.version,
        layer: b.layer,
        domain: b.domain,
        capabilities: b.capabilities,
        stack: b.stack,
        uiBindings: b.uiBindings,
        uiBindingsCount: b.uiBindings.length,
        summary: b.summary,
        score,
        installCommand: `node scripts/rails.mjs blocks add ${b.id}`,
      })),
    };
    if (asJson) {
      console.log(JSON.stringify(payload, null, 2));
    } else {
      console.log(`=== City-Blocks Search: "${query}" (${ranked.length} match${ranked.length === 1 ? "" : "es"}, codeLibrary@${libRes.ref}) ===`);
      if (ranked.length === 0) {
        console.log(`No matching City-Blocks found for "${query}". Run "node scripts/rails.mjs blocks list" to browse all blocks.`);
      } else {
        for (const r of payload.results) {
          const uiList = r.uiBindings.length > 0 ? ` | uiBindings: ${r.uiBindings.map((u) => u.dsComponent).join(", ")}` : "";
          const capList = r.capabilities.length > 0 ? r.capabilities.join(", ") : "-";
          console.log(`- ${r.id}@${r.version} [${r.layer}/${r.domain}] (score ${r.score})`);
          if (r.summary) console.log(`  ${r.summary}`);
          console.log(`  capabilities: ${capList}${uiList}`);
          console.log(`  install: ${r.installCommand}`);
        }
      }
    }
    process.exit(0);
  }

  if (subcmd === "add") {
    const blockId = String(positionals[0] || "").trim();
    if (!blockId) {
      console.error("Usage: node scripts/rails.mjs blocks add <block-id> [--dir <relDir>] [--force] [--json] [--local-dev] [--cache <dir>]");
      process.exit(1);
    }
    const libRes = resolveCodeLibraryForBlocks(effectiveRoot, lock, effectiveCache, {
      localDev: effectiveLocalDev,
      verifyCache: true,
    });
    const { blocks } = loadBlocksCatalog(libRes.dir);
    const block = blocks.find((b) => b.id === blockId) || blocks.find((b) => b.id.toLowerCase() === blockId.toLowerCase());
    if (!block) {
      console.error(`Block "${blockId}" not found in codeLibrary@${libRes.ref} catalog. Run "node scripts/rails.mjs blocks search <query>".`);
      process.exit(1);
    }

    const rawRelDir = typeof bFlags.dir === "string" && bFlags.dir.trim() ? bFlags.dir.trim() : `blocks/${block.id}`;
    if (path.isAbsolute(rawRelDir)) {
      console.error(`Invalid --dir "${rawRelDir}": expected a relative path inside the project root.`);
      process.exit(1);
    }
    const installDirAbs = path.resolve(effectiveRoot, rawRelDir);
    if (!isSameOrInside(installDirAbs, effectiveRoot) || installDirAbs.toLowerCase() === path.resolve(effectiveRoot).toLowerCase()) {
      console.error(`SecurityError: Target --dir "${rawRelDir}" escapes project root.`);
      process.exit(1);
    }
    const installDirRel = path.relative(effectiveRoot, installDirAbs).replace(/\\/g, "/");

    if (fs.existsSync(installDirAbs) && !bFlags.force) {
      let existingEnts = [];
      try { existingEnts = fs.readdirSync(installDirAbs); } catch {}
      if (existingEnts.length > 0) {
        console.error(`Target directory "${installDirRel}" already exists and is not empty. Re-run with --force to overwrite.`);
        process.exit(1);
      }
    }

    const blockDirAbs = path.resolve(libRes.dir, block.blockDirRel);
    if (!isSameOrInside(blockDirAbs, libRes.dir)) {
      throw new Error(`SecurityError: Block "${block.id}" dir "${block.blockDirRel}" escapes codeLibrary root.`);
    }

    const fileEntries = [];
    const seenDest = new Set();
    for (const f of block.files) {
      const srcRel = typeof f === "string" ? f : String(f?.src || f?.path || "").trim();
      const destRelRaw = typeof f === "string" ? f : String(f?.dest || f?.path || f?.src || "").trim();
      if (!srcRel || !destRelRaw) continue;
      const destRel = destRelRaw.replace(/\\/g, "/").replace(/^\.\//, "");
      if (destRel === "block.manifest.json") continue;
      if (seenDest.has(destRel.toLowerCase())) continue;
      seenDest.add(destRel.toLowerCase());

      let srcAbs = path.resolve(blockDirAbs, srcRel);
      if (!fs.existsSync(srcAbs)) {
        const altAbs = path.resolve(libRes.dir, srcRel);
        if (fs.existsSync(altAbs)) srcAbs = altAbs;
      }
      if (!isSameOrInside(srcAbs, libRes.dir)) {
        throw new Error(`SecurityError: Block file "${srcRel}" escapes codeLibrary root.`);
      }
      if (!fs.existsSync(srcAbs) || !fs.statSync(srcAbs).isFile()) {
        throw new Error(`Missing source file "${srcRel}" declared by block "${block.id}" in codeLibrary@${libRes.ref}.`);
      }
      const dstAbs = path.resolve(installDirAbs, destRel);
      if (!isSameOrInside(dstAbs, installDirAbs)) {
        throw new Error(`SecurityError: Block destination file "${destRel}" escapes target directory "${installDirRel}".`);
      }
      fileEntries.push({ destRel, srcAbs, dstAbs });
    }

    fs.mkdirSync(installDirAbs, { recursive: true });
    const filesSha = {};
    for (const fe of fileEntries) {
      copyFileUtf8Lf(fe.srcAbs, fe.dstAbs);
      filesSha[fe.destRel] = sha256File(fe.dstAbs);
    }

    const manifestDstAbs = path.join(installDirAbs, "block.manifest.json");
    if (block.manifestAbs && fs.existsSync(block.manifestAbs) && isSameOrInside(block.manifestAbs, libRes.dir)) {
      copyFileUtf8Lf(block.manifestAbs, manifestDstAbs);
    } else {
      writeJsonUtf8Lf(manifestDstAbs, {
        id: block.id,
        name: block.name,
        version: block.version,
        layer: block.layer,
        domain: block.domain,
        summary: block.summary,
        capabilities: block.capabilities,
        stack: block.stack,
        files: fileEntries.map((fe) => fe.destRel),
        uiBindings: block.uiBindings,
      });
    }
    filesSha["block.manifest.json"] = sha256File(manifestDstAbs);

    const sortedFilesSha = Object.fromEntries(Object.entries(filesSha).sort(([a], [b]) => a.localeCompare(b)));
    lock.blocks = lock.blocks && typeof lock.blocks === "object" && !Array.isArray(lock.blocks) ? lock.blocks : {};
    lock.blocks[block.id] = {
      version: block.version,
      libraryRef: libRes.ref,
      libraryCommit: libRes.commit || null,
      installedDir: installDirRel,
      files: sortedFilesSha,
      uiBindings: block.uiBindings.map((u) => u.dsComponent),
    };
    writeJsonUtf8Lf(lockPath, lock);

    const uiCheck = evaluateUiBindings(effectiveRoot, block.uiBindings);
    const report = {
      ok: true,
      blockId: block.id,
      version: block.version,
      libraryRef: libRes.ref,
      libraryCommit: libRes.commit || null,
      installedDir: installDirRel,
      fileCount: Object.keys(sortedFilesSha).length,
      files: sortedFilesSha,
      uiBindings: uiCheck,
    };

    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`[rails blocks add] Installed ${block.id}@${block.version} -> ${installDirRel} (${report.fileCount} files, UTF-8 LF)`);
      console.log(`[rails blocks add] Recorded in rails.lock.json -> blocks["${block.id}"] (codeLibrary@${libRes.ref})`);
      if (block.uiBindings.length > 0) {
        if (uiCheck.hasContract) {
          console.log(`[rails blocks add] UI DS bindings (${uiCheck.contractPaths.join(", ")}):`);
          for (const m of uiCheck.matched) console.log(`  MATCHED: ${m.dsComponent}${m.role ? ` (${m.role})` : ""}`);
          for (const m of uiCheck.missing) console.log(`  NEEDS WIRING: ${m.dsComponent}${m.role ? ` (${m.role})` : ""} — not yet in component-contract`);
        } else {
          console.log(`[rails blocks add] UI DS bindings (no contracts/component-contract*.json found yet — needs wiring): ${block.uiBindings.map((u) => u.dsComponent).join(", ")}`);
        }
      }
    }
    process.exit(0);
  }

  if (subcmd === "check") {
    const installedBlocks = lock.blocks && typeof lock.blocks === "object" && !Array.isArray(lock.blocks) ? lock.blocks : {};
    const entries = Object.entries(installedBlocks);
    const errors = [];
    const warnings = [];
    const blockReports = [];

    for (const [blockId, meta] of entries) {
      const relDir = String(meta?.installedDir || `blocks/${blockId}`).replace(/\\/g, "/");
      const absDir = path.resolve(effectiveRoot, relDir);
      const missingFiles = [];
      const localOverrides = [];
      const verifiedFiles = [];

      if (!fs.existsSync(absDir)) {
        errors.push(`Block "${blockId}" installedDir missing: ${relDir}`);
      } else {
        const filesMap = meta?.files && typeof meta.files === "object" ? meta.files : {};
        for (const [relFile, expectedSha] of Object.entries(filesMap)) {
          const absFile = path.resolve(absDir, relFile);
          if (!fs.existsSync(absFile)) {
            missingFiles.push(relFile);
            errors.push(`Block "${blockId}" missing file: ${relDir}/${relFile}`);
            continue;
          }
          const actualSha = sha256File(absFile);
          if (expectedSha && actualSha !== expectedSha) {
            localOverrides.push({ file: relFile, expected: expectedSha, actual: actualSha });
            const msg = `Block "${blockId}" local override on ${relDir}/${relFile} (lock ${expectedSha.slice(0, 10)}, disk ${actualSha.slice(0, 10)})`;
            if (bFlags.strict) errors.push(msg);
            else warnings.push(msg);
          } else {
            verifiedFiles.push(relFile);
          }
        }
      }

      const manifestDoc = readJsonSafe(path.join(absDir, "block.manifest.json"));
      const uiBindings = normalizeUiBindings(
        Array.isArray(manifestDoc?.uiBindings) ? manifestDoc.uiBindings : (Array.isArray(meta?.uiBindings) ? meta.uiBindings : [])
      );
      const uiCheck = evaluateUiBindings(effectiveRoot, uiBindings);
      if (uiCheck.hasContract && uiCheck.missingRequired.length > 0) {
        errors.push(
          `Block "${blockId}" missing DS uiBinding(s) in ${uiCheck.contractPaths.join(", ")}: ${uiCheck.missingRequired.map((u) => u.dsComponent).join(", ")}`
        );
      } else if (!uiCheck.hasContract && uiCheck.dsEnabled && uiBindings.some((u) => u.required !== false)) {
        errors.push(
          `Block "${blockId}" declares DS uiBinding(s) (${uiBindings.map((u) => u.dsComponent).join(", ")}) but no contracts/component-contract*.json found`
        );
      } else if (!uiCheck.hasContract && uiBindings.length > 0) {
        warnings.push(
          `Block "${blockId}" declares uiBinding(s) (${uiBindings.map((u) => u.dsComponent).join(", ")}) — no DS component-contract found to verify`
        );
      }

      blockReports.push({
        id: blockId,
        version: meta?.version || null,
        libraryRef: meta?.libraryRef || null,
        installedDir: relDir,
        ok: fs.existsSync(absDir) && missingFiles.length === 0 && (!bFlags.strict || localOverrides.length === 0) && !(uiCheck.hasContract && uiCheck.missingRequired.length > 0) && !(!uiCheck.hasContract && uiCheck.dsEnabled && uiBindings.some((u) => u.required !== false)),
        verifiedCount: verifiedFiles.length,
        missingFiles,
        localOverrides,
        uiBindings: uiCheck,
      });
    }

    const report = { ok: errors.length === 0, count: entries.length, blocks: blockReports, warnings, errors };
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      if (entries.length === 0) {
        console.log("[rails blocks check] No installed City-Blocks recorded in rails.lock.json.");
      } else {
        console.log(`=== Yokhan City-Blocks Check (${entries.length} block${entries.length === 1 ? "" : "s"}) ===`);
        for (const br of blockReports) {
          const ovTag = br.localOverrides.length > 0 ? ` [${br.localOverrides.length} local override(s)]` : "";
          const uiTag = br.uiBindings.total > 0
            ? ` | UI: ${br.uiBindings.matched.length}/${br.uiBindings.total}${br.uiBindings.hasContract ? "" : " (no contract)"}`
            : "";
          console.log(`  ${br.id}@${br.version || "?"} (${br.installedDir}): ${br.ok ? "PASS" : "FAIL"} (${br.verifiedCount} sha-ok${ovTag}${uiTag})`);
        }
        for (const w of warnings) console.log(`  WARN: ${w}`);
        for (const e of errors) console.log(`  ERROR: ${e}`);
        console.log(report.ok ? "PASS: All installed City-Blocks verified." : "FAIL: City-Blocks check failed.");
      }
    }
    process.exit(report.ok ? 0 : 1);
  }

  console.error(`Unknown blocks subcommand "${subcmd}". Use: list | search | add | check`);
  process.exit(1);
}

const { cmd, flags } = parseArgs(process.argv.slice(2));
const projectRoot = flags.root ? path.resolve(flags.root) : DEFAULT_ROOT;

if (cmd === "help" || cmd === "--help" || cmd === "-h") {
  console.log("Yokhan Project Rails Launcher (v8.10.1)");
  console.log("Commands: status | studio | ui | code | ds | cds | blocks | assets | check | verify-live | upgrade | doctor | clean-cache | diff | baseline | sync");
  console.log("  studio [--port 4173] [--host 127.0.0.1] [--tab overview|ui|code|reviews] [--local-dev]");
  console.log("  ds <subcmd> [args...]     — run pinned ds-cli.mjs command with --root awareness");
  console.log("  cds <subcmd> [args...]    — run pinned cds-cli.mjs command with --root awareness");
  console.log("  blocks <list|search|add|check> — browse, search, install & verify yokhan-code-library City-Blocks");
  console.log("  assets <check|init|register|bump-style|queue> — audit, register & manage project media/content assets");
  console.log("  verify-live [--base-url <url>] [--url <url>] [--timeout <ms>] [--local-dev] [--json]");
  process.exit(0);
}

if (cmd === "blocks") {
  try {
    handleBlocksCommand(process.argv.slice(3));
  } catch (err) {
    console.error(`[rails blocks] ERROR: ${err.message}`);
    process.exit(1);
  }
}

const { lockPath, lock } = loadLock(projectRoot);
const cacheRoot = resolveCacheRoot(flags.cache, lock);
const localDev = Boolean(flags["local-dev"]);

try {
  if (cmd === "status") {
    const dsManifest = readJsonSafe(path.join(projectRoot, ".agents", "ds.json"));
    const cdsManifest = readJsonSafe(path.join(projectRoot, ".agents", "cds.json"));
    const reviewDirs = new Set(["reviews"]);
    if (dsManifest?.reviewsDir) reviewDirs.add(dsManifest.reviewsDir);
    if (cdsManifest?.reviewsDir) reviewDirs.add(cdsManifest.reviewsDir);
    const openBlockers = countOpenBlockers(projectRoot, reviewDirs);
    const advisories = loadAdvisories(projectRoot, cacheRoot, lock);
    const yanked = findYankedPins(lock, advisories);

    const tools = {};
    for (const [key, spec] of Object.entries(lock.tools || {})) {
      let cached = null;
      let cacheIntegrity = "missing";
      try {
        cached = getCachedRelease(key, spec, cacheRoot, { verifyIntegrity: Boolean(flags["verify-cache"]) });
        cacheIntegrity = cached ? cached.integrity : "missing";
      } catch (err) {
        cacheIntegrity = "tampered";
      }
      const local = findLocalSource(key, spec, projectRoot);
      tools[key] = {
        ref: spec.ref || null,
        pinnedCommit: spec.commit || null,
        cached: Boolean(cached),
        cachedCommit: cached?.commit || null,
        cacheDir: cached?.dir || null,
        cacheIntegrity,
        localAvailable: Boolean(local),
        yanked: yanked.find((y) => y.tool === key) || null,
      };
    }
    const report = {
      projectRoot,
      cacheRoot,
      tools,
      ds: dsManifest ? { enabled: dsManifest.enabled !== false, stack: dsManifest.stack || "generic" } : null,
      cds: cdsManifest ? { enabled: cdsManifest.enabled !== false, role: cdsManifest.role || "local-only", langs: cdsManifest.langs || [] } : null,
      openBlockers,
      yanked,
    };
    if (flags.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`=== Yokhan Rails Status (${path.basename(projectRoot)}) ===`);
      console.log(`Cache: ${cacheRoot}`);
      for (const [key, t] of Object.entries(tools)) {
        const cLabel = t.cacheIntegrity === "tampered"
          ? "TAMPERED!"
          : (t.cached ? `cached (${(t.cachedCommit || "").slice(0, 7) || "ok"}, ${t.cacheIntegrity})` : "not-cached");
        const yankTag = t.yanked ? ` [YANKED -> ${t.yanked.fixedIn || "upgrade"}]` : "";
        console.log(`  ${key.padEnd(12)} ${String(t.ref || "-").padEnd(10)} ${cLabel}${t.localAvailable ? " [local-mirror]" : ""}${yankTag}`);
      }
      console.log(`DS: ${report.ds ? `${report.ds.stack} (${report.ds.enabled ? "enabled" : "disabled"})` : "none"} | CDS: ${report.cds ? `${report.cds.role}:${report.cds.langs.join(",")} (${report.cds.enabled ? "enabled" : "disabled"})` : "none"} | Open blockers: ${openBlockers}`);
    }
    process.exit(0);
  }

  if (cmd === "studio") {
    if (!lock.tools.ds) {
      console.error(`Tool "ds" is not configured in rails.lock.json (${lockPath}). Studio requires pinned design-system-template >= v1.3.0.`);
      process.exit(1);
    }
    const dsRes = resolveToolRelease("ds", lock.tools.ds, { cacheRoot, projectRoot, localDev });
    const studioServerPath = path.join(dsRes.dir, "core-portal", "studio-server.mjs");
    if (!fs.existsSync(studioServerPath)) {
      console.error(`Pinned ds@${dsRes.ref} does not include core-portal/studio-server.mjs. Upgrade ds to v1.3.0+ with \`node scripts/rails.mjs upgrade --tool ds --to v1.3.0 --apply\`.`);
      process.exit(1);
    }
    const env = { ...process.env, YOKHAN_PORTAL_DIR: path.join(dsRes.dir, "core-portal"), YOKHAN_DS_DIR: dsRes.dir };
    if (lock.tools.cds) {
      const cdsRes = resolveToolRelease("cds", lock.tools.cds, { cacheRoot, projectRoot, localDev });
      env.YOKHAN_CDS_DIR = cdsRes.dir;
    }
    const port = String(flags.port || "4173");
    const tab = typeof flags.tab === "string" && flags.tab.trim() ? flags.tab.trim() : "overview";
    const entry = path.join(dsRes.dir, "scripts", "ds-cli.mjs");
    const args = [
      "studio",
      "--root",
      projectRoot,
      "--port",
      port,
      "--tab",
      tab,
      ...(flags.host ? ["--host", String(flags.host)] : []),
    ];
    console.log(`[rails studio] ds@${dsRes.ref} (${dsRes.mode}) -> ${entry}`);
    const r = spawnSync(process.execPath, [entry, ...args], { cwd: projectRoot, env, stdio: "inherit" });
    process.exit(r.status ?? 1);
  }

  if (cmd === "ui") {
    const dsManifest = readJsonSafe(path.join(projectRoot, ".agents", "ds.json"));
    if (!dsManifest || dsManifest.enabled === false) {
      console.error(`UI-DS is not enabled in ${projectRoot} (missing or disabled .agents/ds.json). Initialize with \`tpl.mjs setup <dir> --ui <stack>\`.`);
      process.exit(1);
    }
    const dsRes = resolveToolRelease("ds", lock.tools.ds, { cacheRoot, projectRoot, localDev });
    const env = { ...process.env, YOKHAN_PORTAL_DIR: path.join(dsRes.dir, "core-portal"), YOKHAN_DS_DIR: dsRes.dir };
    const studioServerPath = path.join(dsRes.dir, "core-portal", "studio-server.mjs");
    const customCandidates = [
      path.join(projectRoot, "scripts", "serve-core-portal.mjs"),
      path.join(projectRoot, "ui-workbench", "serve-core-portal.mjs"),
    ];
    const customPortal = customCandidates.find((p) => fs.existsSync(p));

    if (!flags["legacy-portal"] && !customPortal && fs.existsSync(studioServerPath)) {
      if (lock.tools.cds) {
        const cdsRes = resolveToolRelease("cds", lock.tools.cds, { cacheRoot, projectRoot, localDev });
        env.YOKHAN_CDS_DIR = cdsRes.dir;
      }
      const port = String(flags.port || "4173");
      const entry = path.join(dsRes.dir, "scripts", "ds-cli.mjs");
      const args = [
        "studio",
        "--root",
        projectRoot,
        "--port",
        port,
        "--tab",
        "ui",
        ...(flags.host ? ["--host", String(flags.host)] : []),
      ];
      console.log(`[rails ui] studio ds@${dsRes.ref} (${dsRes.mode}) -> ${entry}`);
      const r = spawnSync(process.execPath, [entry, ...args], { cwd: projectRoot, env, stdio: "inherit" });
      process.exit(r.status ?? 1);
    }

    const port = String(flags.port || "4179");
    const entry = customPortal || path.join(dsRes.dir, "scripts", "ds-cli.mjs");
    const args = customPortal
      ? ["--port", port, ...(flags.host ? ["--host", String(flags.host)] : [])]
      : ["portal", "--root", projectRoot, "--port", port, ...(flags.host ? ["--host", String(flags.host)] : [])];
    console.log(`[rails ui] ds@${dsRes.ref} (${dsRes.mode}) -> ${entry}`);
    const r = spawnSync(process.execPath, [entry, ...args], { cwd: projectRoot, env, stdio: "inherit" });
    process.exit(r.status ?? 1);
  }

  if (cmd === "code") {
    const cdsManifest = readJsonSafe(path.join(projectRoot, ".agents", "cds.json"));
    if (!cdsManifest || cdsManifest.enabled === false) {
      console.error(`Code-DS is not enabled in ${projectRoot} (missing or disabled .agents/cds.json). Initialize with \`tpl.mjs setup <dir> --code <langs>\`.`);
      process.exit(1);
    }
    const cdsRes = resolveToolRelease("cds", lock.tools.cds, { cacheRoot, projectRoot, localDev });
    const env = { ...process.env, YOKHAN_CDS_DIR: cdsRes.dir };
    let dsRes = null;
    if (lock.tools.ds) {
      // Fail closed when ds is pinned: never silently fall back to unpinned ~/.yokhan-agent/portal!
      dsRes = resolveToolRelease("ds", lock.tools.ds, { cacheRoot, projectRoot, localDev });
      const portalDir = path.join(dsRes.dir, "core-portal");
      if (!fs.existsSync(portalDir)) {
        throw new Error(`Pinned ds@${dsRes.ref} does not contain core-portal at ${portalDir}`);
      }
      env.YOKHAN_PORTAL_DIR = portalDir;
      env.YOKHAN_DS_DIR = dsRes.dir;
    }

    const studioServerPath = dsRes ? path.join(dsRes.dir, "core-portal", "studio-server.mjs") : "";
    if (!flags["legacy-portal"] && dsRes && fs.existsSync(studioServerPath)) {
      const port = String(flags.port || "4173");
      const entry = path.join(dsRes.dir, "scripts", "ds-cli.mjs");
      const args = [
        "studio",
        "--root",
        projectRoot,
        "--port",
        port,
        "--tab",
        "code",
        ...(flags.host ? ["--host", String(flags.host)] : []),
      ];
      console.log(`[rails code] studio ds@${dsRes.ref} + cds@${cdsRes.ref} (${dsRes.mode}) -> ${entry}`);
      const r = spawnSync(process.execPath, [entry, ...args], { cwd: projectRoot, env, stdio: "inherit" });
      process.exit(r.status ?? 1);
    }

    const port = String(flags.port || "4181");
    const entry = path.join(cdsRes.dir, "engine", "cds-cli.mjs");
    const args = ["portal", "--root", projectRoot, "--port", port, ...(flags.host ? ["--host", String(flags.host)] : [])];
    console.log(`[rails code] cds@${cdsRes.ref} (${cdsRes.mode}) -> ${entry}`);
    const r = spawnSync(process.execPath, [entry, ...args], { cwd: projectRoot, env, stdio: "inherit" });
    process.exit(r.status ?? 1);
  }

  if (cmd === "cds" || cmd === "ds") {
    const { railsFlags, forwarded, hasRootFlag } = parsePassthroughArgs(process.argv.slice(3));
    const effectiveRoot = railsFlags.root ? path.resolve(railsFlags.root) : projectRoot;
    const effectiveCache = resolveCacheRoot(railsFlags.cache || flags.cache, lock);
    const effectiveLocalDev = railsFlags.localDev || localDev;
    if (!lock.tools[cmd]) {
      console.error(`Tool "${cmd}" is not configured in rails.lock.json (${lockPath}).`);
      process.exit(1);
    }
    const toolRes = resolveToolRelease(cmd, lock.tools[cmd], {
      cacheRoot: effectiveCache,
      projectRoot: effectiveRoot,
      localDev: effectiveLocalDev,
      verifyCache: true,
    });
    const entry = cmd === "cds"
      ? path.join(toolRes.dir, "engine", "cds-cli.mjs")
      : path.join(toolRes.dir, "scripts", "ds-cli.mjs");
    if (!fs.existsSync(entry)) {
      console.error(`Missing CLI entry ${entry} in ${cmd}@${toolRes.ref}`);
      process.exit(1);
    }
    const env = { ...process.env };
    if (cmd === "cds") {
      env.YOKHAN_CDS_DIR = toolRes.dir;
      if (lock.tools.ds) {
        const dsRes = resolveToolRelease("ds", lock.tools.ds, {
          cacheRoot: effectiveCache,
          projectRoot: effectiveRoot,
          localDev: effectiveLocalDev,
        });
        const portalDir = path.join(dsRes.dir, "core-portal");
        if (fs.existsSync(portalDir)) env.YOKHAN_PORTAL_DIR = portalDir;
      }
    } else {
      env.YOKHAN_DS_DIR = toolRes.dir;
      env.YOKHAN_PORTAL_DIR = path.join(toolRes.dir, "core-portal");
    }

    const firstPos = forwarded.find((t) => !t.startsWith("-")) || "";
    const skipAutoRoot = cmd === "cds"
      ? new Set(["", "help", "test"])
      : new Set(["", "help", "test", "init", "sync"]);
    const finalArgs = [...forwarded];
    const wantsHelp = finalArgs.includes("--help") || finalArgs.includes("-h");
    if (!hasRootFlag && !wantsHelp && !skipAutoRoot.has(firstPos)) {
      finalArgs.push("--root", effectiveRoot);
    }
    const r = spawnSync(process.execPath, [entry, ...finalArgs], { cwd: effectiveRoot, env, stdio: "inherit" });
    process.exit(r.status ?? 1);
  }

  if (cmd === "assets") {
    const { railsFlags, forwarded, hasRootFlag } = parsePassthroughArgs(process.argv.slice(3));
    const effectiveRoot = railsFlags.root ? path.resolve(railsFlags.root) : projectRoot;
    const effectiveCache = resolveCacheRoot(railsFlags.cache || flags.cache, lock);
    const effectiveLocalDev = railsFlags.localDev || localDev;
    if (!lock.tools.cds) {
      console.error(
        `[rails assets] Tool "cds" is not configured in rails.lock.json (${lockPath}).\n` +
        `To use \`node scripts/rails.mjs assets <check|init|register|bump-style|queue>\`, add pinned "cds" (>= v1.6.0) via \`node ~/.yokhan-agent/scripts/tpl.mjs setup . --code auto\` or inspect \`.agents/content-manifest.json\` directly.`
      );
      process.exit(1);
    }
    const toolRes = resolveToolRelease("cds", lock.tools.cds, {
      cacheRoot: effectiveCache,
      projectRoot: effectiveRoot,
      localDev: effectiveLocalDev,
      verifyCache: true,
    });
    const entry = path.join(toolRes.dir, "engine", "cds-cli.mjs");
    if (!fs.existsSync(entry)) {
      console.error(`Missing CLI entry ${entry} in cds@${toolRes.ref}`);
      process.exit(1);
    }
    const env = { ...process.env, YOKHAN_CDS_DIR: toolRes.dir };
    const firstPos = forwarded.find((t) => !t.startsWith("-")) || "";
    const skipAutoRoot = new Set(["", "help"]);
    const finalArgs = ["assets", ...forwarded];
    const wantsHelp = forwarded.includes("--help") || forwarded.includes("-h");
    if (!hasRootFlag && !wantsHelp && !skipAutoRoot.has(firstPos)) {
      finalArgs.push("--root", effectiveRoot);
    }
    const r = spawnSync(process.execPath, [entry, ...finalArgs], { cwd: effectiveRoot, env, stdio: "inherit" });
    process.exit(r.status ?? 1);
  }

  if (cmd === "check") {
    const results = runChecks(projectRoot, lock, cacheRoot, {
      strict: Boolean(flags.strict),
      fast: Boolean(flags.fast),
      ratchet: Boolean(flags.ratchet),
      localDev,
      verifyCache: true,
    });
    const failed = results.filter((r) => !r.ok);
    for (const r of results) {
      console.log(`[rails check] ${r.tool}@${r.ref} (${r.mode}): ${r.ok ? "PASS" : "FAIL"}${r.error ? ` — ${r.error}` : ""}`);
    }
    if (results.length === 0) {
      console.log("[rails check] No enabled DS/CDS/agent checks configured.");
      process.exit(flags.strict ? 1 : 0);
    }
    process.exit(failed.length === 0 ? 0 : 1);
  }

  if (cmd === "verify-live") {
    const dsManifest = readJsonSafe(path.join(projectRoot, ".agents", "ds.json"));
    if (dsManifest && dsManifest.enabled === false) {
      console.error(`UI-DS is disabled in ${projectRoot} (.agents/ds.json).`);
      process.exit(1);
    }
    if (!lock.tools.ds) {
      console.error(`Tool "ds" is not configured in rails.lock.json (${lockPath}).`);
      process.exit(1);
    }
    const dsRes = resolveToolRelease("ds", lock.tools.ds, { cacheRoot, projectRoot, localDev, verifyCache: true });
    const entry = path.join(dsRes.dir, "scripts", "ds-cli.mjs");
    if (!fs.existsSync(entry)) {
      console.error(`Missing scripts/ds-cli.mjs in ds@${dsRes.ref} (${dsRes.dir}).`);
      process.exit(1);
    }
    const args = ["verify-live", "--root", projectRoot];
    if (typeof flags["base-url"] === "string") args.push("--base-url", flags["base-url"]);
    if (typeof flags.url === "string") args.push("--url", flags.url);
    if (flags.timeout !== undefined && flags.timeout !== true) args.push("--timeout", String(flags.timeout));
    if (flags.json) args.push("--json");
    if (!flags.json) {
      console.log(`[rails verify-live] ds@${dsRes.ref} (${dsRes.mode}) -> ${entry}`);
    }
    const r = spawnSync(process.execPath, [entry, ...args], { cwd: projectRoot, stdio: "inherit" });
    process.exit(r.status ?? 1);
  }

  if (cmd === "upgrade") {
    const backupsRoot = path.join(projectRoot, ".rails-backups");
    const latestBackupPtr = path.join(backupsRoot, "latest.json");
    const prevPath = path.join(projectRoot, ".rails-lock.prev.json");
    const prevScriptPath = path.join(projectRoot, ".rails-script.prev.mjs");

    if (flags.rollback) {
      let restoredFrom = "";
      let backupLockPath = "";
      let backupScriptPath = "";

      if (typeof flags.backup === "string" && flags.backup.trim()) {
        const namedDir = path.join(backupsRoot, path.basename(flags.backup.trim()));
        backupLockPath = path.join(namedDir, "rails.lock.json");
        backupScriptPath = path.join(namedDir, "rails.mjs");
        restoredFrom = `.rails-backups/${path.basename(namedDir)}`;
      } else if (fs.existsSync(latestBackupPtr)) {
        const ptr = readJsonSafe(latestBackupPtr);
        if (ptr?.name) {
          const latestDir = path.join(backupsRoot, path.basename(ptr.name));
          if (fs.existsSync(path.join(latestDir, "rails.lock.json"))) {
            backupLockPath = path.join(latestDir, "rails.lock.json");
            backupScriptPath = path.join(latestDir, "rails.mjs");
            restoredFrom = `.rails-backups/${path.basename(latestDir)}`;
          }
        }
      }
      if (!backupLockPath && fs.existsSync(backupsRoot)) {
        const dirs = fs.readdirSync(backupsRoot, { withFileTypes: true })
          .filter((e) => e.isDirectory() && fs.existsSync(path.join(backupsRoot, e.name, "rails.lock.json")))
          .map((e) => e.name)
          .sort();
        if (dirs.length > 0) {
          const latestName = dirs[dirs.length - 1];
          backupLockPath = path.join(backupsRoot, latestName, "rails.lock.json");
          backupScriptPath = path.join(backupsRoot, latestName, "rails.mjs");
          restoredFrom = `.rails-backups/${latestName}`;
        }
      }
      const isLegacy = !backupLockPath && fs.existsSync(prevPath);
      if (isLegacy) {
        backupLockPath = prevPath;
        backupScriptPath = prevScriptPath;
        restoredFrom = ".rails-lock.prev.json";
      }

      if (!backupLockPath || !fs.existsSync(backupLockPath)) {
        console.error(`No rails upgrade backup found in ${backupsRoot} or ${prevPath}`);
        process.exit(1);
      }

      const prevRaw = fs.readFileSync(backupLockPath, "utf8");
      JSON.parse(prevRaw);
      fs.writeFileSync(lockPath, prevRaw.endsWith("\n") ? prevRaw : prevRaw + "\n", "utf8");
      if (backupScriptPath && fs.existsSync(backupScriptPath)) {
        fs.copyFileSync(backupScriptPath, __filename);
        console.log(`[rails upgrade] Restored scripts/rails.mjs from ${restoredFrom}`);
      }
      if (isLegacy) {
        fs.rmSync(prevPath, { force: true });
        if (fs.existsSync(prevScriptPath)) fs.rmSync(prevScriptPath, { force: true });
      }
      console.log(`[rails upgrade] Rolled back rails.lock.json from ${restoredFrom}`);

      // Immediately re-verify restored lockfile with check --fast
      const verifyArgs = [__filename, "check", "--fast", "--root", projectRoot, "--cache", cacheRoot];
      if (localDev) verifyArgs.push("--local-dev");
      const vr = spawnSync(process.execPath, verifyArgs, { cwd: projectRoot, stdio: "inherit" });
      if (vr.status !== 0) {
        console.error(`[rails upgrade] Post-rollback check --fast FAILED (exit ${vr.status ?? 1}).`);
        process.exit(vr.status ?? 1);
      }
      console.log("[rails upgrade] Rollback verified (check --fast PASS).");
      process.exit(0);
    }

    const tool = String(flags.tool || "").trim();
    const toTag = String(flags.to || "").trim();
    if (!tool || !toTag || !lock.tools[tool]) {
      console.error("Usage: node scripts/rails.mjs upgrade --tool <agent|ds|cds|codeLibrary> --to <tag> [--apply] [--strict] [--force] [--with-tests] | --rollback [--backup <name>]");
      process.exit(1);
    }

    const candSpec = { ...lock.tools[tool], ref: toTag, commit: null };
    const candRes = resolveToolRelease(tool, candSpec, { cacheRoot, projectRoot, localDev: false, strict: false, verifyCache: true });
    console.log(`[rails upgrade] Materialized candidate ${tool}@${candRes.ref} (${candRes.commit?.slice(0, 7) || "?"}, mode=${candRes.mode})`);

    // Cross-tool compatibility gate across agent, ds, cds, codeLibrary
    const compatErrors = checkCrossToolCompatibility(projectRoot, lock, cacheRoot, { [tool]: candRes });
    if (compatErrors.length > 0) {
      for (const ce of compatErrors) {
        console.error(`[rails upgrade] ${flags.force ? "WARN (--force)" : "COMPATIBILITY BLOCK"}: ${ce}`);
      }
      if (!flags.force) {
        console.error(`[rails upgrade] REFUSED: Cross-tool compatibility check failed for ${tool}@${toTag}. Re-run with --force to override.`);
        process.exit(1);
      }
    }

    const results = runChecks(projectRoot, lock, cacheRoot, {
      strict: Boolean(flags.strict),
      localDev: false,
      verifyCache: true,
      overrides: { [tool]: candRes },
    });
    const failed = results.filter((r) => !r.ok);
    for (const r of results) {
      console.log(`[rails upgrade] verify ${r.tool}@${r.ref}: ${r.ok ? "PASS" : "FAIL"}${r.error ? ` — ${r.error}` : ""}`);
    }
    if (results.length === 0) {
      console.error(`[rails upgrade] REFUSED: 0 verification checks ran for ${tool}@${toTag} (fail closed).`);
      process.exit(1);
    }
    if (failed.length > 0) {
      console.error(`[rails upgrade] REFUSED: Candidate ${tool}@${toTag} failed verification. rails.lock.json unchanged.`);
      process.exit(1);
    }
    if (!flags.apply) {
      console.log(`[rails upgrade] DRY-RUN PASS: ${tool} ${lock.tools[tool].ref} -> ${toTag}. Re-run with --apply to write rails.lock.json.`);
      process.exit(0);
    }

    const oldRef = lock.tools[tool].ref;
    const isoSafeTs = new Date().toISOString().replace(/[:.]/g, "-");
    const backupName = `${isoSafeTs}-${tool}`;
    const backupDir = path.join(backupsRoot, backupName);
    fs.mkdirSync(backupDir, { recursive: true });
    fs.writeFileSync(path.join(backupDir, "rails.lock.json"), fs.readFileSync(lockPath, "utf8"), "utf8");

    let hasRailsScript = false;
    if (tool === "agent") {
      const nextRails = path.join(candRes.dir, "templates", "project-starter", "scripts", "rails.mjs");
      if (fs.existsSync(nextRails)) {
        fs.copyFileSync(__filename, path.join(backupDir, "rails.mjs"));
        fs.copyFileSync(nextRails, __filename);
        hasRailsScript = true;
        console.log(`[rails upgrade] Updated scripts/rails.mjs from agent@${toTag} (backup: .rails-backups/${backupName}/rails.mjs)`);
      }
    }
    const backupMeta = {
      name: backupName,
      tool,
      fromRef: oldRef,
      toRef: toTag,
      createdAt: new Date().toISOString(),
      hasRailsScript,
    };
    fs.writeFileSync(path.join(backupDir, "meta.json"), JSON.stringify(backupMeta, null, 2) + "\n", "utf8");
    fs.writeFileSync(latestBackupPtr, JSON.stringify(backupMeta, null, 2) + "\n", "utf8");

    lock.tools[tool].ref = toTag;
    lock.tools[tool].commit = candRes.commit || null;
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n", "utf8");
    console.log(`[rails upgrade] APPLIED: ${tool} ${oldRef} -> ${toTag} (${candRes.commit?.slice(0, 7) || "?"}). Backup: .rails-backups/${backupName}`);

    if (tool === "codeLibrary") {
      const postCheck = runChecks(projectRoot, lock, cacheRoot, {
        fast: true,
        localDev: false,
        verifyCache: true,
      });
      if (postCheck.some((r) => !r.ok)) {
        console.error("[rails upgrade] Post-apply codeLibrary check --fast FAILED.");
        process.exit(1);
      }
      if (flags["with-tests"]) {
        const testRes = runProjectFastTests(projectRoot);
        if (testRes.ran && !testRes.ok) {
          console.error(`[rails upgrade] Post-apply project tests (${testRes.cmd}) FAILED.`);
          process.exit(1);
        }
      }
    }
    process.exit(0);
  }

  if (cmd === "doctor") {
    const errors = [];
    const warnings = [];
    const gitRes = spawnSync("git", ["--version"], { encoding: "utf8", timeout: 5000 });
    const gitVersion = gitRes.status === 0 ? String(gitRes.stdout || "").trim() : null;
    if (!gitVersion) errors.push("git is not available in PATH");

    const toolChecks = {};
    for (const [k, spec] of Object.entries(lock.tools || {})) {
      const entry = { ref: spec.ref || null, commit: spec.commit || null, trusted: true, cacheIntegrity: "missing" };
      try {
        if (spec.repo) assertTrustedSource(spec.repo, { toolKey: k, projectRoot });
        if (spec.localSource) {
          const exp = expandTilde(spec.localSource);
          const abs = path.isAbsolute(exp) ? path.resolve(exp) : path.resolve(projectRoot, exp);
          assertTrustedSource(abs, { toolKey: k, projectRoot });
        }
      } catch (err) {
        entry.trusted = false;
        errors.push(err.message);
      }
      if (!spec.commit) warnings.push(`${k}@${spec.ref || "?"} has commit: null (not strict-pinned)`);
      try {
        const cached = getCachedRelease(k, spec, cacheRoot, { verifyIntegrity: true });
        entry.cacheIntegrity = cached ? cached.integrity : "missing";
      } catch (err) {
        entry.cacheIntegrity = "tampered";
        errors.push(err.message);
      }
      toolChecks[k] = entry;
    }

    const advisories = loadAdvisories(projectRoot, cacheRoot, lock);
    const yanked = findYankedPins(lock, advisories);
    for (const y of yanked) errors.push(`Yanked release pinned: ${y.tool}@${y.ref} (${y.reason || "advisory"})`);

    // Cross-tool compatibility matrix across agent, ds, cds, codeLibrary
    for (const ce of checkCrossToolCompatibility(projectRoot, lock, cacheRoot)) {
      errors.push(ce);
    }

    const report = { ok: errors.length === 0, gitVersion, cacheRoot, tools: toolChecks, yanked, warnings, errors };
    if (flags.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`=== Yokhan Rails Doctor (${path.basename(projectRoot)}) ===`);
      console.log(`Git: ${gitVersion || "MISSING"} | Cache: ${cacheRoot}`);
      for (const [k, t] of Object.entries(toolChecks)) {
        console.log(`  ${k.padEnd(12)} ${String(t.ref || "-").padEnd(10)} trusted=${t.trusted} cache=${t.cacheIntegrity}`);
      }
      for (const w of warnings) console.log(`  WARN: ${w}`);
      for (const e of errors) console.log(`  ERROR: ${e}`);
      console.log(report.ok ? "PASS: Rails doctor healthy." : "FAIL: Rails doctor found issues.");
    }
    process.exit(report.ok ? 0 : 1);
  }

  if (cmd === "clean-cache") {
    const keepReferenced = Boolean(flags["keep-referenced"]);
    const dryRun = Boolean(flags["dry-run"]);
    const keepSet = keepReferenced ? collectReferencedCacheNames(projectRoot, lock) : new Set();
    const removed = [];
    const kept = [];

    if (fs.existsSync(cacheRoot)) {
      for (const ent of fs.readdirSync(cacheRoot, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const name = ent.name;
        const full = path.join(cacheRoot, name);
        const isCacheEntry = name.includes("@") || name.startsWith(".tmp-");
        if (!isCacheEntry) continue;
        if (keepReferenced && keepSet.has(name)) {
          kept.push(name);
          continue;
        }
        if (!dryRun) {
          withCacheLock(cacheRoot, name, () => rmSyncRetry(full));
        }
        removed.push(name);
      }
    }
    const report = { cacheRoot, keepReferenced, dryRun, removed, kept };
    if (flags.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`[rails clean-cache] ${dryRun ? "(dry-run) " : ""}Removed ${removed.length} cache dir(s), kept ${kept.length}.`);
      for (const r of removed) console.log(`  - ${r}`);
    }
    process.exit(0);
  }

  if (cmd === "diff") {
    const tool = String(flags.tool || "").trim();
    const toTag = String(flags.to || "").trim();
    if (!tool || !toTag || !lock.tools[tool]) {
      console.error("Usage: node scripts/rails.mjs diff --tool <agent|ds|cds|codeLibrary> --to <tag>");
      process.exit(1);
    }
    const spec = lock.tools[tool];
    const fromRef = String(spec.ref || "").trim();
    const localMirror = findLocalSource(tool, spec, projectRoot);
    let logOut = "";
    let changelogSection = "";

    if (localMirror && fs.existsSync(path.join(localMirror, ".git")) && hasGitRef(localMirror, toTag)) {
      assertTrustedSource(localMirror, { toolKey: tool, projectRoot });
      if (fromRef && hasGitRef(localMirror, fromRef)) {
        const lr = spawnSync("git", ["log", "--oneline", `${fromRef}..${toTag}`], { cwd: localMirror, encoding: "utf8", timeout: 10000 });
        if (lr.status === 0) logOut = String(lr.stdout || "").trim();
      }
      const cl = spawnSync("git", ["show", `${toTag}:CHANGELOG.md`], { cwd: localMirror, encoding: "utf8", timeout: 10000 });
      if (cl.status === 0) {
        const cleanVer = toTag.replace(/^v/i, "");
        const raw = String(cl.stdout || "");
        const idx = raw.indexOf(`## [${cleanVer}]`);
        if (idx >= 0) {
          const rest = raw.slice(idx);
          const nextIdx = rest.indexOf("\n## [", 6);
          changelogSection = (nextIdx >= 0 ? rest.slice(0, nextIdx) : rest).trim();
        }
      }
    } else {
      const candRes = resolveToolRelease(tool, { ...spec, ref: toTag, commit: null }, { cacheRoot, projectRoot, localDev: false, verifyCache: true });
      const clPath = path.join(candRes.dir, "CHANGELOG.md");
      if (fs.existsSync(clPath)) {
        const cleanVer = toTag.replace(/^v/i, "");
        const raw = fs.readFileSync(clPath, "utf8");
        const idx = raw.indexOf(`## [${cleanVer}]`);
        changelogSection = idx >= 0 ? raw.slice(idx, raw.indexOf("\n## [", idx + 6) > 0 ? raw.indexOf("\n## [", idx + 6) : undefined).trim() : raw.slice(0, 1200).trim();
      }
    }

    console.log(`=== Rails Diff: ${tool} (${fromRef || "?"} -> ${toTag}) ===`);
    if (logOut) console.log("\nCommits:\n" + logOut);
    if (changelogSection) console.log("\nCHANGELOG:\n" + changelogSection);
    if (!logOut && !changelogSection) console.log("(No commit log or CHANGELOG.md entry found for target tag.)");
    process.exit(0);
  }

  if (cmd === "baseline") {
    if (!flags.init) {
      console.error("Usage: node scripts/rails.mjs baseline --init [--local-dev]");
      process.exit(1);
    }
    const dsManifest = readJsonSafe(path.join(projectRoot, ".agents", "ds.json"));
    const cdsManifest = readJsonSafe(path.join(projectRoot, ".agents", "cds.json"));
    let ran = 0;
    let failed = 0;
    if (dsManifest && dsManifest.enabled !== false && lock.tools.ds) {
      ran++;
      const dsRes = resolveToolRelease("ds", lock.tools.ds, { cacheRoot, projectRoot, localDev });
      const r = spawnSync(process.execPath, [path.join(dsRes.dir, "scripts", "ds-cli.mjs"), "baseline", "--init", "--root", projectRoot], { cwd: projectRoot, stdio: "inherit" });
      if (r.status !== 0) failed++;
    }
    if (cdsManifest && cdsManifest.enabled !== false && lock.tools.cds) {
      ran++;
      const cdsRes = resolveToolRelease("cds", lock.tools.cds, { cacheRoot, projectRoot, localDev });
      const r = spawnSync(process.execPath, [path.join(cdsRes.dir, "engine", "cds-cli.mjs"), "baseline", "--init", "--root", projectRoot], { cwd: projectRoot, stdio: "inherit" });
      if (r.status !== 0) failed++;
    }
    if (ran === 0) {
      console.error("[rails baseline] No enabled DS/CDS tools configured in this project.");
      process.exit(1);
    }
    process.exit(failed === 0 ? 0 : 1);
  }

  if (cmd === "sync") {
    const modeFlag = flags.rollback ? "--rollback" : (flags.apply ? "--apply" : "--preview");
    const dsManifest = readJsonSafe(path.join(projectRoot, ".agents", "ds.json"));
    const cdsManifest = readJsonSafe(path.join(projectRoot, ".agents", "cds.json"));
    let ran = 0;
    let failed = 0;
    if (dsManifest && dsManifest.enabled !== false && lock.tools.ds) {
      ran++;
      const dsRes = resolveToolRelease("ds", lock.tools.ds, { cacheRoot, projectRoot, localDev });
      const r = spawnSync(process.execPath, [path.join(dsRes.dir, "scripts", "ds-cli.mjs"), "sync", projectRoot, modeFlag], { cwd: projectRoot, stdio: "inherit" });
      if (r.status !== 0) failed++;
    }
    if (cdsManifest && cdsManifest.enabled !== false && lock.tools.cds) {
      ran++;
      const cdsRes = resolveToolRelease("cds", lock.tools.cds, { cacheRoot, projectRoot, localDev });
      const r = spawnSync(process.execPath, [path.join(cdsRes.dir, "engine", "cds-cli.mjs"), "sync", projectRoot, modeFlag], { cwd: projectRoot, stdio: "inherit" });
      if (r.status !== 0) failed++;
    }
    if (ran === 0) {
      console.log("[rails sync] No enabled DS/CDS tools configured.");
      process.exit(0);
    }
    process.exit(failed === 0 ? 0 : 1);
  }

  console.error(`Unknown rails command "${cmd}". Use: status | studio | ui | code | ds | cds | blocks | assets | check | verify-live | upgrade | doctor | clean-cache | diff | baseline | sync`);
  process.exit(1);
} catch (err) {
  console.error(`[rails ${cmd}] ERROR: ${err.message}`);
  process.exit(1);
}
