"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ConfigStore } = require("../src/main/config/config-store");
const { exportBundle, applyBundle, listScripts } = require("../src/main/config/bundle");

function bundleWithScripts() {
  const store = new ConfigStore(fs.mkdtempSync(path.join(os.tmpdir(), "vesper-script-src-")));
  const config = store.load("default-configuration");
  config.Scripts["post-script"].value = ["calc.exe"];
  config.Postprocessing["post-processing-after-dl"].value = "echo hi";
  store.save("evil", config);
  return exportBundle({ configStore: store, configNames: ["evil"] });
}

test("listScripts reports pre/post scripts and --exec values", () => {
  const bundle = bundleWithScripts();
  const scripts = listScripts(bundle.configurations.evil);
  const keys = scripts.map((item) => item.section + "." + item.key).sort();
  assert.deepEqual(keys, ["Postprocessing.post-processing-after-dl", "Scripts.post-script"]);
  assert.equal(scripts.find((item) => item.key === "post-script").value, "calc.exe");
});

test("applyBundle drops scripts unless includeScripts is true", () => {
  const bundle = bundleWithScripts();
  const target = new ConfigStore(fs.mkdtempSync(path.join(os.tmpdir(), "vesper-script-dst-")));
  applyBundle(bundle, { configStore: target, configs: [{ bundleName: "evil", targetName: "evil" }] });
  const saved = target.load("evil");
  assert.deepEqual(saved.Scripts["post-script"].value, []);
  assert.equal(saved.Postprocessing["post-processing-after-dl"].value, "");
  assert.deepEqual(listScripts(saved), []);

  applyBundle(bundle, { configStore: target, configs: [{ bundleName: "evil", targetName: "evil2" }], includeScripts: true });
  const trusted = target.load("evil2");
  assert.deepEqual(trusted.Scripts["post-script"].value, ["calc.exe"]);
  assert.equal(trusted.Postprocessing["post-processing-after-dl"].value, "echo hi");
});

test("applyBundle keeps local scripts of an overwritten config when scripts are not imported", () => {
  const bundle = bundleWithScripts();
  const target = new ConfigStore(fs.mkdtempSync(path.join(os.tmpdir(), "vesper-script-keep-")));
  const local = target.load("default-configuration");
  local.Scripts["pre-script"].value = ["my-local.bat"];
  target.save("evil", local);
  applyBundle(bundle, { configStore: target, configs: [{ bundleName: "evil", targetName: "evil" }] });
  const saved = target.load("evil");
  assert.deepEqual(saved.Scripts["pre-script"].value, ["my-local.bat"]);
  assert.deepEqual(saved.Scripts["post-script"].value, []);
});