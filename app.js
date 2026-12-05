// BroLive – P2P képernyő-stream WebRTC-vel (PeerJS jelzéssel).
// A streamer gépe küldi közvetlenül minden nézőnek a videót, nincs köztes szerver,
// ami újrakódolna vagy korlátozná a felbontást.

const PREFIX = 'brolive-v1-';
const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);

const BITRATES = [4, 8, 15, 25, 40, 80];
const FPS_LIST = [30, 60, 120, 144];

// ---------- közös segédek ----------
function show(id) {
  for (const s of ['home', 'join', 'live']) $('#' + s).classList.toggle('hidden', s !== id);
}
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3500);
}
function randomCode() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let c = '';
  for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}
function cleanName(n, fallback) {
  n = (n || '').trim().slice(0, 24);
  return n || fallback;
}
function addChat(name, text) {
  const box = $('#chat');
  const div = document.createElement('div');
  if (name === null) {
    div.className = 'sys';
    div.textContent = text;
  } else {
    div.className = 'msg';
    const b = document.createElement('b');
    b.textContent = name + ': ';
    div.append(b, document.createTextNode(text));
  }
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  box.append(div);
  if (atBottom) box.scrollTop = box.scrollHeight;
}
function renderViewers(list) {
  $('#viewerCount').textContent = list.length;
  const ul = $('#viewerList');
  ul.innerHTML = '';
  for (const n of list) {
    const li = document.createElement('li');
    li.textContent = n;
    ul.append(li);
  }
}
function fillSelect(sel, values, current, suffix) {
  sel.innerHTML = '';
  for (const v of values) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = v + suffix;
    if (v == current) o.selected = true;
    sel.append(o);
  }
}

// sötét / világos téma
function applyThemeButton() {
  const light = document.documentElement.dataset.theme === 'light';
  $('#themeBtn').textContent = light ? '🌙' : '☀️';
  $('#themeBtn').title = light ? 'Sötét téma' : 'Világos téma';
}
$('#themeBtn').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('hl-theme', next);
  applyThemeButton();
});
applyThemeButton();

// név megjegyzése
for (const id of ['hostName', 'viewerName']) {
  const el = $('#' + id);
  el.value = localStorage.getItem('hl-name') || '';
  el.addEventListener('change', () => localStorage.setItem('hl-name', el.value.trim()));
}

// hangforrás lista (VB-Cable stb.)
async function loadAudioDevices(askPermission) {
  const sel = $('#audioSource');
  if (askPermission) {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
    } catch {
      toast('Hangeszköz-engedély nélkül nem tudom listázni az eszközöket.');
      sel.value = 'system';
      return;
    }
  }
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.label);
  if (!devices.length) return;
  const keep = sel.value;
  sel.querySelectorAll('option.dev').forEach((o) => o.remove());
  sel.querySelector('option[value="list"]').hidden = true;
  const saved = localStorage.getItem('hl-audio');
  for (const d of devices) {
    if (d.deviceId === 'default' || d.deviceId === 'communications') continue;
    const o = document.createElement('option');
    o.className = 'dev';
    o.value = d.deviceId;
    o.textContent = '🎙 ' + d.label;
    sel.append(o);
  }
  if (askPermission) {
    // ha van VB-Cable, válasszuk ki
    const cable = [...sel.options].find((o) => /cable output/i.test(o.textContent));
    sel.value = cable ? cable.value : (sel.querySelector('option.dev') || { value: 'system' }).value;
    localStorage.setItem('hl-audio', sel.value);
  } else if (saved && [...sel.options].some((o) => o.value === saved)) {
    sel.value = saved;
  } else {
    sel.value = keep === 'list' ? 'system' : keep;
  }
}
$('#audioSource').addEventListener('change', (e) => {
  if (e.target.value === 'list') loadAudioDevices(true);
  else localStorage.setItem('hl-audio', e.target.value);
  updateAppAudioUi();
});

// ---------- PROGRAM HANG (BroLive Audio segédprogram) ----------
// A segédprogram a Windows "process loopback" funkciójával (ugyanaz, mint az OBS
// "Alkalmazás hangrögzítés") csak a kiválasztott program hangját veszi fel,
// és 48 kHz / 16 bit sztereó PCM-ként küldi ide WebSocketen.
const HELPER_URL = 'ws://127.0.0.1:47800';
const appAudio = { ws: null, ctx: null, node: null, connecting: null };

function helperConnect() {
  if (appAudio.ws && appAudio.ws.readyState === WebSocket.OPEN) return Promise.resolve(appAudio.ws);
  if (appAudio.connecting) return appAudio.connecting;
  appAudio.connecting = new Promise((resolve, reject) => {
    let ws;
    try { ws = new WebSocket(HELPER_URL); } catch (e) { appAudio.connecting = null; reject(e); return; }
    ws.binaryType = 'arraybuffer';
    const timer = setTimeout(() => ws.close(), 3000);
    ws.onopen = () => { clearTimeout(timer); appAudio.ws = ws; appAudio.connecting = null; resolve(ws); };
    ws.onerror = () => {};
    ws.onclose = () => {
      clearTimeout(timer);
      if (appAudio.connecting) { appAudio.connecting = null; reject(new Error('nem fut')); }
      if (appAudio.ws === ws) {
        appAudio.ws = null;
        if (host.stream && host.audioMode === 'app') {
          addChat(null, '⚠ A BroLive Audio segédprogram bezárult, a streamben nincs hang.');
          toast('A BroLive Audio bezárult, nincs hang a streamben.');
        }
      }
    };
  });
  return appAudio.connecting;
}

