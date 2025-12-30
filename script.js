/* script.js — versão final completa
 *
 * Recursos implementados:
 * - Importar pastas (webkitdirectory) e organizar em álbuns (raiz + subpastas)
 * - Extrair capa via ID3/APIC (jsmediatags) quando disponível e usar como vinil giratório
 * - Gerar capa fallback com cor + letra quando não houver APIC
 * - Reordenação por drag & drop de álbuns e faixas
 * - Playlist: play/pause, prev/next, seek, volume, playbackRate, repeat modes
 * - Espectrograma circular compacto, cor influenciada por tom estimado
 * - Taiko (mini-game) full-width, notas surgem no canto direito e se movem para a esquerda
 * - Taiko com partículas, textos flutuantes, dificuldades (relax, normal, hard, expert)
 * - Estimativa assíncrona de BPM e Tom (Meyda + heurística leve) com trabalho limitado para evitar travamentos
 * - Destaque visual no sidebar para álbum e faixa atual
 * - Removidas opções de edição (botões e menu de contexto de edição)
 *
 * Observações:
 * - Bibliotecas externas: jsmediatags (para ID3/APIC) e Meyda (para chroma)
 * - A análise de BPM/key é heurística e pode demorar alguns instantes; é executada de forma assíncrona e limitada.
 */

/* ---------- Estado global ---------- */
const state = {
  albums: [], // {id, name, coverUrl, tracks: [{id,name,url,duration,artist,album,pictureUrl,_file,ignored}], collapsed}
  playlistOrder: [], // [{albumId, trackId}]
  currentIndex: -1,
  audio: null,
  audioCtx: null,
  analyser: null,
  sourceNode: null,
  dataArray: null,
  specIntensity: 1.2,
  repeatMode: "none",
  taiko: {
    score: 0,
    combo: 1,
    highscore: 0,
    accuracy: 0,
    difficulty: "normal",
    bpm: 120,
    key: null,
  },
  dragging: null,
  ignoredItems: new Set(),
};

/* ---------- Elementos DOM ---------- */
const elements = {
  inputFolders: document.getElementById("input-folders"),
  btnAddFolders: document.getElementById("btn-add-folders"),
  btnClear: document.getElementById("btn-clear"),
  albumsList: document.getElementById("albums-list"),
  seek: document.getElementById("seek"),
  currentTime: document.getElementById("current-time"),
  duration: document.getElementById("duration"),
  volume: document.getElementById("volume"),
  volumePercent: document.getElementById("volume-percent"),
  playbackRate: document.getElementById("playbackRate"),
  btnPrev: document.getElementById("btn-prev"),
  btnPlay: document.getElementById("btn-play"),
  btnNext: document.getElementById("btn-next"),
  spectrum: document.getElementById("spectrum"),
  artwork: document.getElementById("artwork"),
  vinylImg: document.getElementById("vinyl-img"),
  trackTitle: document.getElementById("track-title"),
  trackAlbum: document.getElementById("track-album"),
  trackMeta: document.getElementById("track-meta"),
  clockTime: document.getElementById("clock-time"),
  clockEnd: document.getElementById("clock-end"),
  repeatMode: document.getElementById("repeat-mode"),
  modalHelp: document.getElementById("modal-help"),
  helpClose: document.getElementById("help-close"),
  btnHelp: document.getElementById("btn-help"),
  modalSettings: document.getElementById("modal-settings"),
  settingsClose: document.getElementById("settings-close"),
  btnSettings: document.getElementById("btn-settings"),
  specIntensity: document.getElementById("spec-intensity"),
  taikoCanvas: document.getElementById("taiko-canvas"),
  score: document.getElementById("score"),
  combo: document.getElementById("combo"),
  highscore: document.getElementById("highscore"),
  accuracy: document.getElementById("accuracy"),
  taikoDifficulty: document.getElementById("taiko-difficulty"),
  taikoParticlesToggle: document.getElementById("taiko-particles"),
};

/* ---------- Inicialização ---------- */
window.addEventListener("DOMContentLoaded", () => {
  setupAudio();
  bindUI();
  startClock();
  drawSpectrumLoop();
  drawTaikoLoop();
});

/* ---------- Áudio e Analyser ---------- */
function setupAudio() {
  state.audio = new Audio();
  state.audio.preload = "metadata";
  state.audio.crossOrigin = "anonymous";

  state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  state.analyser = state.audioCtx.createAnalyser();
  state.analyser.fftSize = 2048;
  state.dataArray = new Uint8Array(state.analyser.frequencyBinCount);

  state.sourceNode = state.audioCtx.createMediaElementSource(state.audio);
  state.sourceNode.connect(state.analyser);
  state.analyser.connect(state.audioCtx.destination);

  if ("mediaSession" in navigator) {
    navigator.mediaSession.setActionHandler("play", () => play());
    navigator.mediaSession.setActionHandler("pause", () => pause());
    navigator.mediaSession.setActionHandler("previoustrack", () =>
      previousTrack()
    );
    navigator.mediaSession.setActionHandler("nexttrack", () => nextTrack());
    navigator.mediaSession.setActionHandler("seekforward", () => seekBy(5));
    navigator.mediaSession.setActionHandler("seekbackward", () => seekBy(-5));
  }

  state.audio.addEventListener("ended", onEnded);
  state.audio.addEventListener("timeupdate", onTimeUpdate);
  state.audio.addEventListener("loadedmetadata", onLoadedMetadata);
}

