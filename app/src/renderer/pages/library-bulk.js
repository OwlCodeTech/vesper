"use strict";

// 媒体库多选与批量操作：批量标签、拖放导入、批量检查与重新定位。

function toggleSelect(hash, checked) {
  if (checked) state.lib.selected.add(hash); else state.lib.selected.delete(hash);
  updateBulkBar();
}

function updateBulkBar() {
  const bar = document.getElementById("lib-bulk");
  if (!bar) return;
  const count = state.lib.selected.size;
  bar.classList.toggle("hidden", !state.lib.selecting);
  document.getElementById("lib-bulk-count").textContent = "已选择 " + count + " 项";
  document.getElementById("lib-select-toggle").classList.toggle("active", state.lib.selecting);
}

function openBulkTags() {
  const count = state.lib.selected.size;
  if (!count) { toast("请先选择媒体"); return; }
  const selectedItems = state.lib.items.filter((item) => state.lib.selected.has(item.hash));
  const modal = document.getElementById("lib-modal");
  modal.classList.remove("hidden");
  modal.replaceChildren();
  const box = el('<div class="lib-modal-box" style="width:720px"></div>');
  box.append(el("<h3>批量编辑标签与分类</h3>"));
  box.append(el('<div class="muted" style="margin-bottom:10px">将应用到已选择的 ' + count + ' 项。默认追加，可在下方逐项取消。</div>'));
  box.append(el('<div><label>要添加的标签（逗号分隔）</label><input id="bulk-tags" placeholder="课程, 收藏" /></div>'));
  box.append(el('<div><label>要添加的分类（逗号分隔）</label><input id="bulk-cats" placeholder="学习, 音乐" /></div>'));
  box.append(el('<label class="lib-check" style="margin-top:10px"><input type="checkbox" id="bulk-replace" /> 替换原有标签与分类（谨慎）</label>'));
  box.append(el('<div id="bulk-preview" class="muted" style="margin:8px 0"></div>'));
  box.append(el('<div id="bulk-diff-list" class="preview-items" style="max-height:38vh"></div>'));
  const acts = el('<div class="lib-modal-actions"></div>');
  const cancel = el("<button>取消</button>");
  cancel.onclick = () => modal.classList.add("hidden");
  const apply = el('<button class="primary" disabled>确认应用到已勾选项</button>');
  acts.append(cancel, apply);
  box.append(acts);
  modal.append(box);
  const selection = new Map(selectedItems.map((item) => [item.hash, true]));
  const refresh = () => {
    const parseList = (value) => value.split(/[,，]/).map((part) => part.trim()).filter(Boolean);
    const tags = parseList(document.getElementById("bulk-tags").value);
    const categories = parseList(document.getElementById("bulk-cats").value);
    const mode = document.getElementById("bulk-replace").checked ? "replace" : "append";
    const diff = window.BulkDiff.computeBulkDiff(selectedItems, { tags, categories, mode });
    const checked = diff.rows.filter((row) => row.changed && selection.get(row.hash) !== false).length;
    document.getElementById("bulk-preview").textContent = "模式：" + (mode === "replace" ? "替换" : "追加") + "；有变化 " + diff.changedCount + " 项，无变化 " + diff.unchangedCount + " 项，将应用 " + checked + " 项。";
    apply.textContent = "确认应用到 " + checked + " 项";
    const list = document.getElementById("bulk-diff-list");
    list.replaceChildren();
    diff.rows.forEach((row) => {
      const card = el('<div class="diff-row"></div>');
      const check = el('<input type="checkbox" />');
      check.checked = selection.get(row.hash) !== false && row.changed;
      check.disabled = !row.changed;
      check.onchange = () => { selection.set(row.hash, check.checked); refresh(); };
      const body = el('<div class="grow" style="min-width:0"></div>');
      body.append(el('<div class="title">' + esc(row.title) + '</div>'));
      const tagsLine = el('<div class="muted"></div>');
      tagsLine.textContent = "标签：" + (row.beforeTags.join(", ") || "无") + " → " + (row.nextTags.join(", ") || "无");
      const catsLine = el('<div class="muted"></div>');
      catsLine.textContent = "分类：" + (row.beforeCategories.join(", ") || "无") + " → " + (row.nextCategories.join(", ") || "无");
      body.append(tagsLine, catsLine);
      card.append(check, body);
      list.append(card);
    });
    apply.disabled = diff.rows.filter((row) => row.changed && selection.get(row.hash) !== false).length === 0;
    apply.onclick = async () => {
      const chosen = diff.rows.filter((row) => row.changed && selection.get(row.hash) !== false);
      if (!chosen.length) return;
      apply.disabled = true;
      try {
        await window.API.updateLibraryItems(chosen.map((row) => ({ hash: row.hash, tags: row.nextTags, categories: row.nextCategories })));
        modal.classList.add("hidden");
        toast("已更新 " + chosen.length + " 项的标签与分类");
        state.lib.selected.clear();
        state.lib.selecting = false;
        await loadLibraryFacets();
        await loadLibrary();
      } catch (error) { toast("批量编辑失败：" + error.message, 4000); apply.disabled = false; }
    };
  };
  document.getElementById("bulk-tags").addEventListener("input", refresh);
  document.getElementById("bulk-cats").addEventListener("input", refresh);
  document.getElementById("bulk-replace").addEventListener("change", refresh);
  refresh();
}

