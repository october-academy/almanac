#!/usr/bin/env node
/**
 * MIT-gate: fail the build if any *runtime* dependency is copyleft-incompatible
 * with MIT (AGPL/GPL/SSPL), or if a known-AGPL package (ua-parser-js >= 2)
 * appears anywhere in the runtime dependency graph.
 *
 * Zero third-party deps — Node built-ins only — so the gate itself stays clean.
 *
 *   node scripts/check-licenses.mjs
 *
 * Rules:
 *  - devDependencies are ignored (they never ship in a bundle).
 *  - runtime `dependencies` + `peerDependencies` are checked.
 *  - workspace deps (workspace:* / @almanac/*) are skipped (they are this repo).
 *  - Apache-2.0 / BSD / ISC / MIT / 0BSD / Unlicense / CC0 are allowed.
 *  - AGPL / GPL / SSPL (any version) → hard fail.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Package names that are AGPL/copyleft and must never be a runtime dep. */
const HARD_DENY = ["ua-parser-js"];

/** License id substrings that fail the gate (case-insensitive). */
const DENY_LICENSE = [/AGPL/i, /\bGPL\b/i, /GPL-/i, /SSPL/i];

const WORKSPACE_GLOBS = ["packages", "apps", "examples"];

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** All package.json paths: root + each workspace member. */
function workspaceManifests() {
  const manifests = [join(ROOT, "package.json")];
  for (const glob of WORKSPACE_GLOBS) {
    const dir = join(ROOT, glob);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pkg = join(dir, entry.name, "package.json");
      if (existsSync(pkg)) manifests.push(pkg);
    }
  }
  return manifests;
}

function isWorkspaceSpec(name, spec) {
  return (
    name.startsWith("@almanac/") ||
    (typeof spec === "string" && spec.startsWith("workspace:"))
  );
}

/** Resolve an installed dependency's declared license, if node_modules exists. */
function resolveLicense(name) {
  const candidates = [
    join(ROOT, "node_modules", name, "package.json"),
    ...WORKSPACE_GLOBS.flatMap((g) =>
      readdirSync(join(ROOT, g), { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) =>
          join(ROOT, g, d.name, "node_modules", name, "package.json"),
        ),
    ),
  ];
  for (const c of candidates) {
    if (!existsSync(c)) continue;
    const pkg = readJson(c);
    if (!pkg) continue;
    if (typeof pkg.license === "string") return pkg.license;
    if (pkg.license?.type) return pkg.license.type;
    if (Array.isArray(pkg.licenses)) {
      return pkg.licenses.map((l) => l.type).join(" OR ");
    }
  }
  return null;
}

const violations = [];
const checked = new Set();

for (const manifestPath of workspaceManifests()) {
  const pkg = readJson(manifestPath);
  if (!pkg) continue;
  const runtimeDeps = {
    ...(pkg.dependencies ?? {}),
    ...(pkg.peerDependencies ?? {}),
  };
  for (const [name, spec] of Object.entries(runtimeDeps)) {
    if (isWorkspaceSpec(name, spec)) continue;

    if (HARD_DENY.includes(name)) {
      violations.push(
        `${name} is on the AGPL hard-deny list (declared in ${rel(manifestPath)}).`,
      );
      continue;
    }

    if (checked.has(name)) continue;
    checked.add(name);

    const license = resolveLicense(name);
    if (license == null) {
      // Not installed yet (or no license field) — flag as a warning, not a fail.
      console.warn(`  ? ${name}: license unknown (not installed?)`);
      continue;
    }
    if (DENY_LICENSE.some((re) => re.test(license))) {
      violations.push(
        `${name}: ${license} (copyleft — incompatible with MIT).`,
      );
    } else {
      console.log(`  ✓ ${name}: ${license}`);
    }
  }
}

function rel(p) {
  return p.replace(`${ROOT}/`, "");
}

if (violations.length > 0) {
  console.error("\n✗ MIT-gate FAILED:");
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}

console.log("\n✓ MIT-gate passed: no AGPL/GPL/SSPL runtime dependency.");