/* ---------- Bind UI ---------- */
function bindUI() {
  elements.btnAddFolders.addEventListener("click", () =>
    elements.inputFolders.click()
  );
  elements.inputFolders.addEventListener("change", onFoldersSelected);
  elements.btnClear.addEventListener("click", clearPlaylist);

  elements.seek.addEventListener("input", (e) => {
    const frac = e.target.value / 1000;
    if (state.audio.duration > 0)
      state.audio.currentTime = frac * state.audio.duration;
  });

  elements.volume.addEventListener("input", (e) => {
    state.audio.volume = parseFloat(e.target.value);
    updateVolumePercent();
  });
  updateVolumePercent();

  elements.playbackRate.addEventListener("change", (e) => {
    state.audio.playbackRate = parseFloat(e.target.value);
  });

  elements.btnPlay.addEventListener("click", () => {
    if (state.audio.paused) play();
    else pause();
  });
  elements.btnPrev.addEventListener("click", previousTrack);
  elements.btnNext.addEventListener("click", nextTrack);

  elements.repeatMode.addEventListener("change", (e) => {
    state.repeatMode = e.target.value;
  });

  elements.btnHelp.addEventListener("click", () =>
    elements.modalHelp.classList.remove("hidden")
  );
  elements.helpClose.addEventListener("click", () =>
    elements.modalHelp.classList.add("hidden")
  );

  elements.btnSettings.addEventListener("click", () =>
    elements.modalSettings.classList.remove("hidden")
  );
  elements.settingsClose.addEventListener("click", () =>
    elements.modalSettings.classList.add("hidden")
  );
  elements.specIntensity.addEventListener("input", (e) => {
    state.specIntensity = parseFloat(e.target.value);
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === " ") {
      e.preventDefault();
      state.audio.paused ? play() : pause();
    } else if (e.key === "ArrowRight") seekBy(5);
    else if (e.key === "ArrowLeft") seekBy(-5);
    else if (e.key === "ArrowUp") adjustVolume(+0.05);
    else if (e.key === "ArrowDown") adjustVolume(-0.05);
    else if (e.key.toLowerCase() === "f") taikoHit("blue");
    else if (e.key.toLowerCase() === "j") taikoHit("orange");
  });

  // Remove context menu editing; keep default browser behavior for other areas
  // Drag & drop handlers are attached in renderAlbums for album headers and tracks

  elements.taikoDifficulty.addEventListener("change", (e) => {
    state.taiko.difficulty = e.target.value;
    taikoState.lastGen = state.audio.currentTime || 0;
  });
}

/* ---------- Pasta -> Álbuns (regras solicitadas) ----------
 - Detecta raiz comum
 - Arquivos diretamente na raiz viram um álbum com o nome da raiz
 - Subpastas que contêm arquivos viram álbuns separados
 - Pastas vazias são ignoradas
*/
function onFoldersSelected(e) {
  const files = Array.from(e.target.files);
  const audioFiles = files.filter(
    (f) =>
      /^audio\//.test(f.type) || /\.(mp3|m4a|ogg|wav|flac|aac)$/i.test(f.name)
  );
  if (!audioFiles.length) return;

  const paths = audioFiles.map((f) =>
    (f.webkitRelativePath || f.name).split("/")
  );
  let commonLen = 0;
  const first = paths[0];
  for (let i = 0; i < first.length; i++) {
    const seg = first[i];
    if (paths.every((p) => p[i] === seg)) commonLen++;
    else break;
  }
  const rootName = first.slice(0, commonLen).join("/") || first[0];

  const foldersMap = new Map();
  for (const file of audioFiles) {
    const parts = (file.webkitRelativePath || file.name).split("/");
    const relative = parts.slice(commonLen);
    let albumName;
    if (relative.length === 1) {
      albumName = rootName;
    } else {
      albumName = relative[0] || rootName;
    }
    if (!foldersMap.has(albumName)) foldersMap.set(albumName, []);
    foldersMap.get(albumName).push(file);
  }

  for (const [albumName, filesArr] of foldersMap.entries()) {
    if (!filesArr.length) continue;
    const albumId = genId();
    const album = {
      id: albumId,
      name: albumName,
      coverUrl: "",
      tracks: [],
      collapsed: false,
    };
    state.albums.push(album);

    filesArr.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true })
    );
    for (const file of filesArr) {
      const trackId = genId();
      const url = URL.createObjectURL(file);
      const track = {
        id: trackId,
        name: file.name.replace(/\.[^.]+$/, ""),
        url,
        duration: 0,
        artist: "",
        album: albumName,
        pictureUrl: "",
        ignored: false,
        _file: file,
      };
      album.tracks.push(track);

      // read APIC (cover) and set album cover from first found
      readPictureFromFile(file)
        .then((pic) => {
          if (pic && !album.coverUrl) {
            album.coverUrl = pic;
            renderAlbums();
          }
        })
        .catch(() => {});

      getDuration(url).then((d) => {
        track.duration = d;
        renderAlbums();
        updateClockEnd();
      });
    }

    if (!album.coverUrl) album.coverUrl = generateColorDataUrl(album.name);
  }

  rebuildPlaylistOrder();
  renderAlbums();
  if (state.currentIndex === -1 && state.playlistOrder.length) loadIndex(0);
  updateClockEnd();
}

