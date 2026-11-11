"use strict";

const fs = require("fs");
const path = require("path");

// 删除失败的常见原因，转换成用户能看懂的提示。
function deleteFailureHint(code) {
  if (code === "EBUSY" || code === "EPERM" || code === "EACCES") return "文件可能正被播放器或其他程序占用，关闭后再试";
  return "";
}

function samePath(a, b) {
  const norm = (value) => path.resolve(String(value || ""));
  return process.platform === "win32" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
}

function registerIpc({ ipcMain, services, senderFor }) {
  const allWindows = () => {
    if (services.browserWindows?.getAllWindows) return services.browserWindows.getAllWindows();
    try { return require("electron").BrowserWindow?.getAllWindows?.() || []; } catch { return []; }
  };
  const broadcast = (channel, ...args) => {
    for (const win of allWindows()) win.webContents?.send?.(channel, ...args);
  };
  const handlers = {
    "config:load": (event, name = "default-configuration") => {
      const configuration = services.config.load(name);
      event.sender?.send?.("config:loaded", name, configuration);
      services.config.currentName = name;
      return undefined;
    },
    "config:available": () => services.config.list().filter((name) => name !== "default-configuration"),
    // 只读取，不改变“当前配置”；否则一次下载就会让后续的 config:update 写进别的配置文件。
    "config:load-quiet": (_event, name = "default-configuration") => services.config.load(name),
    "config:update": (event, configuration, name) => {
      services.config.update(configuration, event, name);
      return undefined;
    },
    "config:delete": (_event, name) => services.config.delete(name),
    "config:duplicate": (_event, from, to) => services.config.duplicateConfig(from, to),
    "config:rename": (_event, from, to) => services.config.renameConfig(from, to),

    "ytdlp:download": (_event, url, args, metadataArgs, configuration, simulate, prescript, postscript) => {
      const { DownloadTask } = require("./download");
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
    "ytdlp:extractLinks": (_event, text) => require("./link-utils").classifyInput(text),
    "ytdlp:classifyBatchUrls": (_event, text) => require("./link-utils").classifyBatchUrls(text),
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
    "vesper:downloadFFmpeg": async (event) => services.installer.installFFmpeg((progress) => event.sender.send("vesper:ffmpegdownloadstatus", progress)),
    "vesper:quietlyDownloadFFmpeg": async (event) => services.installer.installFFmpeg((progress) => event.sender.send("vesper:ffmpegdownloadstatus", progress)),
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
    "ffmpegtools:verifyFfmpeg": async (_event, binary) => {
      try {
        const result = await services.ffmpeg.verify(binary);
        return { ok: result === true || Boolean(result?.ok), path: result?.path || binary || services.ffmpeg.binary || null };
      } catch (error) {
        return { ok: false, path: binary || services.ffmpeg.binary || null, error: error.message };
      }
    },
    "ffmpegtools:runTool": async (event, tool, item, options) => {
      const { FfmpegTools } = require("./ffmpeg-tools");
      const tools = new FfmpegTools({
        ffmpeg: services.ffmpeg,
        FFmpegCommand: services.FFmpegCommand,
        FFmpegManager: services.FFmpegManager,
        database: services.database,
        library: services.library,
        thumbnailService: services.thumbnailService,
        previewEnabled: () => services.database.getLibrarySetting("generatePreviews")?.value === true,
        deriveTags: () => services.database.getLibrarySetting("deriveTagsFromMetadataOnEntry")?.value === true,
      });
      return tools.runTool(event.sender, tool, item, options);
    },
    "ffmpegtools:cancel": (_event, hash) => services.ffmpeg.cancelByItemHash(hash),
    "ffmpegtools:repairFile": (event, item) => {
      const { FfmpegTools } = require("./ffmpeg-tools");
      const tools = new FfmpegTools({ ffmpeg: services.ffmpeg, FFmpegCommand: services.FFmpegCommand, FFmpegManager: services.FFmpegManager, database: services.database, library: services.library, thumbnailService: services.thumbnailService, previewEnabled: () => services.database.getLibrarySetting("generatePreviews")?.value === true, deriveTags: () => services.database.getLibrarySetting("deriveTagsFromMetadataOnEntry")?.value === true });
      return tools.repair(event.sender, item);
    },
    "download:state": () => services.queue.getState(),
    "download:cancel": (_event, id) => services.queue.cancelDownloadById(id),
    "download:pause": (_event, id) => services.queue.pauseDownloadById(id),
    "download:resume": (_event, id) => services.queue.resumeDownloadById(id),
    "download:restart": (_event, id, verbose = false) => services.queue.restartDownloadById(id, verbose),
    "download:restartWithOverride": (_event, id, argument, value) => services.queue.restartDownloadWithOverrideById(id, argument, value),

    "db:getLibrary": (event, configuration, page, pageSize, tags, categories, search, sort, direction, favorite) => {
      let options;
      if (configuration && typeof configuration === "object" && !Array.isArray(configuration)) {
        options = configuration;
      } else {
        options = {
          configuration: configuration || null,
          page: page || 1,
          pageSize: pageSize || 50,
          tags: tags || [],
          categories: categories || [],
          search: search || "",
          sort: sort || "createdAt",
          direction: direction || "DESC",
          filters: { favorite: Boolean(favorite) },
        };
      }
      const result = services.library.getLibraryByPage(options);
      event.sender?.send?.("db:libraryDataFetched", options.page, options.pageSize, result);
      return undefined;
    },
    "db:importFileToLibrary": async (event, configuration, filePath, skipVideoPreviews, dontReimportExisting, tags, categories, sourceName, infoJsonPath, subtitlePaths) => {
      const { MediaImporter } = require("./media-importer");
      const importer = new MediaImporter({
        library: services.library,
        ffmpeg: services.ffmpeg,
        FFmpegCommand: services.FFmpegCommand,
        thumbnailService: services.thumbnailService,
        previewEnabled: () => services.database.getLibrarySetting("generatePreviews")?.value === true,
        deriveTags: () => services.database.getLibrarySetting("deriveTagsFromMetadataOnEntry")?.value === true,
      });
      const result = await importer.import({
        filePath,
        configuration: configuration || "default-configuration",
        skipSpritesheet: Boolean(skipVideoPreviews),
        skipExisting: Boolean(dontReimportExisting),
        tags,
        categories,
        sourceName,
        infoJsonPath,
        subtitlePaths,
      });
      event.sender?.send?.("db:libraryFileItemImported", filePath);
      return result;
    },
    "db:getLibraryGrouped": (event, configuration, groupBy, page, pageSize, search, tags, categories, sort, direction, filters) => {
      const result = services.library.getLibraryGroupedByPage(configuration, groupBy, page, pageSize, search, tags, categories, sort, direction, filters);
      event.sender?.send?.("db:libraryGroupedDataFetched", configuration || [], groupBy, result);
      // 同时返回结果，供自写界面直接 await；原版界面仍使用事件。
      return result;
    },
    "db:getGroupItems": (_event, configuration, groupBy, groupKey, page, pageSize, search, tags, categories, sort, direction) => services.library.getItemsForGroup(configuration, groupBy, groupKey, page, pageSize, search, tags, categories, sort, direction),
    "db:fetchInfoJson": (_event, filePath) => services.library.getInfoJson(filePath),
    "db:fetchSpritesheet": (_event, hash) => services.library.getSpriteSheet(hash),
    "db:getAllURLDetectionPatterns": () => services.library.getAllURLDetectionPatterns(),
    "db:saveURLDetectionPattern": (_event, item) => services.library.saveURLDetectionPattern(item),
    "db:deleteURLDetectionPattern": (_event, id) => services.library.deleteURLDetectionPattern(id),
    "db:reorderURLDetectionPatterns": (_event, ids) => services.library.reorderURLDetectionPatterns(ids),
    "db:getAllLibrarySettings": (event) => {
      const settings = services.database.getAllLibrarySettings();
      event.sender?.send?.("db:allLibrarySettingsFetched", settings);
      // 同时返回数据，兼容直接 await 的自写界面。
      return settings;
    },
    "db:getAllLibrarySettingState": (event) => {
      const settings = services.database.getAllLibrarySettings();
      event.sender?.send?.("db:allLibrarySettingStateFetched", settings);
      return settings;
    },
    "db:getLibrarySettingValue": (_event, key, fallback) => services.database.getLibrarySetting(key)?.value ?? fallback,
    "db:relocateFile": async (event, hash, filePath) => {
      let target = filePath;
      if (!target) {
        const picked = await services.app.chooseFiles();
        if (picked?.canceled || !picked?.filePaths?.length) return null;
        target = picked.filePaths[0];
      }
      const result = services.library.relocateFile(hash, target);
      for (const win of services.browserWindows?.getAllWindows?.() || []) win.webContents?.send?.("db:libraryItemUpdated", result);
      event.sender?.send?.("db:libraryItemUpdated", result);
      return result;
    },
    "db:selectRelocationFolder": async () => {
      const picked = await services.app.chooseFolder();
      if (picked?.canceled || !picked?.filePaths?.length) return null;
      return picked.filePaths[0];
    },
    "db:findMissingFiles": async (event, directory) => {
      let root = directory;
      if (!root) {
        const picked = await services.app.chooseFolder();
        if (picked?.canceled || !picked?.filePaths?.length) return [];
        root = picked.filePaths[0];
      }
      return services.library.findMissingFiles(root);
    },
    "db:applyRelocation": async (event, matches) => {
      const result = services.library.applyRelocationMatches(matches);
      for (const win of services.browserWindows?.getAllWindows?.() || []) for (const item of result.applied) win.webContents?.send?.("db:libraryItemUpdated", item);
      for (const item of result.applied) event.sender?.send?.("db:libraryItemUpdated", item);
      return result;
    },
    "db:getDerivedItems": (_event, sourceHash) => services.library.getDerivedItems(sourceHash),
    "db:addManyTags": (event, hashes, payload) => {
      const results = services.library.addManyTags(hashes, payload);
      for (const win of services.browserWindows?.getAllWindows?.() || []) for (const result of results) win.webContents?.send?.("db:libraryItemUpdated", result);
      for (const result of results) event.sender?.send?.("db:libraryItemUpdated", result);
      return results;
    },
    "db:updateLibraryItems": (event, items) => {
      const results = services.library.updateManyItems(items);
      for (const win of services.browserWindows?.getAllWindows?.() || []) for (const result of results) win.webContents?.send?.("db:libraryItemUpdated", result);
      for (const result of results) event.sender?.send?.("db:libraryItemUpdated", result);
      return results;
    },
    "db:removeItemsByHash": (event, hashes) => {
      const result = services.library.removeManyByHash(hashes);
      for (const win of services.browserWindows?.getAllWindows?.() || []) win.webContents?.send?.("db:itemsRemoved", hashes, result);
      event.sender?.send?.("db:itemsRemoved", hashes, result);
      return result;
    },
    "db:getLibraryUrls": (_event, urls) => {
      const list = Array.isArray(urls) ? urls : [];
      const found = [];
      for (const url of list) {
        try { if (services.library.getLibraryItemByUrl(String(url))) found.push(url); } catch {}
      }
      return found;
    },
    "db:getLibraryItem": (event, hash) => {
      const item = services.library.getLibraryItem(hash);
      event.sender?.send?.("db:libraryItemFetched", item);
      return undefined;
    },
    "db:getPlaybackQueue": (_event, hash) => services.library.getPlaybackQueue(hash),
    "db:updateLibraryItem": (event, item) => {
      const result = services.library.updateLibraryItem(item);
      // 自写界面监听 db:libraryItemUpdated；原版界面监听 db:updateLibraryItem。两者都广播。
      for (const win of services.browserWindows?.getAllWindows?.() || []) {
        win.webContents?.send?.("db:libraryItemUpdated", result);
      }
      event.sender?.send?.("db:libraryItemUpdated", result);
      event.sender?.send?.("db:updateLibraryItem", result);
      return undefined;
    },
    "db:removeItemByHash": (event, hash) => {
      const result = services.library.removeItemByHash(hash);
      for (const win of services.browserWindows?.getAllWindows?.() || []) {
        win.webContents?.send?.("db:itemRemoved", hash, result);
      }
      event.sender?.send?.("db:itemRemoved", hash, result);
      return undefined;
    },
    "db:fetchConfigurations": (event) => {
      const configurations = services.library.getConfigurations();
      event.sender?.send?.("db:configurationsFetched", configurations);
      return undefined;
    },
    "db:getLibrarySetting": (event, key) => {
      const setting = services.database.getLibrarySetting(key);
      event.sender?.send?.("db:librarySettingFetched", key, setting);
      return setting || null;
    },
    "db:saveLibrarySetting": (event, key, value) => {
      const result = services.database.saveLibrarySetting(key, value);
      event.sender?.send?.("db:librarySettingSaved", key, value);
      event.sender?.send?.("db:allLibrarySettingStateFetched", services.database.getAllLibrarySettings());
      return result;
    },
    "db:getAllTags": () => services.library.getAllTags(),
    "db:getAllCategories": () => services.library.getAllCategories(),
    "db:addOrUpdatePointOfInterest": (event, item) => {
      const result = services.library.addOrUpdatePointOfInterest(item);
      event.sender?.send?.("db:pointOfInterestAddedOrUpdated", result);
      event.sender?.send?.("db:pointsOfInterestFetched", item.playlist_id, services.library.getPointsOfInterestForPlaylist(item.playlist_id));
      return result;
    },
    "db:getPointsOfInterest": (event, playlistId) => {
      const points = services.library.getPointsOfInterestForPlaylist(playlistId);
      event.sender?.send?.("db:pointsOfInterestFetched", playlistId, points);
      return points;
    },
    "db:deletePointOfInterest": (event, payload) => {
      const id = typeof payload === "object" ? payload.id : payload;
      const playlistId = typeof payload === "object" ? payload.playlist_id : undefined;
      const result = services.library.deletePointOfInterest(id);
      event.sender?.send?.("db:pointOfInterestDeleted", id);
      if (playlistId !== undefined) event.sender?.send?.("db:pointsOfInterestFetched", playlistId, services.library.getPointsOfInterestForPlaylist(playlistId));
      return undefined;
    },
    "db:reindexSubtitlesForLibrary": (event) => {
      const progress = (state) => {
        event.sender?.send?.("db:subtitleReindexProgress", state);
        broadcast("db:subtitleReindexProgress", state);
      };
      return services.subtitleIndexer.reindex((state) => progress(state));
    },
    "db:reindexSubtitlesForLibraryItem": (_event, playlistId) => services.subtitleIndexer.reindexItem(playlistId),
    "db:cancelReindexSubtitles": () => services.subtitleIndexer.cancel(),
    "db:getSubtitleTracks": (event, playlistId) => {
      const tracks = services.library.getSubtitleTracksForPlaylist(playlistId);
      event.sender?.send?.("db:subtitleTracksFetched", playlistId, tracks);
      // 同时返回数组，便于播放器等自写界面直接 await。
      return tracks;
    },
    "db:runTool": async (event, tool) => {
      if (tool === "GetLibraryMetrics") {
        const stale = services.library.getLastFileCheckAt?.() == null;
        const metrics = stale ? await services.library.checkLibraryFiles({ onProgress: (payload) => broadcast("db:libraryFileCheckProgress", payload) }) : services.library.getLibraryMetrics();
        broadcast("db:libraryMetricsUpdated", metrics);
        return metrics;
      }
      if (tool === "CheckLibraryFiles") {
        const metrics = await services.library.checkLibraryFiles({ onProgress: (payload) => broadcast("db:libraryFileCheckProgress", payload) });
        broadcast("db:libraryMetricsUpdated", metrics);
        return metrics;
      }
      if (tool === "LocalizeThumbnails") {
        if (!services.thumbnailService) throw new Error("Thumbnail service unavailable");
        const result = await services.thumbnailService.localizeAll({ onProgress: (payload) => broadcast("db:thumbnailLocalizationProgress", payload) });
        broadcast("db:thumbnailLocalizationDone", result);
        return result;
      }
      throw new Error("Unknown library tool: " + tool);
    },

    "player:open": (event, value) => {
      const id = value?.metadata?.id ?? value;
      const start = Number(value?.start || 0);
      if (id && typeof id === "object" && id.hash) services.openPlayer(id.hash, start);
      else services.openPlayer(id, start);
      return undefined;
    },
    "log:open": (event, value) => {
      const id = value?.metadata?.id ?? value;
      if (id && typeof id === "object" && id.hash) services.openLog(id.hash);
      else services.openLog(id);
      return undefined;
    },
    "media:command": (event, command, payload) => event.sender.send("media:onCommand", command, payload),
    "vesper:onDragStart": (event, files, icon) => {
      const logoPath = path.join(__dirname, "..", "assets", "tray", "logo.png");
      let thumbnail = null;
      try {
        if (icon) {
          const { nativeImage } = require("electron");
          if (!nativeImage?.createFromDataURL) throw new Error("nativeImage unavailable");
          thumbnail = nativeImage.createFromDataURL(icon);
          const size = thumbnail.getSize();
          thumbnail = thumbnail.resize({ height: 100, width: Math.floor(size.width * (100 / size.height)), quality: "best" });
        }
      } catch (error) {
        if (process.env.STACHER_DEBUG_DRAG) console.warn("Couldn't load nativeImage for thumbnail:", error, typeof icon);
      }
      const clean = (Array.isArray(files) ? files : []).filter(Boolean);
      if (clean.length !== 0 && event.sender.startDrag) {
        event.sender.startDrag({ file: clean[0], files: clean, icon: icon && thumbnail ? thumbnail : logoPath });
      }
    },
    "vesper:quit_and_install": () => services.updater.quitAndInstall(),
    "server:runTool": async (event, tool, payload) => {
      const send = (name, value) => event.sender?.send?.("server:event", name, value);
      try {
        switch (tool) {
          case "start":
          case "start_server": {
            const info = await services.server.start(Number(payload) || 0);
            return { success: true, data: info.port ?? info };
          }
          case "stop":
          case "stop_server":
            await services.server.stop();
            return { success: true };
          case "health":
            return { success: true, data: { url: services.server.url("/health") } };
          case "mobile_info": {
            const info = await services.server.start();
            const url = services.server.buildLocalUrl("/");
            const qrDataUrl = await services.server.qrCode.toDataURL(url, { errorCorrectionLevel: "M", margin: 1, width: 256 });
            return { success: true, data: { port: info.port ?? info, url, qrDataUrl } };
          }
          case "qr_send": {
            const filePath = typeof payload === "string" ? payload : (payload?.filePath || payload?.filename);
            const data = await services.server.shareFile(filePath, { oneShot: false, expiresInMs: 15 * 60 * 1000 });
            event.sender?.send?.("server:qrCodeGenerated", data);
            return { success: true, data };
          }
          case "list_shares":
            return { success: true, data: services.server.listShares() };
          case "unshare":
            return { success: true, data: { removed: services.server.unshare(payload) } };
          case "list_pending_pairings":
            return { success: true, data: services.pairing.listPending() };
          case "approve_pairing":
            return { success: true, data: services.pairing.approveByCode(payload?.code || "") };
          case "reject_pairing":
            return { success: true, data: { rejected: services.pairing.rejectByCode(payload?.code || "") } };
          case "list_devices":
            return { success: true, data: services.deviceStore.list() };
          case "revoke_device":
            return { success: true, data: { revoked: services.deviceStore.revoke(payload?.deviceId || "") } };
          default:
            return { success: false, error: "Unknown tool name" };
        }
      } catch (error) {
        return { success: false, error: error.message };
      }
    },

    "subscription:get": (event) => {
      const subscriptions = services.subscriptions.all();
      senderFor(event)?.send("subscriptions:loaded", subscriptions);
      // 同时返回数组，便于自写界面直接 await；原版界面仍使用事件。
      return subscriptions;
    },
    "subscription:runNow": async (_event, id) => {
      const item = services.subscriptions.all().find((entry) => entry.id === id);
      if (!item) return { ok: false, error: "Subscription not found" };
      if (!services.subscriptionRunner) return { ok: false, error: "Subscription runner unavailable" };
      const results = await services.subscriptionRunner.runDue([item]);
      return results[0] || { ok: false, error: "No result" };
    },
    "subscription:add": (_event, subscription) => { services.subscriptions.add(subscription); return undefined; },
    "subscription:remove": (_event, id) => { services.subscriptions.remove(id); return undefined; },
    "subscription:update": (_event, subscription) => { services.subscriptions.update(subscription); return undefined; },
    "subscription:export": async (_event, targetPath) => {
      if (targetPath) { services.subscriptions.exportTo(targetPath); return { canceled: false, filePath: targetPath }; }
      return services.subscriptions.exportWithDialog(services.dialog || require("electron").dialog);
    },
    "subscription:import": async (event, sourcePath) => {
      const result = sourcePath
        ? { canceled: false, subscriptions: services.subscriptions.importFile(sourcePath) }
        : await services.subscriptions.importWithDialog(services.dialog || require("electron").dialog);
      if (result?.subscriptions) senderFor(event)?.send("subscriptions:imported", result.subscriptions);
      return result;
    },
    "bundle:exportables": () => services.bundle.exportables(),
    "bundle:export": (_event, options) => services.bundle.export(options),
    "bundle:open": (_event, filePath) => services.bundle.open(filePath),
    "bundle:apply": (_event, options) => services.bundle.apply(options),
    "dbbackup:info": () => services.backup.info(),
    "dbbackup:backup": (_event, targetPath) => services.backup.backup(targetPath),
    "dbbackup:restore": (_event, sourcePath) => services.backup.restore(sourcePath),
    "vesper:browseForMediaFiles": () => services.app.browseForMediaFiles(),
    "vesper:saveFile": (_event, defaultPath) => services.app.saveFile(defaultPath),
    "vesper:saveFolder": (_event, defaultPath) => services.app.chooseFolder(defaultPath),
    "tray:create": () => services.tray.create(),
    "tray:minToTray": () => services.tray.minToTray(),
    "tray:remove": () => services.tray.remove(),
    "tray:showApp": () => services.tray.showApp(),
    "vesper:isAppInstalled": (_event, name) => services.isAppInstalled(name),
    "vesper:getFileDropPath": (_event, file) => services.appService.getPathForFile(file),
    "vesper:expandMediaPaths": (_event, paths) => require("./media-path-expand").collectMediaFiles(paths),
    "vesper:exportDiagnostics": (_event, targetPath) => services.diagnostics?.exportWithDialog(services.dialog || require("electron").dialog, targetPath) || { canceled: true },
    "vesper:openFileWithApp": (_event, filePath, appName) => services.system.openFileWithApp(filePath, appName),
    "vesper:importDialog": (event) => event.sender.send("vesper:triggerImport"),
    "vesper:openFile": (_event, defaultPath) => services.app.chooseFiles(defaultPath),
    "vesper:openExternal": (_event, url) => services.app.openExternal(url),
    "vesper:showFile": (_event, filePath) => services.app.showFile(filePath),
    "vesper:copyText": (_event, value) => services.app.copyText(value),
    "vesper:navigate": (_event, url) => services.app.openExternal(url),
    "vesper:openHome": () => services.app.openHome(),
    // 兼容旧调用：只允许删除媒体库中登记过的文件。
    "vesper:deleteFile": async (_event, filePath) => {
      const owned = filePath && services.library?.findByFilename?.(filePath);
      if (!owned || !samePath(owned.filename, filePath)) throw new Error("拒绝删除媒体库以外的文件");
      await fs.promises.unlink(filePath);
      return true;
    },
    // 删除磁盘文件并移出媒体库。删除失败时保留条目，并返回原因。
    "library:deleteFileByHash": async (event, hash) => {
      const item = hash ? services.library.getLibraryItem(hash) : null;
      if (!item) return { ok: false, error: { code: "NOT_FOUND", message: "媒体库中没有这条记录", hint: "" } };
      if (item.filename) {
        try {
          await fs.promises.unlink(item.filename);
        } catch (error) {
          if (error.code !== "ENOENT") {
            return { ok: false, error: { code: error.code || "UNLINK_FAILED", message: error.message, hint: deleteFailureHint(error.code) } };
          }
        }
      }
      const removed = services.library.removeItemByHash(hash);
      for (const win of allWindows()) win.webContents?.send?.("db:itemRemoved", hash, removed);
      if (!allWindows().some((win) => win.webContents === event?.sender)) event?.sender?.send?.("db:itemRemoved", hash, removed);
      return { ok: true, data: { hash } };
    },
    "vesper:powerSaveBlocker": (_event, value) => services.app.setPowerSaveBlocker(value),
    "vesper:notifications": (_event, value) => services.app.setNotifications(value, services.mainWindow || null),
    "vesper:minimize": () => services.app.minimize(),
    "vesper:maximize": () => services.app.maximize(),
    "vesper:quit": () => services.app.quit(),
    "window:minimize": () => services.app.minimize(),
    "window:maximize": () => services.app.maximize(),
    "window:quit": () => services.app.close(),
    "vesper:isClipboardListenerRunning": () => services.clipboard.isRunning(),
    "vesper:startClipboardListener": () => services.clipboard.start(),
    "vesper:stopClipboardListener": () => services.clipboard.stop(),
    "vesperstorage:setItem": (_event, key, value) => services.storage.setItem(key, value),
    "vesperstorage:removeItem": (_event, key) => services.storage.removeItem(key),
    "vesperstorage:clear": () => services.storage.clear(),
    "vesper:renameFile": (_event, source, requestedName) => services.system.renameMediaFile(source, requestedName),
    "vesper:validateFile": (_event, filePath) => services.system.exists(filePath),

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

  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (event, ...args) => handler(event, ...args));
  }

  if (ipcMain.on) {
    ipcMain.on("vesperstorage:getItem", (event, key) => {
      event.returnValue = services.storage?.getItem?.(key);
    });
  }

  return Object.keys(handlers);
}

