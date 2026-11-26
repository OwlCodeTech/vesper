"use strict";

const fs = require("fs");
const { deleteFailureHint, samePath } = require("./helpers");

// IPC：媒体库。通道名不可修改，只能新增。
module.exports = function libraryHandlers({ services, broadcast, allWindows }) {
  return {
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
      const { MediaImporter } = require("../library/media-importer");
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
  };
};
