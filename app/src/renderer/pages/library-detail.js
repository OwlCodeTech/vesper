"use strict";

// 媒体库详情面板：读取单条、收藏、派生文件、书签、编辑元数据。

/* ---------- 详情与操作 ---------- */
async function librarySetting(key, fallback = false) {
  const value = await window.API.getLibrarySettingValue(key, fallback);
  return value === true || value === "true" || value === 1 || value === "1";
}

function findItem(hash) { return state.lib.items.find((item) => item.hash === hash) || null; }

async function loadLibraryItem(hash) {
  return fetchViaEvent(
    () => window.API.getLibraryItem(hash),
    (h) => window.API.onLibraryItemFetched(h),
    () => window.API.removeOnLibraryItemFetched(),
    (value) => value,
  );
}

function toggleFavorite(item) {
  window.API.updateLibraryItem({ hash: item.hash, is_favorite: item.is_favorite ? 0 : 1 });
}

function openDetail(item) {
  state.detailHash = item.hash;
  const box = document.getElementById("lib-detail");
  box.classList.remove("hidden");
  document.body.classList.add("has-lib-detail");
  const tags = Array.isArray(item.tags) ? item.tags : [];
  const cats = Array.isArray(item.categories) ? item.categories : [];
  box.replaceChildren();
  const url = thumbUrl(item);
  if (url) box.append(el('<div class="lib-thumb" style="border-radius:10px;margin-bottom:10px;background-image:url(' + "'" + url + "'" + ')"></div>'));
  box.append(el("<h3>" + esc(item.title || item.filename || "未命名") + "</h3>"));
  const meta = el('<div class="meta"></div>');
  const format = item.file_metadata?.format || {};
  const video = (item.file_metadata?.streams || []).find((stream) => stream.codec_type === "video" && !stream.disposition?.attached_pic) || {};
  const audio = (item.file_metadata?.streams || []).find((stream) => stream.codec_type === "audio") || {};
  const resolution = video.width && video.height ? video.width + "×" + video.height : "";
  const rows = [
    ["上传者", item.uploader || item.channel],
    ["分辨率", resolution],
    ["视频编码", video.codec_name],
    ["音频编码", audio.codec_name],
    ["码率", item.bitrate ? Math.round(Number(item.bitrate) / 1000) + " kbps" : ""],
    ["容器", format.format_name],
    ["来源", item.url],
    ["文件", item.filename],
    ["大小", fmtSize(item.file_size)],
    ["时长", fmtDuration(item.duration)],
    ["入库时间", item.createdAt],
    ["配置", item.configuration],
    ["处理来源", item.source_hash ? (findItem(item.source_hash)?.title || item.source_hash) : ""],
    ["处理类型", ({ convert: "格式转换", trim: "片段裁剪", audio: "提取音频", gif: "生成 GIF", compose: "多轨合成", remux: "重新封装", repair: "文件修复" })[item.derived_type] || item.derived_type],
    ["生成时间", item.generated_at],
  ];
  if (item.derived_params) {
    const params = item.derived_params;
    rows.push(["参数", [params.outputFormat, params.trim ? `${params.trim.startTime}s – ${params.trim.endTime}s` : "", params.gifFps ? `${params.gifFps}fps` : ""].filter(Boolean).join(" · ")]);
  }
  for (const [label, value] of rows) {
    if (!value) continue;
    meta.append(el("<div><b>" + label + "：</b>" + esc(value) + "</div>"));
  }
  box.append(meta);
  const tagsBox = el('<div class="detail-group"><div class="detail-label">标签</div><div class="detail-chips"></div></div>');
  if (tags.length) for (const tag of tags) tagsBox.querySelector(".detail-chips").append(el('<span class="lib-chip">' + esc(tag) + "</span>"));
  else tagsBox.querySelector(".detail-chips").append(el('<span class="muted">无标签</span>'));
  box.append(tagsBox);
  const catsBox = el('<div class="detail-group"><div class="detail-label">分类</div><div class="detail-chips"></div></div>');
  if (cats.length) for (const cat of cats) catsBox.querySelector(".detail-chips").append(el('<span class="lib-chip">📁' + esc(cat) + "</span>"));
  else catsBox.querySelector(".detail-chips").append(el('<span class="muted">无分类</span>'));
  box.append(catsBox);
  if (item.notes) box.append(el('<div class="detail-group"><div class="detail-label">备注</div><div class="detail-notes">' + esc(item.notes) + "</div></div>"));
  if (item.source_hash) {
    const jump = el('<button style="margin-top:8px">打开来源媒体</button>');
    jump.onclick = async () => {
      const source = findItem(item.source_hash) || await loadLibraryItem(item.source_hash);
      if (source) openDetail(source); else toast("来源媒体已不在库中");
    };
    box.append(jump);
  }
  box.append(el('<div id="lib-marks" class="meta" style="margin-top:12px"></div>'));
  if (!item.source_hash) {
    const derivedBox = el('<div id="lib-derived" class="derived-panel"><h4>处理结果</h4><div class="muted">正在读取…</div></div>');
    box.append(derivedBox);
    loadDerived(item);
  }

  const actions = el('<div class="lib-detail-actions"></div>');
  const add = (label, fn, cls) => { const b = el("<button" + (cls ? ' class="' + cls + '"' : "") + ">" + label + "</button>"); b.onclick = fn; actions.append(b); };
  add((window.VesperIcons ? window.VesperIcons.iconSvg("play", { size: 14 }) + " " : "") + "播放", () => window.API.openPlayer(item.hash), "primary");
  add("外部播放器", () => window.API.openFileWithApp(item.filename, "default").then(() => toast("已用系统默认程序打开")).catch((error) => toast("打开失败：" + error.message, 4000)));
  add("打开位置", () => window.API.showFile(item.filename).then(() => toast("已在文件夹中显示")));
  add("复制路径", async () => { await window.API.copyText(item.filename || ""); toast("文件路径已复制"); });
  add("媒体处理", () => useItemInTool(item));
  add("检查文件", async () => {
    const exists = await window.API.validateFileExists(item.filename);
    if (item.file_missing === (exists ? 1 : 0)) { toast(exists ? "文件存在" : "文件缺失"); return; }
    window.API.updateLibraryItem({ hash: item.hash, file_missing: exists ? 0 : 1 });
    toast(exists ? "文件存在，已更新状态" : "文件缺失，已更新状态");
  });
  add("重新定位文件", async () => {
    try {
      const updated = await window.API.relocateLibraryFile(item.hash);
      if (!updated) return;
      toast("已重新关联文件");
      openDetail(updated);
    } catch (error) { toast("重新定位失败：" + error.message, 4000); }
  });
  add("重新索引字幕", async () => {
    try {
      const result = await window.API.reindexSubtitlesForItem(item.id);
      toast(result ? "字幕索引已更新" : "没有可索引的字幕");
      loadMarks(item);
    } catch (error) { toast("重新索引失败：" + error.message, 4000); }
  });
  add("编辑信息", () => openEditor(item));
  add(item.is_favorite ? "取消收藏" : "收藏", () => toggleFavorite(item));
  add("移出资料库", () => confirmModal({
    title: "移出资料库",
    text: "仅删除管理记录（含标签、备注等），不会删除磁盘文件：“" + (item.title || item.filename) + "”。确定继续？",
    ok: "移出",
    danger: true,
    onOk: () => window.API.removeItemByHash(item.hash),
  }));
  add("删除文件", () => confirmModal({
    title: "删除文件",
    text: "将从磁盘删除该文件并移出资料库：“" + (item.filename || "") + "”。此操作不可恢复，确定继续？",
    ok: "永久删除",
    danger: true,
    onOk: async () => {
      try {
        const result = await window.API.deleteFileByHash(item.hash);
        if (!result?.ok) {
          const reason = result?.error?.hint || result?.error?.message || "未知原因";
          toast("删除失败，条目已保留：" + reason, 5000);
          return;
        }
        toast("文件已删除");
      } catch (error) {
        toast("删除失败，条目已保留：" + cleanError(error), 5000);
      }
    },
  }), "danger");
  box.append(actions);
  const close = el('<button style="margin-top:10px">关闭</button>');
  close.onclick = closeDetail;
  box.append(close);
  loadMarks(item);
}

