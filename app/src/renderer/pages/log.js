"use strict";

// 下载日志窗口（?page=log&value=<任务 id>）：只读显示该任务的日志并随状态推送刷新。

function logPage(id) {
  document.body.innerHTML =
    '<div id="log-root" class="log-root">' +
      '<header id="log-bar" class="log-bar">' +
        '<h2>下载日志</h2>' +
        '<span id="log-task-title" class="muted"></span>' +
        '<span class="grow"></span>' +
        '<label class="lib-check log-nodrag"><input type="checkbox" id="log-autoscroll" checked /> 自动滚动</label>' +
        '<button type="button" id="log-copy" class="log-nodrag">复制全部</button>' +
        '<button type="button" id="log-save" class="log-nodrag">保存为文件</button>' +
        '<button type="button" id="log-close" class="log-nodrag">关闭</button>' +
      '</header>' +
      '<main id="log-wrap" class="log-wrap"><pre id="log" class="log-pre"></pre></main>' +
    '</div>';
  let currentText = "";
  const classifyLine = (line) => {
    const lower = String(line || "").toLowerCase();
    if (lower.includes("error:") || lower.startsWith("error") || lower.includes("failed")) return "log-line-error";
    if (lower.includes("warning:") || lower.startsWith("warn")) return "log-line-warn";
    if (lower.startsWith("[download]") || lower.startsWith("[merger]") || lower.startsWith("[vesper]")) return "log-line-phase";
    return "";
  };
  const render = async () => {
    const items = await window.API.getDownloadState();
    const item = (items || []).find((it) => it.metadata?.id === id);
    const titleEl = document.getElementById("log-task-title");
    if (titleEl) titleEl.textContent = item?.metadata?.title || id || "";
    const lines = (item && Array.isArray(item.log) && item.log.length) ? item.log : ["（无日志）"];
    currentText = lines.join("\n");
    const pre = document.getElementById("log");
    pre.replaceChildren();
    for (const line of lines) {
      const span = document.createElement("span");
      const cls = classifyLine(line);
      if (cls) span.className = cls;
      span.textContent = line + "\n";
      pre.append(span);
    }
    if (document.getElementById("log-autoscroll")?.checked) {
      const wrap = document.getElementById("log-wrap");
      if (wrap) wrap.scrollTop = wrap.scrollHeight;
    }
  };
  document.getElementById("log-copy").onclick = async () => {
    try { await window.API.copyText?.(currentText); toast("日志已复制到剪贴板"); } catch {}
  };
  document.getElementById("log-save").onclick = () => {
    const blob = new Blob([currentText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "vesper-log-" + (id || "task") + ".txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  document.getElementById("log-close").onclick = () => window.close();
  render();
  window.API.onDownloadStatus(render);
}
