"use strict";

const crypto = require("crypto");
const path = require("path");
const { EventEmitter } = require("events");

// 进度事件的最小间隔：yt-dlp 每秒可能输出很多行，界面每秒最多刷新 4 次就够了。
const PROGRESS_INTERVAL_MS = 250;

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

class DownloadTask extends EventEmitter {
  constructor(options) {
    super();
    this.url = options.url;
    this.arguments = options.arguments || [];
    this.metadataArguments = options.metadataArguments || [];
    this.configuration = options.configuration || "default-configuration";
    this.prescript = options.prescript || [];
    this.postscript = options.postscript || [];
    this.executor = options.executor;
    this.metadataExecutor = options.metadataExecutor || null;
    this.onComplete = options.onComplete || null;
    this.id = options.id || crypto.randomUUID();
    this.hash = sha256(this.url);
    this.state = "ready";
    this.subState = "downloading_video";
    this.activeError = null;
    this.log = [];
    this.lastSeenUrl = "";
    this.playlistItems = [];
    this.metadata = { id: this.id, title: "", filename: "", thumbnail: "", url: this.url, direct_url: this.url, is_cleared: false };
    this.status = { current_download: 0, total_downloads: 1, percent_complete: 0, speed: "~", eta: "~", total: "~", filename: "" };
    this.pid = null;
    this.process = null;
    this._lastProgressAt = 0;
    this._progressTimer = null;
  }

  emit(event, ...args) {
    // 状态切换时丢弃尚未发出的进度，避免任务结束后又推送一条旧进度。
    if (event === "change") this._clearPendingProgress();
    return super.emit(event, ...args);
  }

  _clearPendingProgress() {
    if (this._progressTimer) clearTimeout(this._progressTimer);
    this._progressTimer = null;
  }

  // 下载输出解析到新进度时调用；按 PROGRESS_INTERVAL_MS 节流，最后一次进度不会丢。
  emitProgress() {
    const wait = PROGRESS_INTERVAL_MS - (Date.now() - this._lastProgressAt);
    if (wait <= 0) {
      this._clearPendingProgress();
      this._lastProgressAt = Date.now();
      super.emit("progress", this);
      return;
    }
    if (this._progressTimer) return;
    this._progressTimer = setTimeout(() => {
      this._progressTimer = null;
      if (this.state !== "downloading") return;
      this._lastProgressAt = Date.now();
      super.emit("progress", this);
    }, wait);
    if (this._progressTimer.unref) this._progressTimer.unref();
  }

  // 进度推送只带界面需要的字段，不带日志。
  getProgressState() {
    return { metadata: { id: this.metadata.id }, hash: this.hash, state: this.state, status: { ...this.status } };
  }

  appendLog(message) {
    this.log.push(String(message));
    this.emit("log", String(message));
  }

  getState() {
    return {
      metadata: { ...this.metadata },
      sub_state: this.subState,
      hash: this.hash,
      file_count: this.metadata.filename ? 1 : 0,
      playlist_items: [...this.playlistItems],
      status: { ...this.status },
      state: this.state,
      error_code: this.errorCode || "",
      error_message: this.activeError ? String(this.activeError.message || this.activeError) : "",
      log: [...this.log],
    };
  }

  async executeCustom(command) {
    if (!Array.isArray(command) || command.length === 0) return;
    return this.executor.runCustom(command[0], command.slice(1), this);
  }

