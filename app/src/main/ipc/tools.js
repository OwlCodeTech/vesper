"use strict";

// IPC：媒体处理与 FFmpeg。通道名不可修改，只能新增。
module.exports = function toolsHandlers({ services }) {
  return {
    "vesper:pickSubtitleFile": () => services.app.chooseFiles(undefined, [{ name: "SRT 字幕", extensions: ["srt"] }]),
    "vesper:downloadFFmpeg": async (event) => services.installer.installFFmpeg((progress) => event.sender.send("vesper:ffmpegdownloadstatus", progress)),
    "vesper:quietlyDownloadFFmpeg": async (event) => services.installer.installFFmpeg((progress) => event.sender.send("vesper:ffmpegdownloadstatus", progress)),
    "ffmpegtools:verifyFfmpeg": async (_event, binary) => {
      try {
        const result = await services.ffmpeg.verify(binary);
        return { ok: result === true || Boolean(result?.ok), path: result?.path || binary || services.ffmpeg.binary || null };
      } catch (error) {
        return { ok: false, path: binary || services.ffmpeg.binary || null, error: error.message };
      }
    },
    "ffmpegtools:runTool": async (event, tool, item, options) => {
      if (tool === "subtitles") {
        const sendProgress = (phase, percent) => {
          if (!event.sender?.isDestroyed?.()) event.sender?.send("ffmpeg:progress", { hash: item.hash, phase, percent });
        };
        return services.subtitleJobs.run({ ...options, filename: item.filename }, sendProgress, item.hash);
      }
      const { FfmpegTools } = require("../media/ffmpeg-tools");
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
    "ffmpegtools:cancel": (_event, hash) => services.subtitleJobs?.cancelByHash(hash) || services.ffmpeg.cancelByItemHash(hash),
    "ffmpegtools:repairFile": (event, item) => {
      const { FfmpegTools } = require("../media/ffmpeg-tools");
      const tools = new FfmpegTools({ ffmpeg: services.ffmpeg, FFmpegCommand: services.FFmpegCommand, FFmpegManager: services.FFmpegManager, database: services.database, library: services.library, thumbnailService: services.thumbnailService, previewEnabled: () => services.database.getLibrarySetting("generatePreviews")?.value === true, deriveTags: () => services.database.getLibrarySetting("deriveTagsFromMetadataOnEntry")?.value === true });
      return tools.repair(event.sender, item);
    },
  };
};
