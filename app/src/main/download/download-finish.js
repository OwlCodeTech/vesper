"use strict";

async function finishDownload(options) {
  const task = options.task;
  const importer = options.importer;
  const subtitleIndexer = options.subtitleIndexer;
  const shouldAutoImport = options.shouldAutoImport;
  if (!shouldAutoImport(task.configuration)) return { skipped: true, reason: "auto-import disabled" };
  const common = { configuration: task.configuration || "default-configuration", skipExisting: true };
  const manifests = Array.isArray(task.subtitleManifests) ? task.subtitleManifests : [];
  async function indexSubtitles(saved) {
    if (!saved || !saved.hash || !manifests.length || !subtitleIndexer) return;
    for (const entry of manifests) {
      try {
        await subtitleIndexer.indexFromManifest({ manifest: entry.manifest, source: entry.source, playlistHash: saved.hash, assetHash: saved.hash });
      } catch (error) {}
    }
  }
  const imported = [];
  const items = Array.isArray(task.playlistItems) ? task.playlistItems : [];
  if (items.length) {
    for (const item of items) {
      const saved = await importer.import({ ...common, filePath: item.filename, parentHash: task.hash, playlistIndex: item.playlist_index, subtitlePaths: Array.isArray(item.subtitlePaths) ? item.subtitlePaths : [] });
      imported.push(saved.item);
      await indexSubtitles(saved.item);
    }
    return { skipped: false, imported: imported };
  }
  const filename = task.metadata ? task.metadata.filename : null;
  if (!filename) return { skipped: true, reason: "no downloaded file" };
  const saved = await importer.import({ ...common, filePath: filename, parentHash: task.parentHash || null, playlistIndex: (task.metadata && task.metadata.playlist_index) || 0, subtitlePaths: Array.isArray(task.metadata && task.metadata.subtitlePaths) ? task.metadata.subtitlePaths : [] });
  imported.push(saved.item);
  await indexSubtitles(saved.item);
  return { skipped: false, imported: imported };
}

module.exports = { finishDownload: finishDownload };