function helperRequest(cmd, wantType) {
  return helperConnect().then((ws) => new Promise((resolve, reject) => {
    const onMsg = (e) => {
      if (typeof e.data !== 'string') return;
      const msg = JSON.parse(e.data);
      if (msg.type === wantType || msg.type === 'error') {
        ws.removeEventListener('message', onMsg);
        clearTimeout(timer);
        if (msg.type === 'error') reject(new Error(msg.msg)); else resolve(msg);
      }
    };
    const timer = setTimeout(() => { ws.removeEventListener('message', onMsg); reject(new Error('nem válaszol')); }, 6000);
    ws.addEventListener('message', onMsg);
    ws.send(cmd);
  }));
}

async function refreshAppList() {
  const status = $('#appAudioStatus');
  const sel = $('#appSelect');
  try {
    const msg = await helperRequest('list', 'list');
    const saved = localStorage.getItem('hl-app');
    const keep = sel.value ? sel.options[sel.selectedIndex].dataset.name : saved;
    sel.innerHTML = '';
    for (const p of msg.programs) {
      const o = document.createElement('option');
      o.value = p.pid;
      o.dataset.name = p.name;
      o.textContent = `${p.name} – ${p.title}`.slice(0, 90);
      sel.append(o);
    }
    const match = [...sel.options].find((o) => o.dataset.name === keep);
    if (match) sel.value = match.value;
    status.innerHTML = '✅ BroLive Audio fut. Válaszd ki a játékot (előbb indítsd el):';
    sel.parentElement.classList.remove('hidden');
  } catch {
    sel.parentElement.classList.add('hidden');
    status.innerHTML =
      'Ehhez kell egy kis segédprogram, ami a háttérben fut (mint az OBS hangrögzítése). ' +
      '<a href="BroLiveAudio.exe" download>BroLiveAudio.exe letöltése</a>, indítsd el, majd ' +
      '<a href="#" id="appRetry">kattints ide</a>. Ha a böngésző rákérdez, engedélyezd a hozzáférést a gépen futó alkalmazásokhoz.';
    const retry = $('#appRetry');
    if (retry) retry.addEventListener('click', (e) => { e.preventDefault(); refreshAppList(); });
  }
}

function updateAppAudioUi() {
  const on = $('#audioSource').value === 'app';
  $('#appAudioRow').classList.toggle('hidden', !on);
  if (on) {
    $('#appAudioStatus').textContent = 'Kapcsolódás a BroLive Audio-hoz…';
    refreshAppList();
  }
}
$('#appRefresh').addEventListener('click', refreshAppList);
$('#appSelect').addEventListener('change', (e) => {
  const o = e.target.options[e.target.selectedIndex];
  if (o) localStorage.setItem('hl-app', o.dataset.name);
});

const WORKLET_SRC = `
class PcmPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.len = 48000 * 2 * 2;            // 2 mp sztereó puffer
    this.buf = new Float32Array(this.len);
    this.r = 0; this.w = 0; this.n = 0; this.playing = false;
    this.port.onmessage = (e) => {
      const s = new Int16Array(e.data);
      for (let i = 0; i < s.length; i++) { this.buf[this.w] = s[i] / 32768; this.w = (this.w + 1) % this.len; }
      this.n = Math.min(this.n + s.length, this.len);
      // ha túl sok gyűlt össze (késés), dobjuk el a régit, hogy ne csússzon el a hang a képtől
      if (this.n > 48000 * 2 * 0.2) {
        const drop = Math.floor((this.n - 48000 * 2 * 0.05) / 2) * 2;
        this.r = (this.r + drop) % this.len; this.n -= drop;
      }
    };
  }
  process(inputs, outputs) {
    const L = outputs[0][0], R = outputs[0][1] || outputs[0][0];
    if (!this.playing) { if (this.n < 48000 * 2 * 0.03) return true; this.playing = true; }
    for (let i = 0; i < L.length; i++) {
      if (this.n >= 2) {
        L[i] = this.buf[this.r]; R[i] = this.buf[(this.r + 1) % this.len];
        this.r = (this.r + 2) % this.len; this.n -= 2;
      } else { L[i] = 0; R[i] = 0; this.playing = false; }
    }
    return true;
  }
}
registerProcessor('pcm-player', PcmPlayer);`;

async function startAppAudio(pid) {
  const ws = await helperConnect();
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
  const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'text/javascript' }));
  await ctx.audioWorklet.addModule(url);
  URL.revokeObjectURL(url);
  const node = new AudioWorkletNode(ctx, 'pcm-player', { numberOfInputs: 0, outputChannelCount: [2] });
  const dest = ctx.createMediaStreamDestination();
  dest.channelCount = 2;
  node.connect(dest);
  appAudio.onData = (e) => { if (typeof e.data !== 'string') node.port.postMessage(e.data, [e.data]); };
  ws.addEventListener('message', appAudio.onData);
  await helperRequest('capture:' + pid, 'started');
  await ctx.resume();
  appAudio.ctx = ctx;
  appAudio.node = node;
  return dest.stream.getAudioTracks()[0];
}

function stopAppAudio() {
  if (appAudio.ws && appAudio.onData) appAudio.ws.removeEventListener('message', appAudio.onData);
  appAudio.onData = null;
  if (appAudio.ws && appAudio.ws.readyState === WebSocket.OPEN) appAudio.ws.send('stop');
  if (appAudio.ctx) appAudio.ctx.close().catch(() => {});
  appAudio.ctx = null;
  appAudio.node = null;
}

if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) loadAudioDevices(false).then(() => { updateAppAudioUi(); updateDescs(); });
else updateAppAudioUi();