async function loadDerived(item) {
  const target = document.getElementById("lib-derived");
  if (!target) return;
  const children = await window.API.getDerivedItems(item.hash).catch(() => []);
  target.replaceChildren(el("<h4>处理结果</h4>"));
  if (!children || !children.length) { target.append(el('<div class="muted">还没有处理结果。</div>')); return; }
  for (const child of children) {
    const row = el('<div class="derived-row"></div>');
    const label = el('<span class="grow"></span>');
    label.textContent = (child.derived_type || "处理") + " · " + (child.title || child.filename || "");
    const open = el("<button>打开</button>");
    open.onclick = () => openDetail(child);
    const play = el("<button>播放</button>");
    play.onclick = () => window.API.openPlayer(child.hash);
    row.append(label, open, play);
    target.append(row);
  }
}

async function loadMarks(item) {
  const target = document.getElementById("lib-marks");
  if (!target) return;
  let tracks = [], marks = [];
  try {
    [tracks, marks] = await Promise.all([
      window.API.getSubtitleTracks(item.id),
      window.API.getPointsOfInterest(item.id),
    ]);
  } catch { return; }
  target.replaceChildren();
  const sub = el('<div><b>字幕：</b>' + (tracks && tracks.length ? tracks.map((t) => esc(t.lang || t.source || "未知")).join("、") : "无") + "</div>");
  target.append(sub);
  const list = el('<div style="margin-top:6px"><b>书签：</b></div>');
  if (!marks || !marks.length) list.append(el("<span>无</span>"));
  for (const mark of marks || []) {
    const line = el('<div class="bookmark-row" style="margin:4px 0;display:flex;align-items:center;gap:6px"></div>');
    const t = (Number(mark.t_ms) || 0) / 1000;
    const label = el('<span class="grow">' + esc(fmtDuration(t)) + " · " + esc(mark.title || mark.type || "书签") + "</span>");
    const jump = el('<button class="lib-mini">跳转播放</button>');
    jump.onclick = () => window.API.openPlayer({ hash: item.hash, start: t });
    const remove = el('<button class="lib-mini danger">删除</button>');
    remove.onclick = async () => {
      await window.API.deletePointOfInterest({ id: mark.id, playlist_id: item.id });
      loadMarks(item);
    };
    line.append(label, jump, remove);
    list.append(line);
  }
  const form = el('<div class="row" style="margin-top:6px"><input id="mark-title" placeholder="书签标题" /><input id="mark-time" type="number" min="0" step="0.1" placeholder="时间（秒）" style="max-width:120px" /><button>添加书签</button></div>');
  form.querySelector("button").onclick = async () => {
    const title = form.querySelector("#mark-title").value.trim();
    if (!title) { toast("请填写书签标题"); return; }
    const seconds = Number(form.querySelector("#mark-time").value) || 0;
    await window.API.addOrUpdatePointOfInterest({ playlist_id: item.id, t_ms: Math.max(0, seconds) * 1000, type: "bookmark", title, payload: {} });
    loadMarks(item);
  };
  list.append(form);
  target.append(list);
}