/* ---------- Ler imagem embutida (ID3/APIC via jsmediatags) ---------- */
function readPictureFromFile(file) {
  return new Promise((resolve) => {
    try {
      window.jsmediatags.read(file, {
        onSuccess: (tag) => {
          if (tag.tags && tag.tags.picture) {
            const pic = tag.tags.picture;
            const base64 = arrayBufferToBase64(pic.data);
            resolve(`data:${pic.format};base64,${base64}`);
          } else {
            resolve(null);
          }
        },
        onError: () => resolve(null),
      });
    } catch {
      resolve(null);
    }
  });
}
function arrayBufferToBase64(buffer) {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/* ---------- Duração ---------- */
function getDuration(url) {
  return new Promise((resolve) => {
    const a = new Audio();
    a.src = url;
    a.preload = "metadata";
    a.addEventListener("loadedmetadata", () =>
      resolve(isFinite(a.duration) ? a.duration : 0)
    );
    a.addEventListener("error", () => resolve(0));
  });
}

/* ---------- Render albums & tracks (drag reorder albums + tracks) ---------- */
function renderAlbums() {
  elements.albumsList.innerHTML = "";
  const current = currentTrack();
  for (const album of state.albums) {
    const total = album.tracks.reduce(
      (acc, t) => acc + (t.ignored ? 0 : t.duration || 0),
      0
    );
    const albumEl = document.createElement("div");
    albumEl.className = "album" + (album.collapsed ? "" : " open");
    albumEl.dataset.albumId = album.id;
    albumEl.draggable = true;

    const header = document.createElement("div");
    header.className = "album-header";
    if (current && current.album === album.name)
      header.classList.add("active-album");
    header.addEventListener("click", () => {
      album.collapsed = !album.collapsed;
      renderAlbums();
    });
    header.addEventListener("dragstart", (e) =>
      onDragStart(e, { type: "album", albumId: album.id })
    );
    header.addEventListener("dragover", (e) => onDragOver(e));
    header.addEventListener("drop", (e) =>
      onDrop(e, { type: "album", albumId: album.id })
    );

    const img = document.createElement("img");
    img.className = "album-cover";
    img.src = album.coverUrl || generateColorDataUrl(album.name);
    img.alt = "Capa";
    header.appendChild(img);

    const titleWrap = document.createElement("div");
    const title = document.createElement("div");
    title.className = "album-title";
    title.textContent = album.name;
    const meta = document.createElement("div");
    meta.className = "album-meta";
    meta.textContent = `${
      album.tracks.filter((t) => !t.ignored).length
    } faixas • ${formatTime(total, true)}`;
    titleWrap.appendChild(title);
    titleWrap.appendChild(meta);
    header.appendChild(titleWrap);

    const actions = document.createElement("div");
    actions.className = "album-actions";
    const btnPlay = document.createElement("button");
    btnPlay.className = "btn";
    btnPlay.textContent = "▶";
    btnPlay.addEventListener("click", (ev) => {
      ev.stopPropagation();
      playAlbum(album.id);
    });
    actions.appendChild(btnPlay);
    header.appendChild(actions);

    albumEl.appendChild(header);

    const tracksEl = document.createElement("div");
    tracksEl.className = "album-tracks";
    for (const track of album.tracks) {
      const trackEl = document.createElement("div");
      trackEl.className = "track";
      trackEl.dataset.trackId = track.id;
      trackEl.draggable = true;

      const dragDot = document.createElement("div");
      dragDot.textContent = "⋮";
      dragDot.style.color = "#5a6b86";
      trackEl.appendChild(dragDot);

      const nameEl = document.createElement("div");
      nameEl.textContent = track.name;
      trackEl.appendChild(nameEl);

      const timeEl = document.createElement("div");
      timeEl.className = "track-time";
      timeEl.textContent = formatTime(track.duration || 0);
      trackEl.appendChild(timeEl);

      const durEl = document.createElement("div");
      durEl.className = "track-duration";
      durEl.textContent = track.artist || "";
      trackEl.appendChild(durEl);

      // highlight current track
      if (current && current.id === track.id)
        trackEl.classList.add("active-track");

      trackEl.addEventListener("click", () => {
        const idx = indexFromIds(album.id, track.id);
        if (idx !== -1) {
          loadIndex(idx);
          play();
        }
      });

      trackEl.addEventListener("dragstart", (e) =>
        onDragStart(e, { type: "track", albumId: album.id, trackId: track.id })
      );
      trackEl.addEventListener("dragover", (e) => onDragOver(e));
      trackEl.addEventListener("drop", (e) =>
        onDrop(e, { type: "track", albumId: album.id, trackId: track.id })
      );

      tracksEl.appendChild(trackEl);
    }
    albumEl.appendChild(tracksEl);

    elements.albumsList.appendChild(albumEl);
  }
}

/* ---------- Drag & Drop (albums + tracks) ---------- */
function onDragStart(e, payload) {
  state.dragging = payload;
  try {
    e.dataTransfer.setData("text/plain", JSON.stringify(payload));
    e.dataTransfer.effectAllowed = "move";
  } catch {}
  const ghost = document.createElement("div");
  ghost.className = "drag-ghost";
  e.target.appendChild(ghost);
  setTimeout(() => {
    try {
      e.target.removeChild(ghost);
    } catch {}
  }, 400);
}
function onDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
}
function onDrop(e, target) {
  e.preventDefault();
  const src =
    state.dragging || JSON.parse(e.dataTransfer.getData("text/plain") || "{}");
  if (!src.type) return;

  if (src.type === "album" && target.type === "album") {
    const fromIdx = state.albums.findIndex((a) => a.id === src.albumId);
    const toIdx = state.albums.findIndex((a) => a.id === target.albumId);
    if (fromIdx !== -1 && toIdx !== -1 && fromIdx !== toIdx) {
      const [moved] = state.albums.splice(fromIdx, 1);
      state.albums.splice(toIdx, 0, moved);
      rebuildPlaylistOrder();
      renderAlbums();
      updateClockEnd();
    }
  }

  if (src.type === "track") {
    const fromAlbum = state.albums.find((a) => a.id === src.albumId);
    const toAlbum = state.albums.find((a) => a.id === target.albumId);
    if (!fromAlbum || !toAlbum) return;
    const fromIdx = fromAlbum.tracks.findIndex((t) => t.id === src.trackId);
    let toIdx = toAlbum.tracks.findIndex((t) => t.id === target.trackId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = fromAlbum.tracks.splice(fromIdx, 1);
    toAlbum.tracks.splice(toIdx, 0, moved);
    rebuildPlaylistOrder();
    renderAlbums();
    updateClockEnd();
  }
  state.dragging = null;
}

/* ---------- Playlist utilities ---------- */
function rebuildPlaylistOrder() {
  const order = [];
  for (const album of state.albums) {
    for (const track of album.tracks) {
      if (!track.ignored) order.push({ albumId: album.id, trackId: track.id });
    }
  }
  state.playlistOrder = order;
}
function indexFromIds(albumId, trackId) {
  return state.playlistOrder.findIndex(
    (x) => x.albumId === albumId && x.trackId === trackId
  );
}
function loadIndex(index) {
  if (index < 0 || index >= state.playlistOrder.length) return;
  state.currentIndex = index;
  const ids = state.playlistOrder[index];
  const album = state.albums.find((a) => a.id === ids.albumId);
  const track = album?.tracks.find((t) => t.id === ids.trackId);
  if (!track) return;

  // reset taiko state so notes don't carry over
  taikoState.notes = [];
  taikoState.particles = [];
  taikoState.floatingTexts = [];
  taikoState.lastGen = 0;

  state.audio.src = track.url;
  state.audio.playbackRate = parseFloat(elements.playbackRate.value);
  state.audio.volume = parseFloat(elements.volume.value);
  updateNowPlayingUI(track);

  // extract APIC for vinyl and estimate BPM/key (non-blocking)
  readPictureFromFile(track._file)
    .then((pic) => {
      if (pic) {
        elements.vinylImg.src = pic;
        elements.vinylImg.style.opacity = "1";
      } else {
        elements.vinylImg.src = "";
        elements.vinylImg.style.opacity = "0";
      }
    })
    .catch(() => {
      elements.vinylImg.src = "";
      elements.vinylImg.style.opacity = "0";
    });

  // estimate BPM/key asynchronously but limit work to avoid blocking
  estimateBPMAndKey(track._file)
    .then(({ bpm, key }) => {
      if (bpm) state.taiko.bpm = Math.round(bpm);
      state.taiko.key = key || null;
      updateNowPlayingUI(track);
    })
    .catch(() => {
      /* ignore */
    });

  rebuildPlaylistOrder();
  renderAlbums();
}
function playAlbum(albumId) {
  const album = state.albums.find((a) => a.id === albumId);
  if (!album) return;
  for (let i = 0; i < state.playlistOrder.length; i++) {
    if (state.playlistOrder[i].albumId === albumId) {
      loadIndex(i);
      play();
      return;
    }
  }
}

/* ---------- Playback controls ---------- */
function play() {
  state.audioCtx.resume();
  state.audio.play();
  elements.btnPlay.textContent = "⏸";
}
function pause() {
  state.audio.pause();
  elements.btnPlay.textContent = "▶️";
}
function previousTrack() {
  const prev = computePrevIndex();
  if (prev !== null) {
    loadIndex(prev);
    play();
  }
}
function nextTrack() {
  const next = computeNextIndex();
  if (next !== null) {
    loadIndex(next);
    play();
  }
}
function computePrevIndex() {
  if (state.currentIndex <= 0) {
    if (state.repeatMode === "playlist") return state.playlistOrder.length - 1;
    return 0;
  }
  if (state.repeatMode === "album") {
    const currIds = state.playlistOrder[state.currentIndex];
    for (let i = state.currentIndex - 1; i >= 0; i--)
      if (state.playlistOrder[i].albumId === currIds.albumId) return i;
    for (let i = state.playlistOrder.length - 1; i >= 0; i--)
      if (state.playlistOrder[i].albumId === currIds.albumId) return i;
    return state.currentIndex;
  }
  return state.currentIndex - 1;
}
function computeNextIndex() {
  if (state.currentIndex >= state.playlistOrder.length - 1) {
    if (state.repeatMode === "playlist") return 0;
    return state.currentIndex;
  }
  if (state.repeatMode === "track") return state.currentIndex;
  if (state.repeatMode === "album") {
    const currIds = state.playlistOrder[state.currentIndex];
    for (let i = state.currentIndex + 1; i < state.playlistOrder.length; i++)
      if (state.playlistOrder[i].albumId === currIds.albumId) return i;
    for (let i = 0; i < state.playlistOrder.length; i++)
      if (state.playlistOrder[i].albumId === currIds.albumId) return i;
    return state.currentIndex;
  }
  return state.currentIndex + 1;
}
function onEnded() {
  const next = computeNextIndex();
  if (next !== null) {
    loadIndex(next);
    play();
  }
}
function onTimeUpdate() {
  const d = state.audio.duration || 0;
  const c = state.audio.currentTime || 0;
  elements.seek.value = d ? Math.floor((c / d) * 1000) : 0;
  elements.currentTime.textContent = formatTime(c);
  elements.duration.textContent = formatTime(d);
  updateClockEnd();
}
function onLoadedMetadata() {
  updateClockEnd();
}

/* ---------- Now Playing UI & MediaSession ---------- */
function updateNowPlayingUI(track) {
  elements.trackTitle.textContent = track.name || "—";
  elements.trackAlbum.textContent = track.album || "—";
  elements.trackMeta.textContent = `BPM: ${state.taiko.bpm || "—"} • Tom: ${
    state.taiko.key || "—"
  } • Duração: ${formatTime(track.duration || state.audio.duration || 0)}`;
  const art =
    track.pictureUrl ||
    findAlbumCover(track.album) ||
    generateColorDataUrl(track.album || track.name);
  elements.artwork.src = art;
  // highlight sidebar
  renderAlbums();
}
function updateMediaSession(track, album) {
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.name,
    artist: track.artist || "",
    album: album?.name || track.album || "",
    artwork: [
      {
        src:
          findAlbumCover(track.album) ||
          generateColorDataUrl(track.album || track.name),
        sizes: "300x300",
        type: "image/png",
      },
    ],
  });
}