// ---------- SEGÍTSÉG: magyarázat minden beállításhoz + gyors beállítások ----------
const DESCS = {
  resolution: {
    native: 'A monitorod teljes felbontása, a legélesebb kép. Ajánlott.',
    2160: '4K. Csak akkor, ha a monitorod is 4K, és bőven van feltöltésed (25+ Mbps).',
    1440: 'Jó középút: éles, de kevesebb sávszélesség kell, mint natív 4K-hoz.',
    1080: 'Full HD. Filmhez tökéletes, gyengébb nethez is jó.',
    720: 'Kis kép, de gyenge feltöltéssel vagy sok nézővel is elmegy.',
  },
  fps: {
    30: 'Filmhez, böngészéshez elég. Feleannyi adat, mint a 60.',
    60: 'Sima mozgás, játékhoz ajánlott.',
    120: 'Nagyon sima, de dupla adat kell hozzá. Csak ha a nézőknek is 120 Hz-es monitoruk van.',
    144: 'Versenyjátékokhoz. Sok feltöltés és erős videókártya kell.',
  },
  bitrate: {
    4: 'Kevés: gyenge nethez. Mozgásnál kockás lehet a kép.',
    8: 'Film, böngészés, vagy 720p/1080p játék gyengébb nettel.',
    15: 'Jó alapérték 1080p–1440p 60 fps játékhoz.',
    25: 'Szép 1440p / 4K kép. Erős feltöltés kell.',
    40: 'Nagyon szép kép, főleg 4K-hoz. Csak gyors nettel (100+ Mbps feltöltés).',
    80: 'Szinte veszteségmentes. Csak helyi hálózaton vagy optikai nettel.',
  },
  hint: {
    motion: 'Ha kevés a sávszélesség, a felbontás csökken, de az FPS marad. Játékhoz, filmhez.',
    detail: 'Ha kevés a sávszélesség, az FPS csökken, de a szöveg éles marad. Kódhoz, dokumentumhoz.',
  },
  codec: {
    H264: 'A videókártya kódolja, a processzor szabad marad, az FPS nem esik le játék közben.',
    AV1: 'Ugyanakkora bitrátán szebb kép, de csak RTX 40+, RX 7000+ vagy Intel Arc kártyán gyors.',
    VP9: 'Jó minőség, de sok gépen processzorral megy: játék mellett leeshet az FPS.',
    VP8: 'Régi, processzoros. Csak akkor, ha a többi nem működik.',
  },
  audioSource: {
    app: 'Csak a kiválasztott program (pl. a játék) hangja. A hangcsevegő, a Spotify és az értesítések NEM mennek át.',
    system: 'Teljes képernyőnél minden hang, amit hallasz (a hangcsevegő is!). Lap megosztásnál csak a lap hangja.',
    none: 'A nézők nem kapnak hangot.',
    list: 'Egy felvevő eszköz, pl. VB-Cable.',
    _device: 'Ennek a felvevő eszköznek a hangja megy át (VB-Cable, mikrofon stb.).',
  },
};
function updateDescs() {
  document.querySelectorAll('.desc[data-for]').forEach((el) => {
    const id = el.dataset.for;
    const val = $('#' + id).value;
    const map = DESCS[id] || {};
    el.textContent = map[val] || map._device || '';
  });
  const br = +$('#bitrate').value;
  $('#uploadHint').textContent =
    `Minden néző közvetlenül a te gépedhez csatlakozik, ezért a feltöltésed kell: ${br} Mbps × nézők száma ` +
    `(pl. 3 haver = ${br * 3} Mbps, 5 haver = ${br * 5} Mbps).`;
}
for (const id of ['resolution', 'fps', 'bitrate', 'hint', 'codec', 'audioSource']) {
  $('#' + id).addEventListener('change', () => {
    updateDescs();
    document.querySelectorAll('.presets button').forEach((b) => b.classList.remove('active'));
  });
}

const PRESETS = {
  game: {
    values: { resolution: 'native', fps: '60', bitrate: '15', hint: 'motion', codec: 'H264', audioSource: 'app' },
    tip: '<b>Játék beállítva.</b> A hangnál válaszd ki a játékot a listából (a BroLiveAudio.exe-nek futnia kell). ' +
      'A <b>Stream indítása</b> után a felugró ablakban az <b>Ablak</b> fülön válaszd a játékot. ' +
      'Ha fekete a kép, állítsd a játékot <b>keret nélküli ablakos (borderless)</b> módra, vagy válaszd a <b>Teljes képernyő</b> fület.',
  },
  movie: {
    values: { resolution: '1080', fps: '30', bitrate: '8', hint: 'motion', codec: 'H264', audioSource: 'system' },
    tip: '<b>Film beállítva.</b> Ha böngészőben nézed (YouTube stb.): a felugró ablakban a <b>Lap</b> fül → a videó lapja, és pipáld be ' +
      'a <b>lap hangjának megosztását</b>. Ha programban nézed (VLC): Hang → <b>🎮 Csak egy program hangja</b> → a lejátszó, és az <b>Ablak</b> fül. ' +
      '⚠ Netflix/Disney+/HBO Max másolásvédelem miatt fekete képet ad.',
  },
  browser: {
    values: { resolution: 'native', fps: '30', bitrate: '8', hint: 'detail', codec: 'H264', audioSource: 'none' },
    tip: '<b>Böngésző / munka beállítva.</b> A felugró ablakban weboldalhoz a <b>Lap</b> fül, programhoz (VS Code, Excel…) az <b>Ablak</b> fül. ' +
      'A szöveg éles marad. Ha hang is kell, állítsd a Hangot <b>Rendszerhang / böngészőlap hangja</b>-ra.',
  },
  desktop: {
    values: { resolution: 'native', fps: '60', bitrate: '15', hint: 'motion', codec: 'H264', audioSource: 'system' },
    tip: '<b>Asztal beállítva.</b> A felugró ablakban a <b>Teljes képernyő</b> fül → a monitor, és pipáld be a <b>rendszerhang megosztását</b>. ' +
      '⚠ Minden látszik és hallatszik, ami a gépeden van (értesítések, hangcsevegő is).',
  },
};
document.querySelectorAll('.presets button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const p = PRESETS[btn.dataset.preset];
    for (const [id, v] of Object.entries(p.values)) $('#' + id).value = v;
    localStorage.setItem('hl-audio', p.values.audioSource);
    localStorage.setItem('hl-preset', btn.dataset.preset);
    document.querySelectorAll('.presets button').forEach((b) => b.classList.toggle('active', b === btn));
    const tip = $('#presetTip');
    tip.innerHTML = p.tip;
    tip.classList.remove('hidden');
    updateDescs();
    updateAppAudioUi();
  });
});
updateDescs();