function closeDetail() {
  state.detailHash = null;
  document.getElementById("lib-detail").classList.add("hidden");
  document.body.classList.remove("has-lib-detail");
}

function openEditor(item) {
  const modal = document.getElementById("lib-modal");
  modal.classList.remove("hidden");
  const tags = Array.isArray(item.tags) ? item.tags.join(", ") : "";
  const cats = Array.isArray(item.categories) ? item.categories.join(", ") : "";
  modal.replaceChildren();
  const box = el('<div class="lib-modal-box"></div>');
  box.append(el("<h3>编辑信息</h3>"));
  box.append(el('<div><label>标题</label><input id="ed-title" value="' + esc(item.title || "") + '" /></div>'));
  box.append(el('<div><label>标签（逗号分隔）</label><input id="ed-tags" value="' + esc(tags) + '" /></div>'));
  box.append(el('<div><label>分类（逗号分隔）</label><input id="ed-cats" value="' + esc(cats) + '" /></div>'));
  box.append(el('<div><label>备注</label><textarea id="ed-notes">' + esc(item.notes || "") + "</textarea></div>"));
  const acts = el('<div class="lib-modal-actions"></div>');
  const cancel = el("<button>取消</button>");
  cancel.onclick = () => modal.classList.add("hidden");
  const save = el('<button class="primary">保存</button>');
  save.onclick = async () => {
    const parseList = (value) => value.split(/[,，]/).map((part) => part.trim()).filter(Boolean);
    const title = document.getElementById("ed-title").value.trim();
    if (!title) { toast("标题不能为空", 3000); return; }
    save.disabled = true;
    try {
      const updated = await window.API.updateLibraryItem({
        hash: item.hash,
        title,
        notes: document.getElementById("ed-notes").value,
        tags: parseList(document.getElementById("ed-tags").value),
        categories: parseList(document.getElementById("ed-cats").value),
      });
      modal.classList.add("hidden");
      toast("媒体信息已保存");
      await loadLibraryFacets();
      await loadLibrary();
      if (updated && !document.getElementById("lib-detail").classList.contains("hidden")) openDetail(updated);
    } catch (error) {
      toast("保存失败：" + error.message, 4000);
    } finally {
      save.disabled = false;
    }
  };
  acts.append(cancel, save);
  box.append(acts);
  modal.append(box);
}