/* ---------- Helpers ---------- */
function formatTime(sec, compact = false) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = m.toString().padStart(2, "0");
  const ss = s.toString().padStart(2, "0");
  if (compact && h === 0) return `${mm}:${ss}`;
  if (h > 0) return `${h}:${mm}:${ss}`;
  return `${mm}:${ss}`;
}
function genId() {
  return Math.random().toString(36).slice(2, 9);
}
function findAlbumCover(albumName) {
  const album = state.albums.find((a) => a.name === albumName);
  return album?.coverUrl || "";
}

/* ---------- Cover fallback generator ---------- */
function generateColorDataUrl(seed) {
  const c = document.createElement("canvas");
  c.width = 600;
  c.height = 600;
  const ctx = c.getContext("2d");
  const hue = Math.abs(hashCode(seed || Math.random().toString())) % 360;
  const grad = ctx.createLinearGradient(0, 0, c.width, c.height);
  grad.addColorStop(0, `hsl(${hue} 70% 45%)`);
  grad.addColorStop(1, `hsl(${(hue + 40) % 360} 70% 55%)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.font = "bold 220px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const letter = (seed || "A").toString().trim()[0]?.toUpperCase() || "A";
  ctx.fillText(letter, c.width / 2, c.height / 2 + 20);
  return c.toDataURL("image/png");
}
function hashCode(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h << 5) - h + str.charCodeAt(i);
  return h;
}

/* ---------- Clock & end prediction ---------- */
function startClock() {
  setInterval(() => {
    const dt = new Date();
    const hh = dt.getHours().toString().padStart(2, "0");
    const mm = dt.getMinutes().toString().padStart(2, "0");
    const ss = dt.getSeconds().toString().padStart(2, "0");
    elements.clockTime.textContent = `${hh}:${mm}:${ss}`;
  }, 500);
}
function updateClockEnd() {
  let totalRemaining = 0;
  if (
    state.currentIndex >= 0 &&
    state.currentIndex < state.playlistOrder.length
  ) {
    const currIds = state.playlistOrder[state.currentIndex];
    const album = state.albums.find((a) => a.id === currIds.albumId);
    const track = album?.tracks.find((t) => t.id === currIds.trackId);
    const currDuration = track?.duration || state.audio.duration || 0;
    totalRemaining += Math.max(
      0,
      currDuration - (state.audio.currentTime || 0)
    );
    for (let i = state.currentIndex + 1; i < state.playlistOrder.length; i++) {
      const ids = state.playlistOrder[i];
      const alb = state.albums.find((a) => a.id === ids.albumId);
      const tr = alb?.tracks.find((t) => t.id === ids.trackId);
      totalRemaining += tr?.duration || 0;
    }
  }
  const end = new Date(Date.now() + totalRemaining * 1000);
  elements.clockEnd.textContent =
    isFinite(totalRemaining) && totalRemaining > 0
      ? `${end.getHours().toString().padStart(2, "0")}:${end
          .getMinutes()
          .toString()
          .padStart(2, "0")}:${end.getSeconds().toString().padStart(2, "0")}`
      : "--:--:--";
}

/* ---------- Spectrogram circular (right pane) ---------- */
const specCanvas = elements.spectrum;
const specCtx = specCanvas.getContext("2d");
function drawSpectrumLoop() {
  requestAnimationFrame(drawSpectrumLoop);
  if (!state.analyser) return;
  state.analyser.getByteFrequencyData(state.dataArray);
  const W = specCanvas.width;
  const H = specCanvas.height;
  specCtx.clearRect(0, 0, W, H);

  const centerX = W / 2;
  const centerY = H / 2;
  const radius = Math.min(W, H) / 2.6;
  const len = state.dataArray.length;
  const half = Math.floor(len / 2);

  const keyHue = state.taiko.key ? state.taiko.key.charCodeAt(0) % 360 : 210;
  const grad = specCtx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, `hsl(${keyHue} 80% 60%)`);
  grad.addColorStop(0.6, "#a9c7ff");
  grad.addColorStop(1, "#f3a952");
  specCtx.lineCap = "round";

  for (let i = 0; i < half; i++) {
    const v = state.dataArray[i] / 255;
    const h =
      v *
      radius *
      state.specIntensity *
      (1 + (state.taiko.bpm ? state.taiko.bpm / 240 : 0));
    const angle = (i / half) * Math.PI;
    for (let m = 0; m < 2; m++) {
      const a = angle + m * Math.PI;
      const x1 = centerX + Math.cos(a) * (radius - 8);
      const y1 = centerY + Math.sin(a) * (radius - 8);
      const x2 = centerX + Math.cos(a) * (radius + h);
      const y2 = centerY + Math.sin(a) * (radius + h);
      specCtx.strokeStyle = grad;
      specCtx.lineWidth = Math.max(2, (W / len) * 1.2);
      specCtx.beginPath();
      specCtx.moveTo(x1, y1);
      specCtx.lineTo(x2, y2);
      specCtx.stroke();
    }
  }

  specCtx.globalAlpha = 0.06;
  specCtx.fillStyle = "#ffffff";
  specCtx.beginPath();
  specCtx.arc(centerX, centerY, radius - 30, 0, Math.PI * 2);
  specCtx.fill();
  specCtx.globalAlpha = 1;

  // rotate vinyl image slowly based on audio time
  const vinyl = elements.vinylImg;
  if (vinyl && vinyl.src) {
    const t = state.audio.currentTime || 0;
    vinyl.style.transform = `rotate(${t * 6}deg)`; // slow rotation
  }
}

/* ---------- Taiko mini-game (full width, spawn from right corner) ---------- */
const taikoCanvas = elements.taikoCanvas;
const taikoCtx = taikoCanvas.getContext("2d");
const taikoState = {
  notes: [],
  speed: 220,
  lastGen: 0,
  particles: [],
  floatingTexts: [],
};

function drawTaikoLoop() {
  requestAnimationFrame(drawTaikoLoop);
  const rect = taikoCanvas.getBoundingClientRect();
  taikoCanvas.width = Math.max(600, Math.floor(rect.width));
  const W = taikoCanvas.width;
  const H = taikoCanvas.height;

  taikoCtx.clearRect(0, 0, W, H);

  const diff = state.taiko.difficulty || "normal";
  const diffMap = {
    relax: { speed: 160, hitWindow: 0.35, perfectWindow: 0.08 },
    normal: { speed: 220, hitWindow: 0.28, perfectWindow: 0.06 },
    hard: { speed: 300, hitWindow: 0.22, perfectWindow: 0.045 },
    expert: { speed: 380, hitWindow: 0.16, perfectWindow: 0.03 },
  };
  const cfg = diffMap[diff] || diffMap.normal;
  const bpmFactor = state.taiko.bpm ? Math.min(2.0, state.taiko.bpm / 120) : 1;
  taikoState.speed = cfg.speed * bpmFactor;

  // lane (taller)
  taikoCtx.fillStyle = "#13202f";
  taikoCtx.fillRect(0, H / 2 - 40, W, 80);

  // target area on left
  const targetX = 120;
  taikoCtx.strokeStyle = "rgba(255,255,255,0.06)";
  taikoCtx.lineWidth = 2;
  taikoCtx.beginPath();
  taikoCtx.arc(targetX, H / 2, 44, 0, Math.PI * 2);
  taikoCtx.stroke();
  taikoCtx.strokeStyle = "rgba(255,255,255,0.12)";
  taikoCtx.beginPath();
  taikoCtx.arc(
    targetX,
    H / 2,
    Math.max(10, 44 * (cfg.perfectWindow / 0.35)),
    0,
    Math.PI * 2
  );
  taikoCtx.stroke();

  // spawn notes: compute travel time so they start at right edge
  const now = state.audio.currentTime || 0;
  if (!taikoState.lastGen) taikoState.lastGen = now;
  let interval = 0.6;
  if (state.taiko.bpm) interval = Math.max(0.18, 60 / state.taiko.bpm);
  if (now - taikoState.lastGen > interval * (0.9 + Math.random() * 0.3)) {
    taikoState.lastGen = now;
    const color = Math.random() < 0.5 ? "blue" : "orange";
    const margin = 40;
    const travelDistance = W - margin - targetX;
    const travelTime = Math.max(
      0.8,
      travelDistance / (taikoState.speed || 220)
    );
    taikoState.notes.push({
      t: now + travelTime,
      color,
      hit: false,
      id: genId(),
      travelTime,
      spawnX: W - margin,
    });
  }

  // draw notes: compute x so notes start at spawnX and move left to targetX
  taikoState.notes = taikoState.notes.filter((n) => n.t - now > -1.8);
  for (const n of taikoState.notes) {
    const dt = n.t - now;
    const progress = 1 - dt / (n.travelTime || 1);
    const clamped = Math.max(0, Math.min(1, progress));
    const x = n.spawnX + (targetX - n.spawnX) * clamped;
    const alpha = Math.max(0.12, Math.min(1, 1 - Math.abs(dt) / 2.5));
    taikoCtx.globalAlpha = alpha;
    taikoCtx.fillStyle = n.color === "blue" ? "#5aa9ff" : "#f3a952";
    taikoCtx.beginPath();
    taikoCtx.arc(x, H / 2, 18, 0, Math.PI * 2);
    taikoCtx.fill();
    taikoCtx.globalAlpha = 1;
  }

  // update particles and floating texts
  updateParticles();
  updateFloatingTexts();

  // draw particles
  for (const p of taikoState.particles) {
    taikoCtx.globalAlpha = p.a;
    taikoCtx.fillStyle = p.color;
    taikoCtx.beginPath();
    taikoCtx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    taikoCtx.fill();
    taikoCtx.globalAlpha = 1;
  }

  // draw floating texts
  for (const t of taikoState.floatingTexts) {
    taikoCtx.globalAlpha = t.a;
    taikoCtx.fillStyle = t.color;
    taikoCtx.font = `${t.size}px sans-serif`;
    taikoCtx.textAlign = "center";
    taikoCtx.fillText(t.text, t.x, t.y);
    taikoCtx.globalAlpha = 1;
  }

  // missed notes detection
  for (const n of taikoState.notes) {
    if (!n.hit && n.t - now < -cfg.hitWindow) {
      n.hit = true;
      registerHitResult("miss", 0);
      spawnFloatingText(targetX, H / 2 - 20, "Miss", "#f26d6d", 18);
    }
  }
  taikoState.notes = taikoState.notes.filter(
    (n) => !(n.hit && n.t - now < -1.8)
  );
}

/* ---------- Taiko hit handling ---------- */
function taikoHit(color) {
  const now = state.audio.currentTime || 0;
  const diff = state.taiko.difficulty || "normal";
  const diffMap = {
    relax: { speed: 160, hitWindow: 0.35, perfectWindow: 0.08 },
    normal: { speed: 220, hitWindow: 0.28, perfectWindow: 0.06 },
    hard: { speed: 300, hitWindow: 0.22, perfectWindow: 0.045 },
    expert: { speed: 380, hitWindow: 0.16, perfectWindow: 0.03 },
  };
  const cfg = diffMap[diff] || diffMap.normal;

  let best = null,
    bestErr = 999;
  for (const n of taikoState.notes) {
    const err = Math.abs(n.t - now);
    if (!n.hit && err < bestErr && n.color === color) {
      best = n;
      bestErr = err;
    }
  }
  if (best && bestErr < cfg.hitWindow) {
    best.hit = true;
    if (bestErr <= cfg.perfectWindow) {
      registerHitResult("perfect", 1.0);
      spawnParticles(best.color === "blue" ? "#5aa9ff" : "#f3a952", 14, best);
      spawnFloatingText(
        120,
        taikoCanvas.height / 2 - 20,
        "Perfect",
        "#6df2a3",
        26
      );
    } else if (bestErr <= cfg.hitWindow * 0.6) {
      registerHitResult("great", 0.7);
      spawnParticles(best.color === "blue" ? "#5aa9ff" : "#f3a952", 9, best);
      spawnFloatingText(
        120,
        taikoCanvas.height / 2 - 20,
        "Great",
        "#a9c7ff",
        22
      );
    } else {
      registerHitResult("good", 0.4);
      spawnParticles(best.color === "blue" ? "#5aa9ff" : "#f3a952", 6, best);
      spawnFloatingText(
        120,
        taikoCanvas.height / 2 - 20,
        "Good",
        "#f3a952",
        18
      );
    }
  } else {
    registerHitResult("miss", 0);
    spawnFloatingText(120, taikoCanvas.height / 2 - 20, "Miss", "#f26d6d", 18);
  }
  updateTaikoUI();
}
function registerHitResult(kind, scoreMul) {
  if (kind === "miss") {
    state.taiko.combo = 1;
  } else {
    state.taiko.score += Math.round(100 * scoreMul * state.taiko.combo);
    state.taiko.combo += 1;
    if (state.taiko.score > state.taiko.highscore)
      state.taiko.highscore = state.taiko.score;
  }
  state.taiko.accuracy = Math.round(
    (state.taiko.score / Math.max(1, state.taiko.score + 1000)) * 100
  );
}
function updateTaikoUI() {
  elements.score.textContent = state.taiko.score;
  elements.combo.textContent = `x${state.taiko.combo}`;
  elements.highscore.textContent = state.taiko.highscore;
  elements.accuracy.textContent = `${state.taiko.accuracy}%`;
}

/* ---------- Particles & floating texts ---------- */
function spawnParticles(color, count, note) {
  if (!elements.taikoParticlesToggle.checked) return;
  const W = taikoCanvas.width;
  const H = taikoCanvas.height;
  const now = state.audio.currentTime || 0;
  const x =
    120 +
    (note.t - now) *
      (note.travelTime
        ? (note.spawnX - 120) / note.travelTime
        : taikoState.speed);
  const y = H / 2;
  for (let i = 0; i < count; i++) {
    taikoState.particles.push({
      x,
      y,
      vx: (Math.random() - 0.5) * 6,
      vy: (Math.random() - 0.8) * 6,
      size: 2 + Math.random() * 4,
      a: 1,
      color,
      life: 0,
      maxLife: 40 + Math.random() * 30,
    });
  }
}
function updateParticles() {
  for (const p of taikoState.particles) {
    p.x += p.vx;
    p.y += p.vy;
    p.vy += 0.12;
    p.life++;
    p.a = Math.max(0, 1 - p.life / p.maxLife);
  }
  taikoState.particles = taikoState.particles.filter((p) => p.life < p.maxLife);
}
function spawnFloatingText(x, y, text, color, size) {
  taikoState.floatingTexts.push({
    x,
    y,
    text,
    color,
    size,
    a: 1,
    life: 0,
    maxLife: 60,
    vy: -0.6 - Math.random() * 0.6,
  });
}
function updateFloatingTexts() {
  for (const t of taikoState.floatingTexts) {
    t.x += (Math.random() - 0.5) * 0.6;
    t.y += t.vy;
    t.life++;
    t.a = Math.max(0, 1 - t.life / t.maxLife);
  }
  taikoState.floatingTexts = taikoState.floatingTexts.filter(
    (t) => t.life < t.maxLife
  );
}

/* ---------- BPM & Key estimation (limit work to avoid blocking) ----------
   - decode only a slice (first ~1MB) to reduce CPU/memory
   - use energy peaks for BPM and Meyda chroma on fewer frames
*/
async function estimateBPMAndKey(file) {
  try {
    const maxBytes = 1024 * 1024 * 1; // 1MB slice
    const arrayBufferFull = await file.arrayBuffer();
    const sliceBuffer =
      arrayBufferFull.byteLength > maxBytes
        ? arrayBufferFull.slice(0, maxBytes)
        : arrayBufferFull;
    const audioBuffer = await state.audioCtx.decodeAudioData(
      sliceBuffer.slice(0)
    );

    const channelData = audioBuffer.getChannelData(0);
    const sampleRate = audioBuffer.sampleRate;
    const frameSize = 2048;
    const hop = 1024;
    const energies = [];
    for (let i = 0; i + frameSize < channelData.length; i += hop) {
      let sum = 0;
      for (let j = 0; j < frameSize; j++) {
        const s = channelData[i + j];
        sum += s * s;
      }
      energies.push(Math.sqrt(sum / frameSize));
      if (energies.length % 50 === 0)
        await new Promise((r) => setTimeout(r, 0)); // yield
    }
    const mean =
      energies.reduce((a, b) => a + b, 0) / Math.max(1, energies.length);
    const peaks = [];
    for (let i = 1; i < energies.length - 1; i++) {
      if (
        energies[i] > energies[i - 1] &&
        energies[i] > energies[i + 1] &&
        energies[i] > mean * 1.15
      )
        peaks.push(i);
    }
    const intervals = [];
    for (let i = 1; i < peaks.length; i++)
      intervals.push(((peaks[i] - peaks[i - 1]) * hop) / sampleRate);
    let bpm = null;
    if (intervals.length) {
      intervals.sort((a, b) => a - b);
      const mid = Math.floor(intervals.length / 2);
      const medianInterval =
        intervals.length % 2
          ? intervals[mid]
          : (intervals[mid - 1] + intervals[mid]) / 2;
      if (medianInterval > 0) {
        bpm = 60 / medianInterval;
        while (bpm < 60) bpm *= 2;
        while (bpm > 200) bpm /= 2;
      }
    }

    // chroma via Meyda (sparse sampling)
    const chromaSum = new Array(12).fill(0);
    let chromaCount = 0;
    const frameLen = 4096;
    const hopChroma = 4096;
    for (let i = 0; i + frameLen < channelData.length; i += hopChroma) {
      const frame = channelData.slice(i, i + frameLen);
      try {
        const features = Meyda.extract("chroma", frame, {
          sampleRate: sampleRate,
        });
        if (features && features.length === 12) {
          for (let k = 0; k < 12; k++) chromaSum[k] += features[k];
          chromaCount++;
        }
      } catch {}
      if (chromaCount % 4 === 0) await new Promise((r) => setTimeout(r, 0)); // yield
    }
    let key = null;
    if (chromaCount > 0) {
      const avgChroma = chromaSum.map((v) => v / chromaCount);
      let maxIdx = 0;
      for (let i = 1; i < 12; i++)
        if (avgChroma[i] > avgChroma[maxIdx]) maxIdx = i;
      const noteNames = [
        "C",
        "C#",
        "D",
        "D#",
        "E",
        "F",
        "F#",
        "G",
        "G#",
        "A",
        "A#",
        "B",
      ];
      key = noteNames[maxIdx];
    }

    return { bpm: bpm ? Math.round(bpm) : null, key: key || null };
  } catch (err) {
    return { bpm: null, key: null };
  }
}

/* ---------- Utilitários finais ---------- */
function updateVolumePercent() {
  const v = Math.round(parseFloat(elements.volume.value) * 100);
  elements.volumePercent.textContent = `${v}%`;
}
function clearPlaylist() {
  state.albums = [];
  state.playlistOrder = [];
  state.currentIndex = -1;
  state.audio.src = "";
  renderAlbums();
  updateClockEnd();
}
function seekBy(sec) {
  if (!state.audio.duration) return;
  state.audio.currentTime = Math.max(
    0,
    Math.min(state.audio.duration, state.audio.currentTime + sec)
  );
}
function adjustVolume(delta) {
  const v = Math.max(0, Math.min(1, parseFloat(elements.volume.value) + delta));
  elements.volume.value = v;
  state.audio.volume = v;
  updateVolumePercent();
}
function currentTrack() {
  if (
    state.currentIndex < 0 ||
    state.currentIndex >= state.playlistOrder.length
  )
    return null;
  const ids = state.playlistOrder[state.currentIndex];
  const album = state.albums.find((a) => a.id === ids.albumId);
  return album?.tracks.find((t) => t.id === ids.trackId) || null;
}

/* ---------- Pequenos utilitários ---------- */
function findAlbumCover(albumName) {
  const album = state.albums.find((a) => a.name === albumName);
  return album?.coverUrl || "";
}

/* ---------- Fim do script.js ---------- */