// ---------- STREAMER ----------
const host = {
  peer: null,
  stream: null,
  code: null,
  name: '',
  bitrate: 15,
  fps: 60,
  hint: 'motion',
  viewers: new Map(), // peerId -> { conn, call, name }
};

function applySenderParams(pc) {
  for (const sender of pc.getSenders()) {
    if (!sender.track || sender.track.kind !== 'video') continue;
    const p = sender.getParameters();
    if (!p.encodings || !p.encodings.length) p.encodings = [{}];
    p.encodings[0].maxBitrate = host.bitrate * 1_000_000;
    p.encodings[0].maxFramerate = host.fps;
    p.encodings[0].scaleResolutionDownBy = 1; // soha ne skálázza le a felbontást magától
    p.encodings[0].priority = 'high';
    p.encodings[0].networkPriority = 'high';
    p.degradationPreference = host.hint === 'motion' ? 'maintain-framerate' : 'maintain-resolution';
    sender.setParameters(p).catch((e) => console.warn('setParameters:', e));
  }
}

// SDP hangolás (mindkét oldalon lefut):
// - a választott codec kerül előre (H.264/AV1 → videókártyás kódolás, nem a CPU)
// - gyorsabb felfutás: a kapcsolat nem 0,3 Mbps-ról indul
// - sztereó, jó minőségű Opus hang
function tuneSdp(sdp, codec, bitrateMbps) {
  const lines = sdp.split('\r\n');
  let section = null;
  const video = []; // { pt, name }
  let opusPt = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('m=')) section = l.slice(2, 7);
    const m = l.match(/^a=rtpmap:(\d+) ([\w-]+)\/(\d+)/);
    if (!m) continue;
    if (section === 'video' && !/^(rtx|red|ulpfec|flexfec-03)$/i.test(m[2])) video.push({ pt: m[1], name: m[2].toUpperCase() });
    if (section === 'audio' && m[2].toLowerCase() === 'opus') opusPt = m[1];
  }

  // codec sorrend
  if (codec) {
    const mIdx = lines.findIndex((l) => l.startsWith('m=video'));
    let pts = video.filter((v) => v.name === codec).map((v) => v.pt);
    if (codec === 'H264') {
      // a packetization-mode=1 változat előre (ezt kódolja hardveresen a Chrome)
      const pm1 = pts.filter((pt) => lines.some((l) => l.startsWith(`a=fmtp:${pt} `) && l.includes('packetization-mode=1')));
      pts = [...pm1, ...pts.filter((p) => !pm1.includes(p))];
    }
    if (mIdx >= 0 && pts.length) {
      const parts = lines[mIdx].split(' ');
      lines[mIdx] = [...parts.slice(0, 3), ...pts, ...parts.slice(3).filter((p) => !pts.includes(p))].join(' ');
    }
  }

  const addFmtp = (pt, extra) => {
    const i = lines.findIndex((l) => l.startsWith(`a=fmtp:${pt} `));
    if (i >= 0) {
      const keys = extra.split(';').map((kv) => kv.split('=')[0]);
      const kept = lines[i].slice(`a=fmtp:${pt} `.length).split(';').filter((kv) => !keys.includes(kv.split('=')[0]));
      lines[i] = `a=fmtp:${pt} ` + [...kept, extra].filter(Boolean).join(';');
    } else {
      const r = lines.findIndex((l) => l.startsWith(`a=rtpmap:${pt} `));
      if (r >= 0) lines.splice(r + 1, 0, `a=fmtp:${pt} ${extra}`);
    }
  };

  if (bitrateMbps) {
    const kbps = Math.round(bitrateMbps * 1000);
    const start = Math.round(kbps * 0.6);
    for (const v of video) addFmtp(v.pt, `x-google-start-bitrate=${start}`);
  }
  if (opusPt) addFmtp(opusPt, 'stereo=1;sprop-stereo=1;maxaveragebitrate=256000;usedtx=0');
  return lines.join('\r\n');
}

function broadcast(msg) {
  for (const v of host.viewers.values()) if (v.conn.open) v.conn.send(msg);
}
function hostViewerNames() {
  return [...host.viewers.values()].map((v) => v.name);
}
function syncViewers() {
  const list = hostViewerNames();
  renderViewers(list);
  broadcast({ type: 'viewers', list });
}

