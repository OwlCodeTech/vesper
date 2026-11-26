"use strict";

// 独立播放器窗口（?page=player&value=<hash>）。

/* ---------- 播放器 / 日志窗口路由 ---------- */
async function playerPage(hash) {
  document.body.innerHTML = `<div id="player-root">
    <div id="player-bar">
      <span id="player-title"></span>
      <span id="player-time"></span>
      <button id="player-prev" class="hidden" title="上一条 (P)">上一条</button>
      <button id="player-next" class="hidden" title="下一条 (N)">下一条</button>
      <span id="player-queue-info" class="hidden"></span>
      <label id="player-autonext-wrap" class="hidden" title="播放结束后自动播放下一条"><input type="checkbox" id="player-autonext" checked /> 连播</label>
      <select id="player-rate" title="播放速度"></select>
      <select id="player-subs" class="hidden" title="字幕"></select>
      <button id="player-pip" class="hidden" title="画中画">画中画</button>
      <button id="player-full" title="全屏 (F)">全屏</button>
      <button id="player-close" title="关闭">关闭</button>
    </div>
    <div id="player-stage"></div>
  </div>`;
  const root = document.getElementById("player-root");
  const stage = document.getElementById("player-stage");
  const queueState = { items: [], index: -1, autonext: localStorage.getItem("vesper-player-autonext") !== "0" };
  const autonextInput = document.getElementById("player-autonext");
  autonextInput.checked = queueState.autonext;
  autonextInput.onchange = () => {
    queueState.autonext = autonextInput.checked;
    localStorage.setItem("vesper-player-autonext", queueState.autonext ? "1" : "0");
  };
  const prevButton = document.getElementById("player-prev");
  const nextButton = document.getElementById("player-next");
  const queueInfo = document.getElementById("player-queue-info");
  const autonextWrap = document.getElementById("player-autonext-wrap");
  const rates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const storedRate = Number(localStorage.getItem("vesper-player-rate") || "1");
  const initialRate = rates.includes(storedRate) ? storedRate : 1;
  const rateSelect = document.getElementById("player-rate");
  for (const value of rates) rateSelect.append(new Option(value + "×", String(value), false, value === initialRate));
  const timeLabel = document.getElementById("player-time");
  let navigationToken = 0;
  let activeMedia = null;

  const updateQueueUi = () => {
    const total = queueState.items.length;
    const position = queueState.index + 1;
    const hasQueue = total > 1 && position > 0;
    prevButton.classList.toggle("hidden", !hasQueue);
    nextButton.classList.toggle("hidden", !hasQueue);
    queueInfo.classList.toggle("hidden", !hasQueue);
    autonextWrap.classList.toggle("hidden", !hasQueue);
    if (hasQueue) queueInfo.textContent = position + " / " + total;
    prevButton.disabled = !hasQueue || queueState.index <= 0;
    nextButton.disabled = !hasQueue || queueState.index >= total - 1;
  };

  const navigate = (step) => {
    const target = queueState.items[queueState.index + step];
    if (target) loadCurrent(target.hash);
  };
  prevButton.onclick = () => navigate(-1);
  nextButton.onclick = () => navigate(1);

  async function loadCurrent(hash) {
    const token = ++navigationToken;
    const item = await fetchViaEvent(
      () => window.API.getLibraryItem(hash),
      (h) => window.API.onLibraryItemFetched(h),
      () => window.API.removeOnLibraryItemFetched(),
      (value) => value,
    );
    if (token !== navigationToken) return;
    if (!item || !item.filename) {
      stage.innerHTML = '<p id="player-error">未找到媒体条目。</p>';
      return;
    }
    const queue = await window.API.getPlaybackQueue(hash).catch(() => []);
    if (token !== navigationToken) return;
    queueState.items = Array.isArray(queue) && queue.length ? queue : [{ hash: item.hash, title: item.title, filename: item.filename }];
    queueState.index = queueState.items.findIndex((entry) => entry.hash === hash);
    updateQueueUi();

    const title = item.title || item.filename;
    document.title = title;
    document.getElementById("player-title").textContent = title;
    activeMedia = null;
    const src = fileUrl(item.filename);
    const kind = mediaKind(item.filename);
    timeLabel.classList.remove("hidden");
    rateSelect.classList.remove("hidden");
    document.getElementById("player-subs").classList.add("hidden");
    document.getElementById("player-pip").classList.add("hidden");
    stage.replaceChildren();

    if (kind === "image") {
      const img = document.createElement("img");
      img.alt = "";
      img.src = src;
      img.onerror = () => { stage.innerHTML = '<p id="player-error">无法加载图片</p>'; };
      stage.append(img);
      rateSelect.classList.add("hidden");
      timeLabel.classList.add("hidden");
      timeLabel.textContent = "";
      return;
    }

    const media = document.createElement(kind === "audio" ? "audio" : "video");
    media.controls = true;
    media.autoplay = true;
    media.playsInline = true;
    media.src = src;
    media.playbackRate = Number(rateSelect.value) || 1;
    media.onerror = () => { stage.innerHTML = '<p id="player-error">无法加载文件：<br>' + esc(item.filename) + "</p>"; };
    stage.append(media);
    activeMedia = media;
    rateSelect.onchange = () => {
      media.playbackRate = Number(rateSelect.value) || 1;
      localStorage.setItem("vesper-player-rate", rateSelect.value);
    };
    const updateTime = () => {
      const total = Number(media.duration) || 0;
      const current = Number(media.currentTime) || 0;
      timeLabel.textContent = fmtDuration(current) + (total ? " / " + fmtDuration(total) : "");
    };
    media.addEventListener("timeupdate", updateTime);
    media.addEventListener("loadedmetadata", updateTime);
    media.addEventListener("ended", () => {
      if (queueState.autonext) navigate(1);
    });
    updateTime();

    if (kind === "video") {
      const pipButton = document.getElementById("player-pip");
      if (media.requestPictureInPicture) {
        pipButton.classList.remove("hidden");
        pipButton.onclick = () => media.requestPictureInPicture().catch(() => {});
      }
      window.API.getSubtitleTracks(item.id).then((tracks) => {
        if (token !== navigationToken || !media.isConnected) return;
        const usable = (Array.isArray(tracks) ? tracks : []).filter((track) => Array.isArray(track.cues) && track.cues.length);
        if (!usable.length) return;
        const select = document.getElementById("player-subs");
        select.replaceChildren();
        select.classList.remove("hidden");
        select.append(new Option("字幕：关闭", "-1", true, true));
        const elements = [];
        for (let index = 0; index < usable.length; index++) {
          const track = usable[index];
          const element = document.createElement("track");
          element.kind = "subtitles";
          element.label = track.lang + (track.source ? " · " + track.source : "");
          element.srclang = track.lang || "und";
          element.src = window.PlayerTools.dataUrlForVtt(track.cues);
          media.append(element);
          elements.push(element);
          select.append(new Option(element.label, String(index)));
        }
        select.onchange = () => {
          const selected = Number(select.value);
          elements.forEach((element, index) => {
            try { element.track.mode = index === selected ? "showing" : "disabled"; } catch {}
          });
        };
      }).catch(() => {});
    }
  }

  document.getElementById("player-close").onclick = () => window.close();
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else root.requestFullscreen?.().catch(() => {});
  };
  document.getElementById("player-full").onclick = toggleFullscreen;
  await loadCurrent(hash);

  document.addEventListener("keydown", (event) => {
    const target = event.target;
    if (target && typeof target.closest === "function" && target.closest("select,button,input,textarea")) return;
    const key = event.key.toLowerCase();
    const media = activeMedia;
    if (event.code === "Space") {
      event.preventDefault();
      if (!media) return;
      if (media.paused) media.play().catch(() => {});
      else media.pause();
    } else if (event.key === "ArrowLeft") {
      if (!media) return;
      event.preventDefault();
      media.currentTime = Math.max(0, media.currentTime - (event.shiftKey ? 30 : 5));
    } else if (event.key === "ArrowRight") {
      if (!media) return;
      event.preventDefault();
      media.currentTime = media.currentTime + (event.shiftKey ? 30 : 5);
    } else if (event.key === "ArrowUp") {
      if (!media) return;
      event.preventDefault();
      media.volume = Math.min(1, media.volume + 0.05);
    } else if (event.key === "ArrowDown") {
      if (!media) return;
      event.preventDefault();
      media.volume = Math.max(0, media.volume - 0.05);
    } else if (key === "m") {
      if (!media) return;
      media.muted = !media.muted;
    } else if (key === "f") {
      toggleFullscreen();
    } else if (key === "n") {
      event.preventDefault();
      navigate(1);
    } else if (key === "p") {
      event.preventDefault();
      navigate(-1);
    } else if (event.key === "Escape" && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  });
}