  async start() {
    try {
      this.appendLog("Download Hash: " + this.hash);
      this.emit("download", this);
      if (this.prescript.length) {
        const substitute = (value) => String(value).replaceAll("$url", this.url);
        const program = substitute(this.prescript[0]);
        const args = this.prescript.slice(1).map(substitute);
        try {
          await this.executeCustom([program, ...args]);
        } catch (error) {
          this.appendLog("Pre-script failed. Aborting...");
          throw error;
        }
      }
      if (this.state === "paused") throw new Error("Download is paused. Please resume the download to continue.");
      if (this.state === "canceled") throw new Error("Download has been canceled. Please restart the download to continue.");
      if (this.metadataExecutor && (!this.metadata.title || !this.metadata.thumbnail || !this.metadata.filename)) {
        this.state = "preprocessing";
        this.emit("change", this);
        try {
          const metadata = await this.metadataExecutor.load(this);
          if (metadata) this.metadata = { ...this.metadata, ...metadata };
        } catch (error) {
          this.appendLog("[Metadata] Failed to load metadata: " + error.message);
        }
      }
      if (!this.metadata.title) this.metadata.title = "Unknown";
      if (this.state === "paused") throw new Error("Download is paused. Please resume the download to continue.");
      if (this.state === "canceled") throw new Error("Download has been canceled. Please restart the download to continue.");
      this.state = "downloading";
      this.emit("change", this);
      this.process = await this.executor.start(this);
      const result = await this.process.done;
      // 暂停或取消会结束进程并让 done 正常返回，此时不能把任务改成完成。
      if (this.state === "paused" || this.state === "canceled") return;
      this.metadata = { ...this.metadata, ...(result?.metadata || {}) };
      this.status = { ...this.status, ...(result?.status || {}), percent_complete: 100 };
      if (result?.error) throw result.error;
      this.state = "complete";
      if (this.onComplete) {
        try {
          this.importResult = await this.onComplete(this);
        } catch (error) {
          this.appendLog("[Library] Failed to persist library item: " + error.message);
        }
      }
      this.emit("complete", this);
      this.appendLog("Download complete");
    } catch (error) {
      if (this.state !== "paused" && this.state !== "canceled") {
        this.activeError = error;
        this.errorCode = error?.errorCode || "";
        this.state = "error";
        this.appendLog(error.message);
        if (this.listenerCount("error") > 0) this.emit("error", error, this);
      }
    } finally {
      // 后置脚本只在下载真正结束（完成或失败）时执行；暂停、取消时文件尚未完成，不执行。
      if (this.postscript.length && (this.state === "complete" || this.state === "error")) {
        const outputDirectory = this.metadata.filename ? path.dirname(this.metadata.filename) : "";
        const values = {
          "$url": this.url,
          "$filename": this.metadata.filename,
          "$title": this.metadata.title,
          "$output_directory": outputDirectory,
          "$error": this.activeError ? this.activeError.message : "",
        };
        const substitute = (value) => {
          let result = String(value);
          for (const [key, replacement] of Object.entries(values)) result = result.replaceAll(key, String(replacement ?? ""));
          return result;
        };
        const program = substitute(this.postscript[0] || "");
        const args = this.postscript.slice(1).map(substitute);
        await this.executeCustom([program, ...args]).catch((error) => this.appendLog("Post-script failed: " + error.message));
      }
      this.emit("change", this);
    }
  }

  pause() {
    if (this.process?.kill) this.process.kill("SIGINT");
    this.state = "paused";
    this.appendLog("Download paused by user");
    this.emit("pause", this);
    this.emit("change", this);
  }

  cancel() {
    if (this.process?.kill) this.process.kill("SIGTERM");
    this.state = "canceled";
    this.appendLog("Download canceled by user");
    this.emit("cancel", this);
    this.emit("change", this);
  }

  pushVerboseArgument() {
    if (this.arguments.includes("--verbose")) {
      this.appendLog("Verbose mode is already enabled.");
      return;
    }
    this.arguments.push("--verbose");
    this.appendLog("Added --verbose argument to yt-dlp command line arguments for more detailed output.");
  }

  setArgumentOverride(argument, value, includeInMetadata = false) {
    this._removeArgumentPair(this.arguments, argument);
    this._removeArgumentPair(this.metadataArguments, argument);
    this.arguments.push(argument, value);
    if (includeInMetadata) this.metadataArguments.push(argument, value);
    this.appendLog("Overriding configured " + argument + " with " + argument + " " + value);
  }

  _removeArgumentPair(list, argument) {
    for (let index = list.length - 2; index >= 0; index--) {
      if (list[index] === argument) { list.splice(index, 2); return; }
    }
  }

  restart() {
    this.state = "ready";
    this.activeError = null;
    this.errorCode = "";
    this.appendLog("Restarting download for " + this.url);
    this.emit("change", this);
  }

  clear() {
    this.metadata.is_cleared = true;
    this.emit("change", this);
  }
}

