"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { atomicWriteFile, readJsonFile } = require("../storage/atomic-file");

const PAIRING_TTL_MS = 5 * 60 * 1000;
const APPROVED_TTL_MS = 60 * 1000;
const MAX_PENDING = 5;
const DEVICE_VERSION = 1;

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

class DeviceStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.devices = [];
    this.loaded = false;
  }

  ensureLoaded() {
    if (this.loaded) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      if (fs.existsSync(this.filePath)) {
        const parsed = readJsonFile(this.filePath, null);
        if (parsed && Array.isArray(parsed.devices)) this.devices = parsed.devices;
      }
    } catch {
      this.devices = [];
    }
    this.loaded = true;
  }

  persist() {
    atomicWriteFile(this.filePath, JSON.stringify({ version: DEVICE_VERSION, devices: this.devices }, null, 2), { encoding: "utf8" });
  }

  createDevice(name, model) {
    this.ensureLoaded();
    const token = crypto.randomBytes(32).toString("base64url");
    const now = Date.now();
    const device = {
      id: "dev_" + crypto.randomBytes(8).toString("hex"),
      name: String(name || "Unknown device").slice(0, 80),
      model: String(model || "").slice(0, 80),
      tokenHash: sha256(token),
      createdAt: now,
      lastUsedAt: now,
      revokedAt: null,
    };
    this.devices.push(device);
    this.persist();
    return { device, token };
  }

  findByToken(token) {
    this.ensureLoaded();
    if (!token) return null;
    const hash = sha256(token);
    const target = Buffer.from(hash, "hex");
    for (const device of this.devices) {
      const stored = Buffer.from(device.tokenHash || "", "hex");
      if (stored.length === target.length && crypto.timingSafeEqual(stored, target)) {
        return device.revokedAt ? null : device;
      }
    }
    return null;
  }

  touch(id) {
    this.ensureLoaded();
    const device = this.devices.find((item) => item.id === id);
    if (!device) return;
    device.lastUsedAt = Date.now();
    this.persist();
  }

  revoke(id) {
    this.ensureLoaded();
    const device = this.devices.find((item) => item.id === id);
    if (!device || device.revokedAt) return false;
    device.revokedAt = Date.now();
    this.persist();
    return true;
  }

  list() {
    this.ensureLoaded();
    return this.devices.filter((item) => !item.revokedAt).map(({ tokenHash, ...rest }) => rest);
  }
}

class PairingService {
  constructor(options = {}) {
    this.pending = new Map();
    this.listeners = [];
    this.deviceStore = options.deviceStore;
    this.maxPending = options.maxPending || MAX_PENDING;
    this.timer = null;
  }

  code() {
    return String(crypto.randomBytes(4).readUInt32BE(0) % 1000000).padStart(6, "0");
  }

  start(deviceName, deviceModel, details = {}) {
    this.purgeExpired();
    if (this.pending.size >= this.maxPending) throw new Error("Too many pending pairings — try again shortly");
    const pairingId = crypto.randomBytes(12).toString("base64url");
    const now = Date.now();
    const record = {
      pairingId,
      code: this.code(),
      deviceName: String(deviceName || "Unknown device").slice(0, 80),
      deviceModel: String(deviceModel || "").slice(0, 80),
      remoteAddress: String(details.remoteAddress || "").slice(0, 64),
      createdAt: now,
      expiresAt: now + PAIRING_TTL_MS,
      status: "pending",
    };
    this.pending.set(pairingId, record);
    this.ensureTimer();
    this.notify();
    return record;
  }

  findByCode(code) {
    this.purgeExpired();
    const record = [...this.pending.values()].find((item) => item.status === "pending" && item.code === code);
    if (!record) return null;
    const { issuedToken, ...rest } = record;
    return rest;
  }

  poll(pairingId) {
    this.purgeExpired();
    const record = this.pending.get(pairingId);
    if (!record) throw new Error("Unknown or expired pairing");
    if (record.status === "approved" && record.issuedToken) {
      const result = { ...record };
      this.pending.delete(pairingId);
      this.notify();
      return result;
    }
    return record;
  }

  approveByCode(code) {
    this.purgeExpired();
    const record = [...this.pending.values()].find((item) => item.status === "pending" && item.code === code);
    if (!record) throw new Error("No matching pending pairing");
    const { device, token } = this.deviceStore.createDevice(record.deviceName, record.deviceModel);
    record.status = "approved";
    record.issuedToken = token;
    record.issuedDeviceId = device.id;
    // 已批准记录需保留到手机完成轮询；避免手机稍晚请求就报告过期。
    record.expiresAt = Date.now() + Math.max(APPROVED_TTL_MS, PAIRING_TTL_MS);
    this.notify();
    return { deviceId: device.id };
  }

  rejectByCode(code) {
    const record = [...this.pending.values()].find((item) => item.status === "pending" && item.code === code);
    if (!record) return false;
    record.status = "rejected";
    record.expiresAt = Date.now() + 5000;
    this.notify();
    return true;
  }

  listPending() {
    this.purgeExpired();
    return [...this.pending.values()]
      .filter((item) => item.status === "pending")
      .map(({ issuedToken, ...rest }) => rest);
  }

  addListener(listener) { this.listeners.push(listener); }
  notify() {
    const pending = this.listPending();
    for (const listener of this.listeners) {
      try { listener(pending); } catch {}
    }
  }

  purgeExpired() {
    const now = Date.now();
    for (const [key, record] of this.pending) {
      if (record.expiresAt <= now) this.pending.delete(key);
    }
  }

  ensureTimer() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      const before = this.pending.size;
      this.purgeExpired();
      if (this.pending.size === 0 && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
      if (before !== this.pending.size) this.notify();
    }, 30000);
    if (this.timer.unref) this.timer.unref();
  }

  clear() {
    this.pending.clear();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.notify();
  }
}

module.exports = { DeviceStore, PairingService, PAIRING_TTL_MS, APPROVED_TTL_MS, MAX_PENDING, sha256 };