async function startHost() {
  host.name = cleanName($('#hostName').value, 'Streamer');
  host.bitrate = +$('#bitrate').value;
  host.fps = +$('#fps').value;
  host.hint = $('#hint').value;
  const res = $('#resolution').value;

  const video = { frameRate: { ideal: host.fps, max: host.fps }, cursor: 'always' };
  if (res !== 'native') {
    const h = +res;
    video.height = { ideal: h, max: h };
    video.width = { ideal: Math.round((h * 16) / 9), max: Math.round((h * 16) / 9) };
  } else {
    // natív: kérjünk nagyot, a böngésző a forrás valódi méretét adja
    video.width = { ideal: 7680 };
    video.height = { ideal: 4320 };
  }
  host.codec = $('#codec').value;
  const audioSource = $('#audioSource').value;
  const cleanAudio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, sampleRate: 48000, channelCount: 2 };
  const audio = audioSource === 'system'
    ? { ...cleanAudio, restrictOwnAudio: true, suppressLocalAudioPlayback: false }
    : false;

  // külön hangeszköz (pl. VB-Cable) – a képernyőválasztó előtt kérjük, hogy ne vesszen el a kattintás
  let deviceAudio = null;
  host.audioMode = audioSource;
  if (audioSource === 'app') {
    const pid = $('#appSelect').value;
    if (!pid) { toast('Előbb indítsd el a BroLive Audio-t, és válaszd ki a játékot.'); return; }
    try {
      const track = await startAppAudio(pid);
      deviceAudio = new MediaStream([track]);
    } catch (e) {
      stopAppAudio();
      toast('Program hang hiba: ' + e.message);
      refreshAppList();
      return;
    }
  } else if (audioSource !== 'system' && audioSource !== 'none' && audioSource !== 'list') {
    try {
      deviceAudio = await navigator.mediaDevices.getUserMedia({ audio: { ...cleanAudio, deviceId: { exact: audioSource } } });
    } catch (e) {
      toast('A hangeszközt nem sikerült megnyitni: ' + e.name);
      return;
    }
  }

  let display;
  try {
    display = await navigator.mediaDevices.getDisplayMedia({
      video,
      audio,
      systemAudio: 'include',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
    });
  } catch (e) {
    if (deviceAudio) deviceAudio.getTracks().forEach((t) => t.stop());
    stopAppAudio();
    toast('Képernyőmegosztás megszakítva.');
    return;
  }
  host.stream = deviceAudio
    ? new MediaStream([...display.getVideoTracks(), ...deviceAudio.getAudioTracks()])
    : display;

  const vTrack = host.stream.getVideoTracks()[0];
  vTrack.contentHint = host.hint;
  vTrack.addEventListener('ended', stopHost);
  for (const a of host.stream.getAudioTracks()) a.contentHint = 'music';

  show('live');
  $('#hostBar').classList.remove('hidden');
  const v = $('#video');
  v.muted = true; // saját előnézet hang nélkül
  v.srcObject = host.stream;
  $('#overlay').classList.add('hidden');
  fillSelect($('#liveBitrate'), BITRATES, host.bitrate, ' Mbps');
  fillSelect($('#liveFps'), FPS_LIST, host.fps, '');
  startHostStats();
  openHostPeer();
}

function openHostPeer() {
  host.code = randomCode();
  const peer = new Peer(PREFIX + host.code, { debug: 1 });
  host.peer = peer;

  peer.on('open', () => {
    const url = new URL(location.href);
    url.search = '?room=' + host.code;
    url.hash = '';
    $('#shareLink').value = url.toString();
    $('#roomCode').textContent = host.code;
    addChat(null, `Élőben vagy! Szoba kód: ${host.code}. Küldd el a linket a haveroknak.`);
  });

  peer.on('connection', (conn) => {
    conn.on('open', () => {
      const name = cleanName(conn.metadata && conn.metadata.name, 'Néző');
      // a streamer hívja fel a nézőt a képernyő-streammel
      const call = peer.call(conn.peer, host.stream, {
        metadata: { codec: host.codec, bitrate: host.bitrate },
        sdpTransform: (sdp) => tuneSdp(sdp, host.codec, host.bitrate),
      });
      host.viewers.set(conn.peer, { conn, call, name });
      const pc = call.peerConnection;
      if (pc) {
        pc.addEventListener('connectionstatechange', () => {
          if (pc.connectionState === 'connected') applySenderParams(pc);
          if (pc.connectionState === 'failed') {
            addChat(null, `${name}: a P2P kapcsolat nem jött létre (NAT/tűzfal).`);
            conn.send({ type: 'sys', text: 'A közvetlen kapcsolat nem jött létre (valószínűleg NAT/tűzfal probléma).' });
          }
        });
      }
      conn.send({ type: 'hello', host: host.name });
      addChat(null, `${name} csatlakozott.`);
      broadcast({ type: 'sys', text: `${name} csatlakozott.` });
      syncViewers();
    });
    conn.on('data', (msg) => {
      if (msg && msg.type === 'react') { hostOnReact(conn.peer, msg.e); return; }
      if (!msg || msg.type !== 'chat') return;
      const v = host.viewers.get(conn.peer);
      const text = String(msg.text || '').slice(0, 300);
      if (!v || !text.trim()) return;
      addChat(v.name, text);
      broadcast({ type: 'chat', name: v.name, text });
    });
    const drop = () => {
      const v = host.viewers.get(conn.peer);
      if (!v) return;
      host.viewers.delete(conn.peer);
      try { v.call.close(); } catch {}
      addChat(null, `${v.name} kilépett.`);
      broadcast({ type: 'sys', text: `${v.name} kilépett.` });
      syncViewers();
    };
    conn.on('close', drop);
    conn.on('error', drop);
  });

  peer.on('disconnected', () => {
    // a jelzőszerverrel szakadt meg, a meglévő nézők maradnak; újra próbáljuk
    if (!peer.destroyed) peer.reconnect();
  });

  peer.on('error', (err) => {
    if (err.type === 'unavailable-id') {
      peer.destroy();
      openHostPeer(); // foglalt kód, új kódot generálunk
    } else if (err.type === 'peer-unavailable') {
      // néző eltűnt hívás előtt – nem gond
    } else {
      console.error(err);
      toast('Hiba: ' + err.type);
    }
  });
}