class DownloadQueue extends EventEmitter {
  constructor(options = {}) {
    super();
    // 让事件转发器可以监听 task-added，而不必改写 addDownload。
    this.emitsTaskAdded = true;
    this.downloadQueue = [];
    this.maxConcurrentDownloads = options.maxConcurrentDownloads ?? 3;
    // 默认在入队和任务结束时立即调度；定时器只作兜底。
    this.autoSchedule = options.autoSchedule ?? true;
    this.scheduled = null;
    this.taskDefaults = {};
    this.clearFromQueueOnComplete = options.clearFromQueueOnComplete ?? false;
    this.intervalMs = options.intervalMs ?? 1000;
    this.onTick = options.onTick || null;
    this.primaryWindow = options.primaryWindow || null;
    this.notify = options.notify || (() => {});
    this.setProgressBar = options.setProgressBar || null;
    this.startSleepBlocker = options.startSleepBlocker || (() => {});
    this.stopSleepBlocker = options.stopSleepBlocker || (() => {});
    this.historyStore = options.historyStore || null;
    this.completeNotified = false;
    this.sleepBlockerActive = false;
    this.timer = null;
    this.startManager();
  }

  // 新任务缺少执行器或完成回调时使用的默认值（由程序启动时设置）。
  setTaskDefaults(defaults = {}) {
    this.taskDefaults = { ...this.taskDefaults, ...defaults };
  }

  scheduleProcess() {
    if (!this.autoSchedule || this.scheduled || !this.timer) return;
    this.scheduled = setImmediate(() => {
      this.scheduled = null;
      this.process();
    });
    if (this.scheduled.unref) this.scheduled.unref();
  }

  setPrimaryWindow(window) {
    this.primaryWindow = window;
  }

  setMaxConcurrentDownloads(value) {
    const next = Number(value);
    if (Number.isFinite(next) && next > 0) this.maxConcurrentDownloads = next;
  }

  setClearFromQueueOnComplete(enabled) {
    this.clearFromQueueOnComplete = Boolean(enabled);
  }

  beginSleepBlocker() {
    if (this.sleepBlockerActive) return;
    this.sleepBlockerActive = true;
    this.startSleepBlocker();
  }

  endSleepBlocker() {
    if (!this.sleepBlockerActive) return;
    this.sleepBlockerActive = false;
    this.stopSleepBlocker();
  }

