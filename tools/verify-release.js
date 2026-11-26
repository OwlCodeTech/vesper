#!/usr/bin/env node
"use strict";

// 发布前统一门槛：测试、域名审计、打包内容、正式产物校验。
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const APP = path.join(ROOT, "app");
const { version, build } = require(path.join(APP, "package.json"));
const asar = require(require.resolve("@electron/asar", { paths: [APP] }));
const dist = path.join(APP, "dist");
const archive = path.join(dist, "win-unpacked", "resources", "app.asar");
const checks = [];

function check(name, fn) {
  const started = Date.now();
  try {
    const detail = fn();
    checks.push({ name, ok: true, detail, ms: Date.now() - started });
    return detail;
  } catch (error) {
    checks.push({ name, ok: false, error: error.message, ms: Date.now() - started });
    return null;
  }
}

function runNode(args, cwd = APP) {
  const result = spawnSync(process.execPath, args, { cwd, encoding: "utf8", timeout: 10 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const output = ((result.stdout || "") + "\n" + (result.stderr || "")).trim();
    throw new Error(output || "command failed with exit code " + result.status);
  }
  return (result.stdout || "") + (result.stderr || "");
}

function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const testFiles = fs.readdirSync(path.join(APP, "tests")).filter((name) => name.endsWith(".test.js")).sort();
const tests = check("automated-tests", () => {
  const output = runNode(["--test", "--test-force-exit", ...testFiles.map((name) => "tests/" + name)], APP);
  const total = Number((output.match(/^# tests (\d+)$/m) || [])[1] || 0);
  const pass = Number((output.match(/^# pass (\d+)$/m) || [])[1] || 0);
  const fail = Number((output.match(/^# fail (\d+)$/m) || [])[1] || 0);
  if (!total || fail !== 0 || pass !== total) throw new Error("tests failed: total=" + total + " pass=" + pass + " fail=" + fail);
  return { files: testFiles.length, total, pass, fail };
});

const hostScan = check("original-host-scan", () => {
  const output = runNode([path.join("tools", "check-no-original-hosts.js")], ROOT);
  const files = Number((output.match(/No original-author hosts in (\d+) shipped source files/) || [])[1] || 0);
  if (!files) throw new Error("host scan did not report a file count: " + output.trim());
  return { files, findings: 0 };
});

const packaged = check("packaged-content", () => {
  if (!fs.existsSync(archive)) throw new Error("packaged ASAR is missing: " + archive);
  const entries = asar.listPackage(archive).map((entry) => entry.slice(1));
  const paths = new Set(entries);
  const required = [
    "src/main/platform/network-guard.js",
    "src/main/library/thumbnail-service.js",
    "src/main/download/download-history.js",
    "src/renderer/app.js",
    "src/renderer/index.html",
    "src/docs/changelog.html",
  ].map((item) => path.normalize(item));
  const missing = required.filter((item) => !paths.has(item));
  if (missing.length) throw new Error("missing packaged files: " + missing.join(", "));
  const forbiddenPaths = [
    "src/renderer-original",
    "src/preload-original",
    "src/main/license.js",
    "src/main/license-window.js",
  ].map((item) => path.normalize(item));
  const present = forbiddenPaths.filter((item) => paths.has(item));
  if (present.length) throw new Error("forbidden packaged paths: " + present.join(", "));
  const files = entries.filter((entry) => typeof asar.statFile(archive, entry).size === "number");
  const backups = files.filter((file) => /bak/i.test(path.basename(file)));
  if (backups.length) throw new Error("backup files packaged: " + backups.join(", "));
  const electronNative = path.join("native", "electron", "better_sqlite3.node");
  if (!paths.has(electronNative)) throw new Error("Electron SQLite binary is missing");
  const nativeFiles = files.filter((file) => file.startsWith("native" + path.sep) || file.endsWith(".node"));
  for (const file of nativeFiles) {
    if (!asar.statFile(archive, file).unpacked || !fs.existsSync(path.join(archive + ".unpacked", file))) {
      throw new Error("native file was not unpacked: " + file);
    }
  }
  const forbiddenTokens = ["requiresPremium", "requiresPatron", "requiresTrial", "isPremium", "license:activate", "license:get"];
  const findings = [];
  for (const file of files) {
    if (!/\.(js|mjs|cjs|json|html|css|sql|md|txt)$/i.test(file)) continue;
    const text = asar.extractFile(archive, file).toString("utf8");
    for (const token of forbiddenTokens) if (text.includes(token)) findings.push({ file, token });
  }
  if (findings.length) throw new Error("paid gating tokens in package: " + JSON.stringify(findings));
  return { files: files.length, required: required.length, nativeUnpacked: nativeFiles.length, findings: 0 };
});

const sourceCurrent = check("packaged-source-current", () => {
  const srcRoot = path.join(APP, "src");
  const files = walk(srcRoot).filter((file) => !/bak/i.test(path.basename(file)));
  const mismatches = [];
  for (const file of files) {
    const relative = path.relative(srcRoot, file);
    let contents;
    try { contents = asar.extractFile(archive, path.join("src", relative)); } catch {
      mismatches.push(relative + " missing");
      continue;
    }
    if (!fs.readFileSync(file).equals(contents)) mismatches.push(relative + " differs");
  }
  if (mismatches.length) throw new Error("packaged source is stale: " + mismatches.slice(0, 8).join(", "));
  return { files: files.length };
});

const packagedSmoke = check("packaged-runtime-smoke", () => {
  runNode([path.join("tools", "verify-packaged-smoke.js")], ROOT);
  const reportPath = path.join(ROOT, "reports", "packaged-smoke.json");
  let report;
  try { report = JSON.parse(fs.readFileSync(reportPath, "utf8")); } catch (error) { throw new Error("packaged smoke report is unreadable: " + error.message); }
  if (!report.ok) throw new Error("packaged runtime checks failed: " + JSON.stringify(report.checks?.filter((item) => !item.ok)));
  return { checks: report.checks.length, durationMs: report.durationMs, report: path.relative(ROOT, reportPath) };
});

const artifact = check("artifact-integrity", () => {
  const readArtifact = (target) => {
    const executable = path.join(dist, build[target].artifactName.replace("${version}", version));
    if (!fs.existsSync(executable)) throw new Error(target + " artifact is missing: " + executable);
    const fd = fs.openSync(executable, "r");
    try {
      const header = Buffer.alloc(2);
      if (fs.readSync(fd, header, 0, header.length, 0) !== header.length || header.toString() !== "MZ") {
        throw new Error(target + " artifact is not a Windows executable");
      }
    } finally {
      fs.closeSync(fd);
    }
    return { path: path.relative(ROOT, executable), sizeBytes: fs.statSync(executable).size, sha256: sha256File(executable) };
  };
  const portable = readArtifact("portable");
  const installer = readArtifact("nsis");
  if (portable.sha256 === installer.sha256) throw new Error("installer and portable artifacts are identical");
  return { version, portable, installer };
});

const ok = checks.every((item) => item.ok);
const report = {
  generatedAt: new Date().toISOString(),
  ok,
  tests: tests || null,
  hostScan: hostScan || null,
  packaged: packaged || null,
  packagedSource: sourceCurrent || null,
  packagedSmoke: packagedSmoke || null,
  artifact: artifact || null,
  checks,
};
fs.mkdirSync(path.join(ROOT, "reports"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "reports", "release-verify.json"), JSON.stringify(report, null, 2) + "\n");

for (const item of checks) {
  console.log((item.ok ? "[ok] " : "[FAIL] ") + item.name + (item.ok ? " " + JSON.stringify(item.detail) : " -> " + item.error));
}
console.log(ok ? "Release verification passed." : "Release verification failed.");
process.exitCode = ok ? 0 : 1;