function stopHost() {
  if (!host.stream) return;
  broadcast({ type: 'end' });
  setTimeout(() => {
    for (const v of host.viewers.values()) {
      try { v.call.close(); v.conn.close(); } catch {}
    }
    host.viewers.clear();
    if (host.peer) host.peer.destroy();
  }, 300);
  host.stream.getTracks().forEach((t) => t.stop());
  host.stream = null;
  stopAppAudio();
  $('#video').srcObject = null;
  $('#overlay').textContent = 'A stream véget ért.';
  $('#overlay').classList.remove('hidden');
  $('#hostBar').classList.add('hidden');
  addChat(null, 'Stream leállítva.');
}

function startHostStats() {
  const el = $('#stats');
  const prev = new Map();
  const timer = setInterval(async () => {
    if (!host.stream) { clearInterval(timer); el.textContent = ''; return; }
    const s = host.stream.getVideoTracks()[0].getSettings();
    let lines = [`Forrás: ${s.width}×${s.height} @ ${Math.round(s.frameRate || 0)} fps`];
    let total = 0;
    for (const [id, v] of host.viewers) {
      const pc = v.call.peerConnection;
      if (!pc) continue;
      const stats = await pc.getStats();
      stats.forEach((r) => {
        if (r.type !== 'outbound-rtp' || r.kind !== 'video') return;
        const p = prev.get(id);
        let mbps = 0;
        if (p) mbps = ((r.bytesSent - p.bytes) * 8) / ((r.timestamp - p.ts) * 1000);
        prev.set(id, { bytes: r.bytesSent, ts: r.timestamp });
        total += mbps;
        const limNames = { cpu: 'processzor', bandwidth: 'sávszélesség', other: 'egyéb' };
        const lim = r.qualityLimitationReason && r.qualityLimitationReason !== 'none' ? ` ⚠ limit: ${limNames[r.qualityLimitationReason] || r.qualityLimitationReason}` : '';
        const c = r.codecId && stats.get(r.codecId);
        const codec = c ? c.mimeType.replace('video/', '') : '';
        const hw = r.powerEfficientEncoder === true ? 'HW' : r.powerEfficientEncoder === false ? 'SW' : '';
        const enc = [codec, hw].filter(Boolean).join(' ');
        lines.push(`${v.name}: ${r.frameWidth || '?'}×${r.frameHeight || '?'} ${Math.round(r.framesPerSecond || 0)}fps ${mbps.toFixed(1)} Mbps ${enc}${lim}`);
      });
    }
    if (host.viewers.size) lines.push(`Össz. feltöltés: ${total.toFixed(1)} Mbps`);
    el.textContent = lines.join('\n');
  }, 1000);
}

$('#startBtn').addEventListener('click', startHost);
$('#stopBtn').addEventListener('click', stopHost);
async function copyText(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch {
    toast('Nem sikerült másolni, jelöld ki kézzel.');
  }
}
$('#copyBtn').addEventListener('click', () => copyText($('#shareLink').value, 'Link kimásolva!'));
$('#copyCodeBtn').addEventListener('click', () => host.code && copyText(host.code, 'Kód kimásolva: ' + host.code));
$('#roomCode').addEventListener('click', () => $('#copyCodeBtn').click());
$('#liveBitrate').addEventListener('change', (e) => {
  host.bitrate = +e.target.value;
  for (const v of host.viewers.values()) if (v.call.peerConnection) applySenderParams(v.call.peerConnection);
  toast(`Bitráta: ${host.bitrate} Mbps / néző`);
});
$('#liveFps').addEventListener('change', async (e) => {
  host.fps = +e.target.value;
  const t = host.stream && host.stream.getVideoTracks()[0];
  if (t) await t.applyConstraints({ frameRate: { ideal: host.fps, max: host.fps } }).catch(() => {});
  for (const v of host.viewers.values()) if (v.call.peerConnection) applySenderParams(v.call.peerConnection);
  toast(`FPS: ${host.fps}`);
});

// ---------- NÉZŐ ----------
const viewer = { peer: null, conn: null, call: null, code: null, name: '' };

