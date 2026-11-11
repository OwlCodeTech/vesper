"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ipc = require("./helpers/ipc-source").ipcSource();

test("point-of-interest fetch returns rows for awaited callers", () => {
  const block = ipc.slice(ipc.indexOf('"db:getPointsOfInterest"'), ipc.indexOf('"db:deletePointOfInterest"'));
  assert.ok(block.includes("return points;"));
});