function createEventForwarder(broadcast, queue, options = {}) {
  const setTrayIcon = options.setTrayIcon || (() => {});
  const onTaskUpdate = options.onTaskUpdate || (() => {});
  const sendToWindow = (win, channel, ...args) => {
    try {
      if (!win || win.isDestroyed?.() || !win.webContents || win.webContents.isDestroyed?.()) return;
      const frame = win.webContents.mainFrame;
      if (frame && frame.isDestroyed?.()) return;
      win.webContents.send(channel, ...args);
    } catch {}
  };
  const broadcastStatus = (state) => {
    broadcast("download:status", state);
    setTrayIcon(!queue.areAllDownloadsComplete?.());
  };
  const broadcastError = (error, downloadId) => {
    broadcast("download:error", { message: error.message, type: error.type || "unknown_error", code: error.errorCode || "", name: error.name || "", downloadId });
  };
  const cleanups = [];
  const attach = (task) => {
    // 下载中的进度单独走 download:progress，只带进度字段，不带日志。
    const progress = () => {
      const state = typeof task.getProgressState === "function" ? task.getProgressState() : task.getState();
      broadcast("download:progress", state);
      try { onTaskUpdate(task); } catch {}
    };
    const forward = () => {
      broadcastStatus(task.getState());
      try { onTaskUpdate(task); } catch {}
    };
    const fail = (error) => broadcastError(error, task.id);
    task.on("change", forward);
    task.on("download", forward);
    task.on("complete", forward);
    task.on("pause", forward);
    task.on("cancel", forward);
    const onError = (error) => { fail(error); forward(); };
    task.on("error", onError);
    task.on("progress", progress);
    cleanups.push(() => {
      task.off("change", forward);
      task.off("download", forward);
      task.off("complete", forward);
      task.off("pause", forward);
      task.off("cancel", forward);
      task.off("error", onError);
      task.off("progress", progress);
    });

  };
  queue.downloadQueue.forEach(attach);
  const onAdded = (task) => {
    attach(task);
    broadcastStatus(task.getState());
  };
  if (queue.emitsTaskAdded && typeof queue.on === "function") {
    // DownloadQueue 入队时发出 task-added，这里只订阅，不改写 addDownload。
    queue.on("task-added", onAdded);
    cleanups.push(() => queue.off("task-added", onAdded));
  } else {
    // 兼容只提供 addDownload 的简易队列（测试替身等）。
    const originalAdd = queue.addDownload.bind(queue);
    queue.addDownload = (task) => {
      const result = originalAdd(task);
      onAdded(task);
      return result;
    };
  }
  return () => cleanups.forEach((cleanup) => cleanup());
}

module.exports = { registerIpc, createEventForwarder };