function startViewer() {
  viewer.name = cleanName($('#viewerName').value, 'Néző');
  localStorage.setItem('hl-name', viewer.name);
  show('live');
  $('#viewerBar').classList.remove('hidden');
  $('#overlay').textContent = 'Kapcsolódás…';

  const peer = new Peer({ debug: 1 });
  viewer.peer = peer;

  peer.on('open', () => {
    const conn = peer.connect(PREFIX + viewer.code, { metadata: { name: viewer.name }, reliable: true });
    viewer.conn = conn;
    conn.on('open', () => {
      $('#overlay').textContent = 'Várakozás a videóra…';
    });
    conn.on('data', (msg) => {
      if (!msg) return;
      if (msg.type === 'hello') addChat(null, `Csatlakoztál ${msg.host} streamjéhez.`);
      else if (msg.type === 'chat') addChat(msg.name, msg.text);
      else if (msg.type === 'sys') addChat(null, msg.text);
      else if (msg.type === 'viewers') renderViewers(msg.list);
      else if (msg.type === 'react') { if (msg.from !== (viewer.peer && viewer.peer.id)) showReaction(msg.e, msg.name); }
      else if (msg.type === 'end') endViewer('A stream véget ért.');
    });
    conn.on('close', () => endViewer('A kapcsolat megszakadt.'));
  });

  peer.on('call', (call) => {
    viewer.call = call;
    const meta = call.metadata || {};
    // csak fogadunk; a válaszban is a streamer által választott codec áll elöl,
    // mert a küldő a válasz első codecét használja
    call.answer(undefined, { sdpTransform: (sdp) => tuneSdp(sdp, meta.codec, meta.bitrate) });
    call.on('stream', async (stream) => {
      const v = $('#video');
      v.srcObject = stream;
      applyVolume();
      $('#overlay').classList.add('hidden');
      try {
        await v.play();
      } catch {
        // a böngésző nem engedte hanggal indítani: némítva indul, egy kattintás a hangszóróra
        v.muted = true;
        v.play().catch(() => {});
        updateVolumeUi();
        toast('Kattints a 🔇 gombra a hang bekapcsolásához.');
      }
      startViewerStats(call.peerConnection);
    });
  });

  peer.on('error', (err) => {
    if (err.type === 'peer-unavailable') endViewer('Nincs ilyen élő stream (rossz kód, vagy már véget ért).');
    else { console.error(err); toast('Hiba: ' + err.type); }
  });
}

function endViewer(text) {
  const o = $('#overlay');
  if (!o.classList.contains('hidden') && o.textContent === text) return;
  o.textContent = text;
  o.classList.remove('hidden');
  $('#video').srcObject = null;
  addChat(null, text);
  if (viewer.peer && !viewer.peer.destroyed) viewer.peer.destroy();
}

function startViewerStats(pc) {
  const el = $('#stats');
  let prev = null;
  const timer = setInterval(async () => {
    if (!pc || pc.connectionState === 'closed') { clearInterval(timer); el.textContent = ''; return; }
    if (!$('#showStats').checked) { el.textContent = ''; return; }
    const stats = await pc.getStats();
    let codec = '';
    let rtp = null;
    stats.forEach((r) => { if (r.type === 'inbound-rtp' && r.kind === 'video') rtp = r; });
    if (!rtp) return;
    const c = rtp.codecId && stats.get(rtp.codecId);
    if (c) codec = c.mimeType.replace('video/', '');
    let mbps = 0;
    if (prev) mbps = ((rtp.bytesReceived - prev.bytes) * 8) / ((rtp.timestamp - prev.ts) * 1000);
    prev = { bytes: rtp.bytesReceived, ts: rtp.timestamp };
    let rtt = '';
    stats.forEach((r) => {
      if (r.type === 'candidate-pair' && r.nominated && r.currentRoundTripTime != null) rtt = ` · ping ${Math.round(r.currentRoundTripTime * 1000)} ms`;
    });
    el.textContent = `${rtp.frameWidth || '?'}×${rtp.frameHeight || '?'} @ ${Math.round(rtp.framesPerSecond || 0)} fps · ${mbps.toFixed(1)} Mbps · ${codec}${rtt}\nelveszett csomag: ${rtp.packetsLost || 0}`;
  }, 1000);
}

$('#joinBtn').addEventListener('click', startViewer);
$('#viewerName').addEventListener('keydown', (e) => { if (e.key === 'Enter') startViewer(); });
$('#goJoinBtn').addEventListener('click', () => {
  const code = $('#joinCode').value.trim().toLowerCase();
  if (code) location.search = '?room=' + encodeURIComponent(code);
});
$('#joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#goJoinBtn').click(); });
// hangerő (a néző saját hangereje, megjegyezzük)
const vol = {
  level: localStorage.getItem('hl-volume') != null ? +localStorage.getItem('hl-volume') : 100,
  muted: localStorage.getItem('hl-muted') === '1',
};
function updateVolumeUi() {
  const v = $('#video');
  const muted = v.muted || vol.level === 0;
  $('#volume').value = vol.level;
  $('#volumeLabel').textContent = muted ? 'néma' : vol.level + '%';
  $('#muteBtn').textContent = muted ? '🔇' : vol.level < 40 ? '🔈' : vol.level < 75 ? '🔉' : '🔊';
}
function applyVolume() {
  if (host.stream) return; // a streamer saját előnézete mindig néma
  const v = $('#video');
  v.volume = vol.level / 100;
  v.muted = vol.muted;
  localStorage.setItem('hl-volume', vol.level);
  localStorage.setItem('hl-muted', vol.muted ? '1' : '0');
  updateVolumeUi();
}
function setVolume(level) {
  vol.level = Math.max(0, Math.min(100, Math.round(level)));
  if (vol.level > 0) vol.muted = false;
  applyVolume();
  $('#video').play().catch(() => {});
}
function toggleMute() {
  const v = $('#video');
  if (v.muted || vol.muted) {
    vol.muted = false;
    if (vol.level === 0) vol.level = 50;
  } else {
    vol.muted = true;
  }
  applyVolume();
  v.play().catch(() => {});
}
$('#volume').addEventListener('input', (e) => setVolume(+e.target.value));
$('#muteBtn').addEventListener('click', toggleMute);
// görgővel a videó fölött (teljes képernyőn is működik)
$('.videoWrap').addEventListener('wheel', (e) => {
  if (host.stream) return;
  e.preventDefault();
  setVolume(vol.level + (e.deltaY < 0 ? 5 : -5));
}, { passive: false });
document.addEventListener('keydown', (e) => {
  if (host.stream || $('#live').classList.contains('hidden')) return;
  if (e.target instanceof Element && e.target.matches('input, textarea, select')) return;
  if (e.key === 'm' || e.key === 'M') toggleMute();
  else if (e.key === 'ArrowUp') { e.preventDefault(); setVolume(vol.level + 5); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); setVolume(vol.level - 5); }
  else if (e.key === 'f' || e.key === 'F') $('#fsBtn').click();
});
updateVolumeUi();
$('#fsBtn').addEventListener('click', () => {
  const w = $('.videoWrap');
  if (document.fullscreenElement) document.exitFullscreen();
  else w.requestFullscreen();
});
$('#video').addEventListener('dblclick', () => $('#fsBtn').click());