  startManager() {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.process(), this.intervalMs);
    if (this.timer.unref) this.timer.unref();
  }

  stopManager() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.scheduled) clearImmediate(this.scheduled);
    this.scheduled = null;
  }

  process() {
    if (this.primaryWindow && this.setProgressBar) {
      try { this.setProgressBar(this.getTotalProgress()); } catch {}
    }
    if (!this.downloadQueue || this.downloadQueue.length === 0) return;
    if (this.clearFromQueueOnComplete) {
      this.downloadQueue.filter((task) => task.state === "complete").forEach((task) => task.clear());
    }
    const isBusy = (task) => task._queueRunning || task.state === "downloading" || task.state === "preprocessing";
    let running = this.downloadQueue.filter(isBusy).length;
    if (running >= this.maxConcurrentDownloads) return;
    // 有空位就连续启动，直到并发数用满；正在执行前置脚本的任务也算占位，避免重复启动。
    const next = this.downloadQueue.find((task) => task.state === "ready" && !task._queueRunning);
    if (!next) {
      if (this.areAllDownloadsComplete()) {
        this.endSleepBlocker();
        if (!this.completeNotified) {
          this.completeNotified = true;
          this.notify("All downloads complete", this.downloadQueue.length + " downloads have completed.");
        }
      }
      return;
    }
    this.beginSleepBlocker();
    while (running < this.maxConcurrentDownloads) {
      const task = this.downloadQueue.find((item) => item.state === "ready" && !item._queueRunning);
      if (!task) break;
      this.startTask(task);
      running += 1;
    }
  }

  startTask(task) {
    task._queueRunning = true;
    let started;
    try {
      started = task.start();
    } catch {
      task._queueRunning = false;
      return;
    }
    const settle = () => {
      task._queueRunning = false;
      if (this.onTick) this.onTick(this);
      this.scheduleProcess();
    };
    if (started && typeof started.then === "function") started.then(settle, settle);
    else task._queueRunning = false;
  }

  addDownload(task) {
    if (!task.executor && this.taskDefaults.executor) task.executor = this.taskDefaults.executor;
    if (!task.onComplete && this.taskDefaults.onComplete) task.onComplete = this.taskDefaults.onComplete;
    this.notify("Download Added", "Download " + task.url + " has been added to the queue.");
    this.completeNotified = false;
    this.downloadQueue.push(task);
    if (this.historyStore) {
      const { recordFromTask } = require("./download-history");
      this.historyStore.upsert(recordFromTask(task));
    }
    // 任务进入终态或回到 ready 时立即调度下一个。
    if (typeof task.on === "function") {
      task.on("change", () => {
        if (["ready", "complete", "error", "canceled", "paused"].includes(task.state)) this.scheduleProcess();
      });
    }
    this.emit("task-added", task);
    this.scheduleProcess();
    return task;
  }

  getState() {
    const live = this.downloadQueue.map((task) => task.getState());
    if (!this.historyStore) return live;
    const liveIds = new Set(live.map((item) => item.metadata?.id));
    return [...live, ...this.historyStore.toStates().filter((item) => !liveIds.has(item.metadata?.id))];
  }

  cancelDownloadById(id) {
    const task = this.downloadQueue.find((item) => item.id === id);
    if (task) task.cancel();
  }

  pauseDownloadById(id) {
    const task = this.downloadQueue.find((item) => item.id === id);
    if (!task) return false;
    if (!["ready", "downloading", "preprocessing"].includes(task.state)) return false;
    task.pause();
    return true;
  }

  resumeDownloadById(id) {
    const task = this.downloadQueue.find((item) => item.id === id);
    if (!task || task.state !== "paused") return false;
    // 清掉已结束的旧进程，避免恢复时复用失效句柄。
    task.process = null;
    task.activeError = null;
    task.state = "ready";
    task.appendLog("Download resumed by user");
    task.emit("change", task);
    return true;
  }

  restartDownloadById(id, verbose = false) {
    const task = this.downloadQueue.find((item) => item.id === id);
    if (!task) return;
    if (verbose) task.pushVerboseArgument();
    task.restart();
    return task.start();
  }

  restartDownloadWithOverrideById(id, argument, value) {
    const allowed = { "--format": { includeInMetadata: false }, "--cookies-from-browser": { includeInMetadata: true } };
    const task = this.downloadQueue.find((item) => item.id === id);
    if (!task || !allowed[argument]) return;
    task.setArgumentOverride(argument, value, allowed[argument].includeInMetadata);
    task.restart();
    return task.start();
  }

  cancelAllDownloads() {
    this.downloadQueue.forEach((task) => task.cancel());
  }

  pauseAllDownloads() {
    this.downloadQueue.forEach((task) => task.pause());
  }

  resumeAllDownloads() {
    // 与单个继续走同一逻辑：清掉旧进程句柄、写日志并通知界面。
    this.downloadQueue.filter((task) => task.state === "paused").forEach((task) => this.resumeDownloadById(task.id));
  }

  clearAllFromQueue(state = "all") {
    const tasks = state === "all" ? this.downloadQueue : this.downloadQueue.filter((task) => task.state === state);
    tasks.forEach((task) => task.clear());
    if (this.historyStore) this.historyStore.clear(state);
  }

  areAllDownloadsComplete() {
    return this.downloadQueue.every((task) => ["complete", "canceled", "error", "paused"].includes(task.state));
  }

  removeFromQueueById(id) {
    const task = this.downloadQueue.find((item) => item.id === id);
    if (task) task.clear();
    if (this.historyStore) this.historyStore.remove(id);
  }

  removeFromQueue(task) {
    if (task) {
      task.clear();
      if (this.historyStore) this.historyStore.remove(task.id);
    }
  }

  markInterrupted() {
    if (this.historyStore) this.historyStore.markInterrupted(this.downloadQueue);
  }

  getQueueLength() {
    return this.downloadQueue.length;
  }

  getTotalProgress() {
    if (!this.downloadQueue.length) return -1;
    const active = this.downloadQueue.filter((task) => !["error", "complete", "canceled"].includes(task.state) && !task.metadata.is_cleared);
    if (!active.length) return -1;
    return active.reduce((sum, task) => sum + Number(task.status.percent_complete || 0), 0) / active.length / 100;
  }
}

module.exports = { DownloadTask, DownloadQueue, sha256, PROGRESS_INTERVAL_MS };
