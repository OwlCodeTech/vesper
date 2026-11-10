"use strict";

const { backupDatabase, stageRestore } = require("./backup");

const PROGRESS_THROTTLE_MS = 200;

class BackupService {
  constructor(database, options = {}) {
    this.database = database;
    this.isBusy = options.isBusy || (() => false);
    this.inFlight = false;
    this.emitProgress = options.emitProgress || (() => {});
    this.chooseSave = options.chooseSave || null;
    this.chooseOpen = options.chooseOpen || null;
    this.lastEmit = 0;
  }

  throttledEmit(state) {
    const now = Date.now();
    if (this.lastEmit === 0) { this.lastEmit = now; this.emitProgress(state); return; }
    if (!state.done && now - this.lastEmit < PROGRESS_THROTTLE_MS) return;
    this.lastEmit = now;
    this.emitProgress(state);
  }

  info() {
    const dbPath = this.database.getDatabaseFilePath();
    let sizeBytes = 0;
    for (const candidate of [dbPath, dbPath + "-wal"]) {
      try { sizeBytes += require("fs").statSync(candidate).size; } catch {}
    }
    return { dbPath, fileName: this.database.getDatabaseFileName(), sizeBytes, busy: this.inFlight || this.isBusy() };
  }

  async backup(targetPath) {
    if (this.inFlight) return { error: "A backup or restore is already in progress." };
    if (this.isBusy()) return { error: "Backups are unavailable while downloads are in progress." };
    if (!targetPath && this.chooseSave) {
      const chosen = await this.chooseSave({
        title: "Back Up Database",
        defaultPath: "Vesper_Library_Backup_" + new Date().toISOString().slice(0, 10) + ".db.gz",
        filters: [{ name: "Vesper Database Backup", extensions: ["db.gz", "gz"] }],
      });
      if (!chosen || chosen.canceled || !chosen.filePath) return { canceled: true };
      targetPath = chosen.filePath;
    }
    if (!targetPath) return { error: "A backup destination is required." };
    this.inFlight = true;
    try { return await backupDatabase(this.database, targetPath, { onProgress: (state) => this.throttledEmit(state) }); } finally { this.inFlight = false; }
  }

  async restore(sourcePath) {
    if (this.inFlight) return { error: "A backup or restore is already in progress." };
    if (this.isBusy()) return { error: "Restore is unavailable while downloads are in progress." };
    if (!sourcePath && this.chooseOpen) {
      const chosen = await this.chooseOpen({
        title: "Restore Database",
        properties: ["openFile"],
        filters: [{ name: "Vesper Database Backup", extensions: ["gz", "db"] }, { name: "All Files", extensions: ["*"] }],
      });
      if (!chosen || chosen.canceled || !chosen.filePaths?.length) return { canceled: true };
      sourcePath = chosen.filePaths[0];
    }
    if (!sourcePath) return { error: "A backup file is required." };
    this.inFlight = true;
    const dbPath = this.database.getDatabaseFilePath();
    const safetyCopy = dbPath + ".pre-restore";
    try {
      const staged = await stageRestore(this.database, sourcePath, { onProgress: (state) => this.throttledEmit(state) });
      if (staged.error) return staged;
      const fs = require("fs");
      // 覆盖前保留当前库；替换后重新打开，失败时自动回滚，避免留下不可用的媒体库。
      try { fs.copyFileSync(dbPath, safetyCopy); } catch {}
      let replaced = false;
      try {
        this.database.close();
        fs.copyFileSync(staged.staged, dbPath);
        replaced = true;
        this.database.open();
        return { ok: true };
      } catch (error) {
        if (replaced) {
          try { fs.copyFileSync(safetyCopy, dbPath); } catch {}
          try { this.database.open(); } catch {}
        }
        return { error: "Restore failed and the previous library was kept: " + (error.message || error) };
      } finally {
        try { if (fs.existsSync(staged.staged)) fs.unlinkSync(staged.staged); } catch {}
        try { if (fs.existsSync(safetyCopy)) fs.unlinkSync(safetyCopy); } catch {}
      }
    } finally { this.inFlight = false; }
  }
}

module.exports = { BackupService };