// ---------- EMOJI REAKCIÓK ----------
const EMOJIS = ['🔥', '😂', '👏', '😮', '❤️', '💀', '🎉', '👀'];
const MAX_FLOATING = 40;

// a chat fölött nagyban, névvel; a videón csak kicsiben, a jobb alsó sarokban
function showReaction(e, name) {
  if (!EMOJIS.includes(e)) return;
  floatEmoji($('#chatReactLayer'), e, name, MAX_FLOATING);
  floatEmoji($('#reactLayer'), e, null, 8);
}
function floatEmoji(layer, e, name, max) {
  if (!layer) return;
  while (layer.childElementCount >= max) layer.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = 'react';
  el.style.left = 8 + Math.random() * (layer.classList.contains('corner') ? 45 : 70) + '%';
  el.style.setProperty('--sway', (Math.random() * 60 - 30).toFixed(0) + 'px');
  el.style.setProperty('--sway-s', (Math.random() * 16 - 8).toFixed(0) + 'px');
  const em = document.createElement('span');
  em.className = 'e';
  em.textContent = e;
  el.append(em);
  if (name) {
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = name;
    el.append(n);
  }
  el.addEventListener('animationend', () => el.remove());
  layer.append(el);
}

// Spam elleni fék ("token vödör"): egyszerre REACT_BURST reakciót lehet gyorsan küldeni,
// utána csak REACT_REFILL_MS-enként jön vissza egy. Rövid ideig lehet spamelni, sokáig nem.
const REACT_BURST = 6;
const REACT_REFILL_MS = 1000;
function makeBucket(cap, refillMs) {
  return { cap, refillMs, tokens: cap, t: Date.now() };
}
function bucketRefill(b) {
  const now = Date.now();
  b.tokens = Math.min(b.cap, b.tokens + (now - b.t) / b.refillMs);
  b.t = now;
}
function bucketTake(b) {
  bucketRefill(b);
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

// streamer: ő is betartatja (kicsit engedékenyebben a hálózati késés miatt), és továbbküldi
const reactBuckets = new Map();
function hostOnReact(peerId, e) {
  const v = host.viewers.get(peerId);
  if (!v || !EMOJIS.includes(e)) return;
  if (!reactBuckets.has(peerId)) reactBuckets.set(peerId, makeBucket(REACT_BURST + 1, REACT_REFILL_MS * 0.8));
  if (!bucketTake(reactBuckets.get(peerId))) return;
  showReaction(e, v.name);
  broadcast({ type: 'react', e, name: v.name, from: peerId });
}

const myBucket = makeBucket(REACT_BURST, REACT_REFILL_MS);
let lastReact = 0;
function updateReactButtons() {
  bucketRefill(myBucket);
  const empty = myBucket.tokens < 1;
  document.querySelectorAll('#reactions button').forEach((b) => b.classList.toggle('cool', empty));
  if (empty) setTimeout(updateReactButtons, 100);
}
function sendReaction(e) {
  if (!host.stream && !(viewer.conn && viewer.conn.open)) return;
  const now = Date.now();
  if (now - lastReact < 120) return; // ne lehessen egy kattintással kettőt
  if (!bucketTake(myBucket)) { updateReactButtons(); return; }
  lastReact = now;
  if (host.stream) {
    showReaction(e, host.name + ' (streamer)');
    broadcast({ type: 'react', e, name: host.name + ' (streamer)', from: 'host' });
  } else if (viewer.conn && viewer.conn.open) {
    showReaction(e, viewer.name);
    viewer.conn.send({ type: 'react', e });
  }
  updateReactButtons();
}

EMOJIS.forEach((e, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = e;
  b.title = `${e} (${i + 1})`;
  b.addEventListener('click', () => sendReaction(e));
  $('#reactions').append(b);
});
document.addEventListener('keydown', (ev) => {
  if ($('#live').classList.contains('hidden') || ev.ctrlKey || ev.altKey || ev.metaKey) return;
  if (ev.target instanceof Element && ev.target.matches('input, textarea, select')) return;
  const i = '12345678'.indexOf(ev.key);
  if (i >= 0) sendReaction(EMOJIS[i]);
});

// ---------- CHAT ----------
$('#chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#chatInput');
  const text = input.value.trim().slice(0, 300);
  if (!text) return;
  input.value = '';
  if (host.stream) {
    addChat(host.name + ' (streamer)', text);
    broadcast({ type: 'chat', name: host.name + ' (streamer)', text });
  } else if (viewer.conn && viewer.conn.open) {
    viewer.conn.send({ type: 'chat', text });
  }
});

window.addEventListener('beforeunload', () => {
  if (host.stream) broadcast({ type: 'end' });
});

// ---------- indulás ----------
const room = params.get('room');
if (room) {
  viewer.code = room.toLowerCase().replace(/[^a-z0-9]/g, '');
  $('#joinRoomLabel').textContent = viewer.code;
  show('join');
  $('#viewerName').focus();
} else {
  show('home');
}
