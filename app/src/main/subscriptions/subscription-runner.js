"use strict";

// 第 15 节：订阅到期执行器。只负责“解析配置 → 构建参数 → 入队 → 记录最近执行时间”，
// 下载本身仍复用现有的 DownloadQueue / DownloadTask，不单独建立下载链路。
class SubscriptionRunner {
  constructor(options = {}) {
    this.subscriptions = options.subscriptions;
    this.config = options.config;
    this.buildArgs = options.buildArgs;
    this.queue = options.queue;
    this.executor = options.executor;
    this.metadataExecutor = options.metadataExecutor;
    this.onError = options.onError || ((error, item) => console.error("Subscription error", item?.id, error));
    this.onOutcome = options.onOutcome || null;
    this.isBusy = false;
  }

  recordOutcome(task, result) {
    if (!task || !task.subscriptionId) return;
    const item = this.subscriptions.all().find((entry) => entry.id === task.subscriptionId);
    if (!item) return;
    const imported = Array.isArray(result?.imported) ? result.imported : [];
    const outcome = {
      at: new Date().toISOString(),
      state: task.state === "complete" ? "complete" : "failed",
      title: task.metadata?.title || "",
      filename: task.metadata?.filename || "",
      imported: imported.length,
      message: task.state === "complete" ? "" : String(task.activeError?.message || "Download failed"),
    };
    this.subscriptions.update({ ...item, lastRun: outcome, lastResult: outcome.state, lastResultAt: outcome.at });
    this.onOutcome?.(item.id, outcome);
  }

  async runDue(items) {
    const dueItems = Array.isArray(items) ? items : [];
    const results = [];
    if (!dueItems.length) return results;
    for (const item of dueItems) {
      try {
        if (item.isPaused) { results.push({ id: item.id, ok: false, skipped: true, error: "Subscription is paused" }); continue; }
        const configuration = item.configuration || "default-configuration";
        const config = configuration === "default-configuration"
          ? await this.config.load()
          : await this.config.load(configuration);
        if (!config) throw new Error("Configuration not found: " + configuration);
        const built = await this.buildArgs(config);
        const args = Array.isArray(built.args) ? [...built.args] : [];
        const archiveEnabled = args.includes("--download-archive");
        const archiveIndex = args.indexOf("--download-archive");
        const archiveFile = archiveIndex >= 0 ? (args[archiveIndex + 1] || "") : "";
        const nextArchive = { ...(item.archiveInfo || {}), enabled: archiveEnabled, file: archiveFile, checkedAt: new Date().toISOString() };
        // 订阅默认写入自己的归档目录；显式 outputToArchive=false 时才沿用配置输出目录。
        if (item.archive && item.outputToArchive !== false) {
          const marker = args.lastIndexOf("--output") >= 0 ? "--output" : args.lastIndexOf("-o") >= 0 ? "-o" : null;
          const target = require("path").join(item.archive, "%(title)s.%(ext)s");
          if (marker) args[args.lastIndexOf(marker) + 1] = target;
          else args.push("--output", target);
        }
        const { DownloadTask } = require("../download/download");
        const task = new DownloadTask({
          url: item.url,
          arguments: args,
          metadataArguments: built.metadata_args,
          configuration,
          prescript: built.prescript,
          postscript: built.postscript,
          executor: this.executor,
          metadataExecutor: this.metadataExecutor,
        });
        task.subscriptionId = item.id;
        if (item.archive) task.archive = item.archive;
        const attempt = { at: new Date().toISOString(), state: "queued", title: "", filename: "", message: "" };
        this.subscriptions.update({ ...item, lastDownload: Date.now(), archiveInfo: nextArchive, lastRun: attempt });
        task.on("complete", (finishedTask) => this.recordOutcome(finishedTask, finishedTask.importResult || null));
        task.on("error", () => this.recordOutcome(task, null));
        this.queue.addDownload(task);
        results.push({ id: item.id, ok: true });
      } catch (error) {
        results.push({ id: item.id, ok: false, error: error.message });
        this.onError(error, item);
      }
    }
    return results;
  }
}

module.exports = { SubscriptionRunner };
