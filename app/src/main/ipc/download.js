"use strict";

// IPC：下载队列与 yt-dlp。通道名不可修改，只能新增。
module.exports = function downloadHandlers({ services }) {
  return {
    "ytdlp:download": (_event, url, args, metadataArgs, configuration, simulate, prescript, postscript) => {
      const { DownloadTask } = require("../download/download");
      const task = new DownloadTask({ url, arguments: args, metadataArguments: metadataArgs, configuration, prescript, postscript, executor: services.executor, metadataExecutor: services.ytdlp });
      services.queue.addDownload(task);
      return undefined;
    },
    "ytdlp:buildArgs": (_event, configuration) => {
      // 兼容传入配置名的旧调用：先加载配置，否则会生成空参数列表。
      if (typeof configuration === "string") {
        console.warn("[ipc] ytdlp:buildArgs received a configuration name; loading", configuration);
        configuration = services.config.load(configuration);
      }
      return services.buildArgs(configuration);
    },
    "ytdlp:version": (_event, ffmpegPath) => services.ytdlp.version(ffmpegPath),
    "ytdlp:formats": (_event, url, metadataArgs) => services.ytdlp.getFormats(url, metadataArgs),
    "ytdlp:preview": (_event, url, metadataArgs) => services.ytdlp.preview(url, metadataArgs),
    "ytdlp:extractLinks": (_event, text) => require("../download/link-utils").classifyInput(text),
    "ytdlp:classifyBatchUrls": (_event, text) => require("../download/link-utils").classifyBatchUrls(text),
    "ytdlp:playlistitems": (_event, url, metadataArgs) => services.ytdlp.getPlaylistItems(url, metadataArgs),
    "ytdlp:videourl": (_event, url, metadataArgs) => services.ytdlp.getVideoUrl(url, metadataArgs),
    "ytdlp:update": (_event, branch, tag) => {
      // yt-dlp 的 --update 不带参数；指定渠道或版本时用 --update-to CHANNEL[@TAG]。
      if (!branch && !tag) return services.ytdlp.execute(["--update"]);
      return services.ytdlp.execute(["--update-to", (branch || "") + (tag ? "@" + tag : "")]);
    },
    "ytdlp:install": async (event) => services.installer.installYtDlp((progress) => event.sender.send("ytdlp:installprogress", progress)),
    "ytdlp:installDeno": async (event) => services.installer.installDeno((progress) => event.sender.send("ytdlp:installprogress", progress)),
    "ytdlp:simulate": async (_event, mode) => {
      const task = new services.SimulatedDownload({ mode });
      services.queue.addDownload(task);
      return undefined;
    },
    "ytdlp:verify": async (event, binary) => {
      if (binary) services.executor?.setBinary?.(binary);
      let verified = false;
      let pathValue = binary || services.ytdlp.binary || null;
      try {
        const result = await services.ytdlp.verify(binary);
        verified = result === true || Boolean(result?.ok);
        if (result?.path) pathValue = result.path;
      } catch (error) {
        return { ok: false, path: pathValue, error: error.message };
      } finally {
        if (!binary) event?.sender?.send?.("ytdlp:installprogress", -1);
      }
      return { ok: verified, path: pathValue };
    },
    "download:state": () => services.queue.getState(),
    "download:cancel": (_event, id) => services.queue.cancelDownloadById(id),
    "download:pause": (_event, id) => services.queue.pauseDownloadById(id),
    "download:resume": (_event, id) => services.queue.resumeDownloadById(id),
    "download:restart": (_event, id, verbose = false) => services.queue.restartDownloadById(id, verbose),
    "download:restartWithOverride": (_event, id, argument, value) => services.queue.restartDownloadWithOverrideById(id, argument, value),
    "vesper:maxConcurrentDownloads": (_event, value) => {
      services.queue.setMaxConcurrentDownloads?.(value) ?? (services.queue.maxConcurrentDownloads = Number(value));
    },
    "vesper:autoClear": (_event, value) => {
      services.queue.setClearFromQueueOnComplete?.(value) ?? (services.queue.clearFromQueueOnComplete = Boolean(value));
    },
    "vesper:clearDownload": (_event, id) => services.queue.removeFromQueueById?.(id) ?? services.queue.downloadQueue.find((task) => task.id === id)?.clear(),
    "vesper:clearDownloads": (_event, state = "all") => services.queue.clearAllFromQueue(state),
    "vesper:pauseDownloads": () => services.queue.pauseAllDownloads(),
    "vesper:resumeDownloads": () => services.queue.resumeAllDownloads(),
    "vesper:cancelDownloads": () => services.queue.cancelAllDownloads(),
    "vesper:restartAllDownloadsWithState": (_event, state = "all") => {
      services.queue.downloadQueue.filter((task) => task.state === state).forEach((task) => task.restart());
    },
  };
};
