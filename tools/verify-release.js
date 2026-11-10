#!/usr/bin/env node
"use strict";

// 发布前统一门槛：测试、域名审计、打包内容、正式产物校验。
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const APP = path.join(ROOT, "app");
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
  const root = path.join(APP, "dist", "win-unpacked", "resources", "app");
  if (!fs.existsSync(root)) throw new Error("packaged app directory is missing: " + root);
  const required = [
    "src/main/network-guard.js",
    "src/main/thumbnail-service.js",
    "src/main/download-history.js",
    "src/renderer/app.js",
    "src/renderer/index.html",
    "src/docs/changelog.html",
  ];
  const missing = required.filter((item) => !fs.existsSync(path.join(root, item)));
  if (missing.length) throw new Error("missing packaged files: " + missing.join(", "));
  const forbiddenPaths = [
    "src/renderer-original",
    "src/preload-original",
    "src/main/license.js",
    "src/main/license-window.js",
  ];
  const present = forbiddenPaths.filter((item) => fs.existsSync(path.join(root, item)));
  if (present.length) throw new Error("forbidden packaged paths: " + present.join(", "));
  const files = walk(root);
  const backups = files.filter((file) => /bak/i.test(path.basename(file)));
  if (backups.length) throw new Error("backup files packaged: " + backups.map((file) => path.relative(root, file)).join(", "));
  const forbiddenTokens = ["requiresPremium", "requiresPatron", "requiresTrial", "isPremium", "license:activate", "license:get"];
  const findings = [];
  for (const file of files) {
    if (!/\.(js|mjs|cjs|json|html|css|sql|md|txt)$/i.test(file)) continue;
    const text = fs.readFileSync(file, "utf8");
    for (const token of forbiddenTokens) if (text.includes(token)) findings.push({ file: path.relative(root, file), token });
  }
  if (findings.length) throw new Error("paid gating tokens in package: " + JSON.stringify(findings));
  return { files: files.length, required: required.length, findings: 0 };
});

const sourceCurrent = check("packaged-source-current", () => {
  const srcRoot = path.join(APP, "src");
  const pkgRoot = path.join(APP, "dist", "win-unpacked", "resources", "app", "src");
  if (!fs.existsSync(pkgRoot)) throw new Error("packaged src directory is missing");
  const files = walk(srcRoot).filter((file) => !/bak/i.test(path.basename(file)));
  const mismatches = [];
  for (const file of files) {
    const relative = path.relative(srcRoot, file);
    const target = path.join(pkgRoot, relative);
    if (!fs.existsSync(target)) mismatches.push(relative + " missing");
    else if (sha256File(file) !== sha256File(target)) mismatches.push(relative + " differs");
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
  const delivery = JSON.parse(fs.readFileSync(path.join(ROOT, "DELIVERY-CHECK.json"), "utf8"));
  const expected = delivery.artifact || {};
  if (delivery.ok !== true) throw new Error("DELIVERY-CHECK.json is not marked ok");
  if (!tests || delivery.tests?.total !== tests.total) throw new Error("DELIVERY-CHECK test count does not match the live run");
  if (!hostScan || delivery.domainAudit?.filesScanned !== hostScan.files) throw new Error("DELIVERY-CHECK host scan count does not match the live run");
  if (delivery.domainAudit?.findings !== 0) throw new Error("DELIVERY-CHECK records domain findings");
  const latest = path.join(APP, "Vesper-0.1.0-Portable-latest.exe");
  const dist = path.join(APP, "dist", "Vesper-0.1.0-Portable.exe");
  if (!fs.existsSync(latest) || !fs.existsSync(dist)) throw new Error("portable artifact is missing");
  const latestSize = fs.statSync(latest).size;
  const latestHash = sha256File(latest);
  if (expected.sizeBytes && latestSize !== expected.sizeBytes) throw new Error("size mismatch: " + latestSize + " != " + expected.sizeBytes);
  if (expected.sha256 && latestHash.toLowerCase() !== String(expected.sha256).toLowerCase()) throw new Error("sha256 mismatch: " + latestHash + " != " + expected.sha256);
  const distHash = sha256File(dist);
  if (distHash !== latestHash) throw new Error("dist copy and latest copy differ");
  return { path: "app/Vesper-0.1.0-Portable-latest.exe", sizeBytes: latestSize, sha256: latestHash };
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