function bindLibraryDrop() {
  const view = document.getElementById("library");
  const overlay = document.getElementById("lib-drop-overlay");
  if (!view || !overlay) return;
  let depth = 0;
  const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");
  view.addEventListener("dragenter", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth += 1;
    overlay.classList.remove("hidden");
  });
  view.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  });
  view.addEventListener("dragleave", (event) => {
    if (!hasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) overlay.classList.add("hidden");
  });
  view.addEventListener("drop", async (event) => {
    event.preventDefault();
    depth = 0;
    overlay.classList.add("hidden");
    const paths = [];
    for (const file of Array.from(event.dataTransfer?.files || [])) {
      try {
        const filePath = await window.API.getFileDropPath(file);
        if (filePath) paths.push(filePath);
      } catch {}
    }
    if (!paths.length) { toast("拖入内容中没有可导入的本地文件", 4000); return; }
    try {
      const expanded = await window.API.expandMediaPaths(paths);
      if (!expanded || !expanded.length) { toast("文件夹中没有找到支持的媒体文件", 4000); return; }
      await importMedia(expanded);
    } catch (error) {
      toast("读取拖入文件失败：" + error.message, 4000);
    }
  });
}

async function bulkUpdate(patch) {
  const hashes = [...state.lib.selected];
  if (!hashes.length) return;
  await window.API.updateLibraryItems(hashes.map((hash) => ({ hash, ...patch })));
  toast("已更新 " + hashes.length + " 项");
  await loadLibrary();
}

function selectCurrentPage() {
  if (!state.lib.selecting) return;
  const visible = state.lib.items.filter((item) => state.lib.type === "all" || mediaKind(item.filename) === state.lib.type);
  for (const item of visible) state.lib.selected.add(item.hash);
  updateBulkBar();
  renderLibrary();
  toast("已选择本页 " + visible.length + " 项", 2600);
}

async function bulkCheckFiles() {
  const hashes = [...state.lib.selected];
  if (!hashes.length) return;
  let ok = 0, missing = 0, failed = 0;
  const patches = [];
  for (const hash of hashes) {
    const item = state.lib.items.find((entry) => entry.hash === hash);
    if (!item?.filename) { missing += 1; patches.push({ hash, file_missing: 1 }); continue; }
    try {
      const exists = await window.API.validateFileExists(item.filename);
      if (exists) ok += 1; else missing += 1;
      if ((item.file_missing ? 1 : 0) !== (exists ? 0 : 1)) patches.push({ hash, file_missing: exists ? 0 : 1 });
    } catch { failed += 1; }
  }
  if (patches.length) await window.API.updateLibraryItems(patches);
  toast("检查完成：存在 " + ok + "，缺失 " + missing + (failed ? "，失败 " + failed : ""), 4500);
  await loadLibrary();
}

async function bulkRelocate() {
  const hashes = [...state.lib.selected];
  if (!hashes.length) return;
  let done = 0, failed = 0;
  for (const hash of hashes) {
    try { const result = await window.API.relocateLibraryFile(hash); if (result) done++; else break; }
    catch { failed++; }
  }
  if (done) toast("已重新定位 " + done + " 项" + (failed ? "，失败 " + failed : ""));
  await loadLibrary();
}

async function openRelocationScan() {
  const folder = await window.API.selectRelocationFolder();
  if (!folder) return;
  const results = await window.API.findMissingFiles(folder);
  if (!results || !results.length) { toast("没有标记为缺失的文件"); return; }
  renderRelocationResults(results);
}

function renderRelocationResults(results) {
  const modal = document.getElementById("lib-modal");
  modal.classList.remove("hidden");
  modal.replaceChildren();
  const box = el('<div class="lib-modal-box" style="width:680px"></div>');
  box.append(el("<h3>扫描丢失文件</h3>"));
  const matched = results.filter((r) => r.match && !r.ambiguous);
  const ambiguous = results.filter((r) => r.match && r.ambiguous);
  const missing = results.filter((r) => !r.match);
  box.append(el('<div class="muted" style="margin-bottom:8px">可自动匹配 ' + matched.length + " · 需确认 " + ambiguous.length + " · 未找到 " + missing.length + "</div>"));
  const list = el('<div class="preview-items" style="max-height:46vh"></div>');
  for (const entry of results) {
    const row = el('<div class="preview-item"></div>');
    const check = el('<input type="checkbox" />');
    check.checked = Boolean(entry.match && !entry.ambiguous);
    check.disabled = !entry.match || entry.ambiguous;
    entry.selected = check.checked;
    check.onchange = () => { entry.selected = check.checked; };
    row.append(check);
    const label = el('<div class="grow" style="min-width:0"></div>');
    label.append(el('<div class="title">' + esc(entry.title || entry.expected) + "</div>"));
    label.append(el('<div class="muted">' + (entry.match ? (entry.ambiguous ? "需确认 · " : "匹配 · ") + esc(entry.match.path) : "未找到同名文件") + "</div>"));
    row.append(label);
    list.append(row);
  }
  box.append(list);
  const acts = el('<div class="lib-modal-actions"></div>');
  const cancel = el("<button>关闭</button>");
  cancel.onclick = () => modal.classList.add("hidden");
  const apply = el('<button class="primary">应用匹配</button>');
  apply.disabled = !matched.length;
  apply.onclick = async () => {
    const selected = results.filter((entry) => entry.selected && entry.match);
    if (!selected.length) return;
    const applied = await window.API.applyRelocation(selected);
    modal.classList.add("hidden");
    toast("已重新关联 " + (applied?.applied?.length || 0) + " 项");
    await loadLibrary();
  };
  acts.append(cancel, apply);
  box.append(acts);
  modal.append(box);
}
