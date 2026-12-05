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
// chat sor: időbélyeg, a streamer más színnel, @név kiemelés, kattintható linkek
function addChat(name, text, o = {}) {
  const box = $('#chat');
  const div = document.createElement('div');
  const time = document.createElement('span');
  time.className = 'time';
  time.textContent = new Date().toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });
  if (name === null) {
    div.className = 'sys';
    div.append(time, document.createTextNode(text));
  } else {
    div.className = 'msg' + (o.host ? ' host' : '') + (o.self ? ' self' : '') + (o.mention ? ' mention' : '');
    if (!o.host && !o.self) {
      div.dataset.who = name.toLowerCase();
      if (isMuted(name)) div.classList.add('muted');
    }
    const b = document.createElement('b');
    b.textContent = (o.host ? '🎥 ' : '') + name + ': ';
    div.append(time, b);
    if (o.img) {
      const img = document.createElement('img');
      img.className = 'chatImg';
      img.src = o.img;
      img.alt = 'képkocka';
      img.title = 'Kattints a nagyításhoz';
      img.addEventListener('click', () => openLightbox(o.img));
      img.addEventListener('load', () => { if (atBottomNow) box.scrollTop = box.scrollHeight; });
      div.append(img);
    } else {
      appendLinkified(div, text);
    }
  }
  const atBottomNow = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  box.append(div);
  if (atBottom) box.scrollTop = box.scrollHeight;
}
// nézőlista; a streamernél kirúgás gombbal
function appendLinkified(el, text) {
  const re = /https?:\/\/[^\s<>"]+/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) el.append(document.createTextNode(text.slice(last, m.index)));
    const a = document.createElement('a');
    a.href = m[0];
    a.textContent = m[0];
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    el.append(a);
    last = re.lastIndex;
  }
  if (last < text.length) el.append(document.createTextNode(text.slice(last)));
}
function myChatName() {
  return host.stream ? host.name : viewer.name;
}
// @név: kis-nagybetű mindegy, a név után nem jöhet betű/szám
function isMention(text) {
  const n = myChatName();
  if (!n) return false;
  const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('@' + esc + '(?![\\p{L}\\d])', 'iu').test(text);
}
// --- chat némítás: egy-egy ember üzenetei és emojijai csak nálam rejtve (név alapján, megjegyezzük) ---
const mutedNames = new Set(JSON.parse(localStorage.getItem('hl-muted-names') || '[]'));
function isMuted(name) {
  return !!name && mutedNames.has(String(name).replace(/^🎥 /, '').toLowerCase());
}
function toggleMuteName(name) {
  const k = name.toLowerCase();
  if (mutedNames.has(k)) mutedNames.delete(k); else mutedNames.add(k);
  localStorage.setItem('hl-muted-names', JSON.stringify([...mutedNames]));
  document.querySelectorAll('#chat [data-who]').forEach((d) => d.classList.toggle('muted', mutedNames.has(d.dataset.who)));
  toast(mutedNames.has(k) ? `🔇 ${name} elnémítva (csak nálad)` : `🔊 ${name} újra látszik`);
  if (host.stream) renderViewers(memberList(), true);
  else renderViewers(viewer.lastMembers || [], false);
}

// kapcsolat minősége a néző saját mérése alapján (ping, csomagvesztés, fps)
function qualityLevel(q) {
  if (!q || Date.now() - q.t > 10000) return 'none';
  // az fps nem számít: álló képnél a képernyőmegosztás eleve kevés képkockát küld
  if (q.loss >= 8 || q.rtt >= 300) return 'bad';
  if (q.loss >= 2 || q.rtt >= 150) return 'mid';
  return 'good';
}
function qualityDot(q) {
  const d = document.createElement('span');
  const lvl = qualityLevel(q);
  d.className = 'qdot ' + lvl;
  const names = { good: 'jó kapcsolat', mid: 'akadozhat', bad: 'rossz kapcsolat', none: 'nincs adat még' };
  d.title = names[lvl] + (q && lvl !== 'none' ? ` · ping ${q.rtt} ms · csomagvesztés ${q.loss}% · ${q.fps} fps` + (q.relay ? ' · továbbadással' : '') : '');
  return d;
}
function renderViewers(list, isHost) {
  $('#viewerCount').textContent = list.length;
  $('#liveViewers').textContent = '👁 ' + list.length;
  const ul = $('#viewerList');
  ul.innerHTML = '';
  for (const m of list) {
    const li = document.createElement('li');
    const n = document.createElement('span');
    n.textContent = m.name;
    if (m.afk) n.className = 'afk';
    if (isMuted(m.name)) n.classList.add('mutedName');
    if (isHost) li.append(qualityDot(m.q));
    li.append(n);
    const tags = [];
    if (m.afk) tags.push('💤 nincs ott');
    if (m.co) tags.push('📺 streamel');
    if (m.relaying) tags.push(`↪ továbbad ${m.relaying}`);
    if (m.relayed) tags.push(`↩ ${m.relayed}-tól`);
    if (tags.length) {
      const t = document.createElement('span');
      t.className = 'tag';
      t.textContent = tags.join(' · ');
      li.append(t);
    }
    const me = viewer.peer && viewer.peer.id;
    if (m.id !== me) {
      const mu = document.createElement('button');
      mu.className = 'muteName' + (isHost ? '' : ' push');
      mu.type = 'button';
      mu.textContent = isMuted(m.name) ? '🔇' : '💬';
      mu.title = isMuted(m.name) ? `${m.name} üzenetei rejtve – kattints a visszakapcsoláshoz` : `${m.name} üzeneteinek és emojijainak elrejtése (csak nálad)`;
      mu.addEventListener('click', () => toggleMuteName(m.name));
      li.append(mu);
    }
    if (isHost) {
      const k = document.createElement('button');
      k.className = 'kick';
      k.type = 'button';
      k.textContent = '✕';
      k.title = m.name + ' kirúgása';
      k.addEventListener('click', () => kickViewer(m.id));
      li.append(k);
    }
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
const HOST_SCREEN = 'host-screen';
const HOST_CAM = 'host-cam';
const RELAY_MAX = 3; // egy továbbadó néző ennyi másik nézőt szolgál ki
const CAM_BITRATE = 1.5;
const CO_BITRATE = 8;
// a PeerJS beépített (ingyenes) STUN/TURN szerverei
const DEFAULT_ICE = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },
];

const host = {
  peer: null,
  stream: null,
  cam: null,
  code: null,
  name: '',
  title: '',
  password: '',
  locked: false,
  startedAt: 0,
  bitrate: 15,
  fps: 60,
  hint: 'motion',
  codec: 'H264',
  maxDirect: 0,
  turn: null,
  paused: false,
  pause: null,
  slow: 0, // lassú chat: ennyi mp-enként írhat egy néző (0 = ki)
  sum: { msgs: 0, reacts: {}, clips: 0, imgs: 0, names: new Set(), peak: 0 }, // { canvas, track, timer }
  banned: new Set(),
  feeds: [], // a szoba összes streamje: [{ id, owner, name, kind }]
  // peerId -> { conn, name, calls: Map(feedId -> call), source: 'host' | relayPeerId, relayOk, gotScreen, children: Set, co }
  viewers: new Map(),
};

function peerConfig(extraTurn) {
  const ice = DEFAULT_ICE.slice();
  if (extraTurn && extraTurn.urls) ice.push(extraTurn);
  return { iceServers: ice, sdpSemantics: 'unified-plan' };
}

function applySenderParams(pc, o = {}) {
  if (!pc) return;
  const bitrate = o.bitrate != null ? o.bitrate : host.bitrate;
  const fps = o.fps != null ? o.fps : host.fps;
  const hint = o.hint || host.hint;
  for (const sender of pc.getSenders()) {
    if (!sender.track || sender.track.kind !== 'video') continue;
    const p = sender.getParameters();
    if (!p.encodings || !p.encodings.length) p.encodings = [{}];
    p.encodings[0].maxBitrate = bitrate * 1_000_000;
    p.encodings[0].maxFramerate = fps;
    p.encodings[0].scaleResolutionDownBy = 1; // soha ne skálázza le a felbontást magától
    p.encodings[0].priority = 'high';
    p.encodings[0].networkPriority = 'high';
    p.degradationPreference = hint === 'motion' ? 'maintain-framerate' : 'maintain-resolution';
    sender.setParameters(p).catch((e) => console.warn('setParameters:', e));
  }
}

function watchPc(call, onConnected, onFailed) {
  const pc = call.peerConnection;
  if (!pc) return;
  pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'connected' && onConnected) onConnected(pc);
    if (pc.connectionState === 'failed' && onFailed) onFailed(pc);
  });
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

function broadcast(msg, exceptId) {
  for (const [id, v] of host.viewers) if (id !== exceptId && v.conn.open) v.conn.send(msg);
}
function memberList() {
  return [...host.viewers.entries()].map(([id, v]) => ({
    id,
    name: v.name,
    co: !!v.co,
    relayed: v.source && v.source !== 'host' ? (host.viewers.get(v.source) || {}).name || '?' : null,
    relaying: v.children.size,
    q: v.q || null,
    afk: !!v.afk,
  }));
}
function syncViewers() {
  const list = memberList();
  renderViewers(list, true);
  broadcast({ type: 'viewers', list });
}
function roomInfo() {
  return {
    type: 'info',
    host: host.name,
    title: host.title,
    startedAt: host.startedAt,
    viewers: host.viewers.size,
    needPw: !!host.password,
    locked: host.locked,
  };
}
function hostFeedList() {
  const list = [{ id: HOST_SCREEN, owner: host.peer ? host.peer.id : '', name: host.name, kind: 'screen' }];
  if (host.cam) list.push({ id: HOST_CAM, owner: host.peer ? host.peer.id : '', name: host.name, kind: 'cam' });
  for (const [id, v] of host.viewers) if (v.co) list.push({ id: id + '-screen', owner: id, name: v.name, kind: 'screen' });
  return list;
}
function broadcastFeeds() {
  host.feeds = hostFeedList();
  broadcast({ type: 'feeds', list: host.feeds });
  syncFeedList(host.feeds);
}

async function startHost() {
  host.sum = { msgs: 0, reacts: {}, clips: 0, imgs: 0, names: new Set(), peak: 0 };
  host.slow = 0;
  updateSlowBtn();
  host.name = cleanName($('#hostName').value, 'Streamer');
  host.title = ($('#streamTitle').value || '').trim().slice(0, 60);
  host.password = ($('#roomPw').value || '').trim();
  host.bitrate = +$('#bitrate').value;
  host.fps = +$('#fps').value;
  host.hint = $('#hint').value;
  host.maxDirect = +$('#maxDirect').value;
  const turnUrl = ($('#turnUrl').value || '').trim();
  host.turn = turnUrl ? { urls: turnUrl, username: $('#turnUser').value.trim(), credential: $('#turnPass').value } : null;
  localStorage.setItem('hl-title', host.title);
  localStorage.setItem('hl-turn', JSON.stringify(host.turn || {}));
  const res = $('#resolution').value;
  unlockSound();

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
  const rawAudio = deviceAudio ? deviceAudio.getAudioTracks() : display.getAudioTracks();
  host.stream = new MediaStream([...display.getVideoTracks(), ...withOutGain(rawAudio)]);

  const vTrack = host.stream.getVideoTracks()[0];
  vTrack.contentHint = host.hint;
  vTrack.addEventListener('ended', stopHost);
  for (const a of host.stream.getAudioTracks()) a.contentHint = 'music';

  host.startedAt = Date.now();
  show('live');
  $('#hostBar').classList.remove('hidden');
  $('#overlay').classList.add('hidden');
  setFeedStream({ id: HOST_SCREEN, kind: 'screen', name: host.name + ' (te)', local: true }, host.stream);
  setLiveTitle(host.title);
  startLiveTimer(host.startedAt);
  fillSelect($('#liveBitrate'), BITRATES, host.bitrate, ' Mbps');
  fillSelect($('#liveFps'), FPS_LIST, host.fps, '');
  autoQ.max = host.bitrate;
  autoQ.goodSince = 0;
  updateAutoQBtn();
  $('#outVolBox').classList.toggle('hidden', !host.stream.getAudioTracks().length);
  setOutVol(outVol.level);
  renderViewers([], true);
  startHostStats();
  openHostPeer();
  if (localStorage.getItem('hl-clip') === '1') startClip();
  updateClipButtons();
}

// --- állandó szoba kód: újratöltés után is ugyanaz, így a link előre elküldhető ---
function myRoomCode() {
  let c = localStorage.getItem('hl-room');
  if (!c || !/^[a-z0-9]{4,12}$/.test(c)) {
    c = randomCode();
    localStorage.setItem('hl-room', c);
  }
  return c;
}
function roomUrl(code) {
  const url = new URL(location.href);
  url.search = '?room=' + code;
  url.hash = '';
  return url.toString();
}
function renderHomeLink() {
  const c = myRoomCode();
  $('#homeCode').textContent = c;
  $('#homeLink').value = roomUrl(c);
}
$('#homeCopy').addEventListener('click', () => copyText($('#homeLink').value, 'Link kimásolva!'));
$('#homeCode').addEventListener('click', () => copyText(myRoomCode(), 'Kód kimásolva!'));
$('#homeNewCode').addEventListener('click', () => {
  if (!confirm('Új szoba kódot kérsz? A régi link ezután nem fog működni.')) return;
  localStorage.setItem('hl-room', randomCode());
  renderHomeLink();
  toast('Új kód: ' + myRoomCode());
});

function openHostPeer(tries = 0) {
  host.code = myRoomCode();
  const peer = new Peer(PREFIX + host.code, { debug: 1, config: peerConfig(host.turn) });
  host.peer = peer;

  peer.on('open', () => {
    $('#shareLink').value = roomUrl(host.code);
    $('#roomCode').textContent = host.code;
    host.feeds = hostFeedList();
    addChat(null, `Élőben vagy! Szoba kód: ${host.code}. Küldd el a linket a haveroknak.` + (host.password ? ' A jelszót külön küldd el.' : ''));
  });

  peer.on('connection', (conn) => {
    conn.on('open', () => hostOnConnect(conn));
    conn.on('data', (msg) => hostOnData(conn.peer, msg));
    // csak akkor dobjuk, ha ez még a néző aktuális kapcsolata (újracsatlakozásnál jön egy új)
    const drop = () => { const v = host.viewers.get(conn.peer); if (v && v.conn === conn) hostDrop(conn.peer); };
    conn.on('close', drop);
    conn.on('error', drop);
  });

  // társ-streamerek hívásai
  peer.on('call', onIncomingCall);

  peer.on('disconnected', () => {
    // a jelzőszerverrel szakadt meg, a meglévő nézők maradnak; újra próbáljuk
    if (!peer.destroyed) peer.reconnect();
  });

  peer.on('error', (err) => {
    if (err.type === 'unavailable-id') {
      peer.destroy();
      if (!host.stream) return;
      // újratöltés után a régi kapcsolat még pár másodpercig foglalja a kódot: várunk rá
      if (tries < 5) {
        if (tries === 0) addChat(null, 'A szoba kód még foglalt (az előző munkamenet), pár másodperc…');
        setTimeout(() => { if (host.stream) openHostPeer(tries + 1); }, 2500);
      } else {
        localStorage.setItem('hl-room', randomCode());
        renderHomeLink();
        addChat(null, 'A régi kód foglalt maradt, új kódot kaptál – küldd el újra a linket!');
        openHostPeer();
      }
    } else if (err.type === 'peer-unavailable') {
      // néző eltűnt hívás előtt – nem gond
    } else {
      console.error(err);
      toast('Hiba: ' + err.type);
    }
  });
}

function denyConn(conn, reason) {
  conn.send({ type: 'denied', reason });
  setTimeout(() => conn.close(), 500);
}

function hostOnConnect(conn) {
  const md = conn.metadata || {};
  if (md.probe) {
    // csak benéz: cím, nézők száma, kell-e jelszó
    conn.send(roomInfo());
    setTimeout(() => conn.close(), 1500);
    return;
  }
  const name = cleanName(md.name, 'Néző');
  if (host.banned.has(name.toLowerCase())) return denyConn(conn, 'kicked');
  if (host.locked) return denyConn(conn, 'locked');
  if (host.password && md.pw !== host.password) {
    addChat(null, `${name} rossz jelszóval próbált belépni.`);
    return denyConn(conn, 'pw');
  }
  if (host.viewers.has(conn.peer)) hostDrop(conn.peer, true); // ugyanaz a néző újracsatlakozott
  const v = { conn, name, calls: new Map(), source: null, relayOk: !!md.relay, gotScreen: false, children: new Set(), co: null };
  host.viewers.set(conn.peer, v);
  conn.send({
    type: 'hello',
    host: host.name,
    hostId: host.peer.id,
    title: host.title,
    startedAt: host.startedAt,
    codec: host.codec,
    bitrate: host.bitrate,
    turn: host.turn,
    members: memberList(),
    feeds: host.feeds,
    paused: host.paused,
    slow: host.slow,
  });
  host.sum.names.add(name);
  host.sum.peak = Math.max(host.sum.peak, host.viewers.size);
  const joinText = md.re ? `${name} visszacsatlakozott.` : `${name} csatlakozott.`;
  addChat(null, joinText);
  playSound('join');
  broadcast({ type: 'sys', text: joinText, sound: 'join' }, conn.peer);
  syncViewers();
  // képek: fő kép (közvetlenül vagy továbbadóval), kamera, társ-streamek
  assignScreen(conn.peer);
  if (host.cam) callFeed(conn.peer, HOST_CAM, host.cam, CAM_BITRATE);
  for (const [id, o] of host.viewers) if (o.co && id !== conn.peer && o.conn.open) o.conn.send({ type: 'co-call', peers: [conn.peer] });
}

function callFeed(peerId, feedId, stream, bitrate) {
  const v = host.viewers.get(peerId);
  if (!v || !stream || !host.peer) return;
  const old = v.calls.get(feedId);
  if (old) { try { old.close(); } catch {} }
  const kind = feedId === HOST_CAM ? 'cam' : 'screen';
  const call = host.peer.call(peerId, stream, {
    metadata: { feed: feedId, kind, name: host.name, codec: host.codec, bitrate },
    sdpTransform: (sdp) => tuneSdp(sdp, host.codec, bitrate),
  });
  if (!call) return;
  v.calls.set(feedId, call);
  const opts = kind === 'cam' ? { bitrate, fps: 30, hint: 'motion' } : {};
  if (host.paused) swapOutgoing(call.peerConnection, kind);
  watchPc(call, (pc) => { applySenderParams(pc, opts); if (host.paused) swapOutgoing(pc, kind); }, () => {
    if (kind !== 'screen') return;
    addChat(null, `${v.name}: a P2P kapcsolat nem jött létre (NAT/tűzfal).`);
    if (v.conn.open) v.conn.send({ type: 'sys', text: 'A közvetlen kapcsolat nem jött létre (NAT/tűzfal). Kérd meg a streamert, hogy adjon meg TURN szervert a haladó beállításokban.' });
  });
}

// fő kép kiosztása: közvetlenül a streamertől, vagy (ha sok a néző) egy továbbadó nézőtől
function assignScreen(peerId) {
  const v = host.viewers.get(peerId);
  if (!v) return;
  const direct = [...host.viewers.values()].filter((o) => o.source === 'host').length;
  let relay = null;
  if (host.maxDirect > 0 && direct >= host.maxDirect) {
    relay = [...host.viewers.entries()].find(([id, o]) =>
      id !== peerId && o.relayOk && o.source === 'host' && o.gotScreen && o.children.size < RELAY_MAX && o.conn.open);
  }
  if (relay) {
    const [rid, r] = relay;
    v.source = rid;
    r.children.add(peerId);
    r.conn.send({ type: 'relay-to', peer: peerId });
    addChat(null, `${v.name} a képet ${r.name} gépéről kapja (továbbadás).`);
  } else {
    if (host.maxDirect > 0 && direct >= host.maxDirect) {
      addChat(null, `Nincs szabad továbbadó, ${v.name} tőled kapja a képet.`);
    }
    v.source = 'host';
    callFeed(peerId, HOST_SCREEN, host.stream, host.bitrate);
  }
  syncViewers();
}

function hostOnData(peerId, msg) {
  const v = host.viewers.get(peerId);
  if (!msg || !v) return;
  if (msg.type === 'react') return hostOnReact(peerId, msg.e);
  if (msg.type === 'chat') {
    const text = String(msg.text || '').slice(0, 300);
    if (!text.trim()) return;
    if (host.slow && Date.now() - (v.lastChat || 0) < host.slow * 1000 - 500) {
      if (v.conn.open) v.conn.send({ type: 'sys', text: `🐢 Lassú chat: ${host.slow} mp-enként írhatsz.` });
      return;
    }
    v.lastChat = Date.now();
    if (text.startsWith('/')) { runCommand(v.name, text, (t) => v.conn.open && v.conn.send({ type: 'sys', text: t })); return; }
    host.sum.msgs++;
    const mention = isMention(text);
    if (!isMuted(v.name)) playSound(mention ? 'mention' : 'chat');
    addChat(v.name, text, { mention });
    broadcast({ type: 'chat', name: v.name, text, from: peerId });
  } else if (msg.type === 'img') {
    const data = String(msg.data || '');
    if (!IMG_RE.test(data) || data.length > IMG_MAX) return;
    if (Date.now() - (v.lastImg || 0) < IMG_COOLDOWN - 1000) return;
    v.lastImg = Date.now();
    host.sum.imgs++;
    addChat(v.name, '', { img: data });
    if (!isMuted(v.name)) playSound('chat');
    broadcast({ type: 'img', name: v.name, data, from: peerId });
  } else if (msg.type === 'afk') {
    v.afk = !!msg.on;
    syncViewers();
  } else if (msg.type === 'q') {
    const q = { rtt: Math.max(0, Math.round(+msg.rtt || 0)), loss: Math.max(0, Math.round((+msg.loss || 0) * 10) / 10), fps: Math.round(+msg.fps || 0), want: host.fps, relay: !!msg.relay, t: Date.now() };
    const before = qualityLevel(v.q);
    v.q = q;
    if (qualityLevel(q) !== before || !v.qShown || Date.now() - v.qShown > 5000) {
      v.qShown = Date.now();
      renderViewers(memberList(), true);
    }
  } else if (msg.type === 'got-screen') {
    v.gotScreen = true;
  } else if (msg.type === 'co-start') {
    if (v.co) return;
    v.co = { feedId: peerId + '-screen' };
    const peers = [...host.viewers.entries()].filter(([id, o]) => id !== peerId && o.conn.open).map(([id]) => id);
    peers.push(host.peer.id);
    broadcastFeeds();
    v.conn.send({ type: 'co-call', peers });
    addChat(null, `📺 ${v.name} is streamel. Fent a sávban válthatsz, vagy nézheted egymás mellett.`);
    broadcast({ type: 'sys', text: `📺 ${v.name} is streamel. Fent a sávban válthatsz, vagy nézheted egymás mellett.` });
    syncViewers();
  } else if (msg.type === 'co-stop') {
    removeCoStream(peerId);
  } else if (msg.type === 'clip') {
    host.sum.clips++;
    addChat(null, `🎬 ${v.name} klipet mentett.`);
    broadcast({ type: 'sys', text: `🎬 ${v.name} klipet mentett.` }, peerId);
  }
}

function removeCoStream(peerId) {
  const v = host.viewers.get(peerId);
  if (!v || !v.co) return;
  const feedId = v.co.feedId;
  v.co = null;
  removeFeedMedia(feedId);
  broadcastFeeds();
  addChat(null, `${v.name} abbahagyta a streamelést.`);
  broadcast({ type: 'sys', text: `${v.name} abbahagyta a streamelést.` });
  syncViewers();
}

function hostDrop(peerId, quiet) {
  const v = host.viewers.get(peerId);
  if (!v) return;
  host.viewers.delete(peerId);
  for (const c of v.calls.values()) { try { c.close(); } catch {} }
  if (quiet) { try { v.conn.close(); } catch {} }
  if (v.source && v.source !== 'host' && host.viewers.has(v.source)) host.viewers.get(v.source).children.delete(peerId);
  if (v.co) {
    removeFeedMedia(v.co.feedId);
    broadcastFeeds();
  }
  if (!quiet) {
    addChat(null, `${v.name} kilépett.`);
    playSound('leave');
    broadcast({ type: 'sys', text: `${v.name} kilépett.`, sound: 'leave' });
  }
  // akik tőle kapták a képet, kapjanak új forrást
  for (const cid of v.children) {
    const c = host.viewers.get(cid);
    if (!c) continue;
    c.source = null;
    if (c.conn.open) c.conn.send({ type: 'sys', text: 'A továbbadó kilépett, új forrás keresése…' });
    assignScreen(cid);
  }
  syncViewers();
}

function kickViewer(peerId) {
  const v = host.viewers.get(peerId);
  if (!v) return;
  if (!confirm(`Kirúgod ${v.name}-t? Ezzel a névvel nem tud visszajönni, amíg tart a stream.`)) return;
  host.banned.add(v.name.toLowerCase());
  if (v.conn.open) v.conn.send({ type: 'kicked' });
  addChat(null, `${v.name} ki lett rúgva.`);
  setTimeout(() => { try { v.conn.close(); } catch {} hostDrop(peerId); }, 300);
}

function stopHost() {
  if (!host.stream) return;
  const summary = { ...host.sum, dur: Date.now() - host.startedAt, title: host.title };
  setTimeout(() => showSummary(summary), 400);
  broadcast({ type: 'end' });
  if (rec.mr) rec.mr.stop();
  setTimeout(() => {
    for (const v of host.viewers.values()) {
      for (const c of v.calls.values()) { try { c.close(); } catch {} }
      try { v.conn.close(); } catch {}
    }
    host.viewers.clear();
    if (host.peer) host.peer.destroy();
  }, 300);
  if (host.pause) { clearInterval(host.pause.timer); host.pause.track.stop(); host.pause = null; }
  host.paused = false;
  $('#pauseBadge').classList.add('hidden');
  $('#pauseBtn').textContent = '⏸ Szünet';
  $('#pauseBtn').classList.remove('paused');
  stopClip();
  host.stream.getTracks().forEach((t) => t.stop());
  stopOutGain();
  stopMonitor();
  host.stream = null;
  if (host.cam) { host.cam.getTracks().forEach((t) => t.stop()); host.cam = null; }
  stopAppAudio();
  clearAllMedia();
  stopLiveTimer();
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
    const lines = [`Forrás: ${s.width}×${s.height} @ ${Math.round(s.frameRate || 0)} fps`];
    let total = 0;
    let relayed = 0;
    for (const [id, v] of host.viewers) {
      if (v.source && v.source !== 'host') { relayed++; continue; }
      const call = v.calls.get(HOST_SCREEN);
      const pc = call && call.peerConnection;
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
    if (relayed) lines.push(`Továbbadással kapja: ${relayed} néző`);
    if (host.viewers.size) lines.push(`Össz. feltöltés (fő kép): ${total.toFixed(1)} Mbps`);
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
function forScreenCalls(fn) {
  for (const v of host.viewers.values()) {
    const c = v.calls.get(HOST_SCREEN);
    if (c && c.peerConnection) fn(c.peerConnection);
  }
}
function setHostBitrate(b) {
  host.bitrate = b;
  $('#liveBitrate').value = b;
  forScreenCalls((pc) => applySenderParams(pc));
}
$('#liveBitrate').addEventListener('change', (e) => {
  setHostBitrate(+e.target.value);
  autoQ.max = host.bitrate; // kézi beállítás = ez a felső határ az automatikának
  autoQ.goodSince = 0;
  toast(`Bitráta: ${host.bitrate} Mbps / néző`);
});
$('#liveFps').addEventListener('change', async (e) => {
  host.fps = +e.target.value;
  const t = host.stream && host.stream.getVideoTracks()[0];
  if (t) await t.applyConstraints({ frameRate: { ideal: host.fps, max: host.fps } }).catch(() => {});
  forScreenCalls((pc) => applySenderParams(pc));
  toast(`FPS: ${host.fps}`);
});

// --- cím, szoba lezárása ---
$('#titleBtn').addEventListener('click', () => {
  const t = prompt('Stream címe:', host.title);
  if (t === null) return;
  host.title = t.trim().slice(0, 60);
  localStorage.setItem('hl-title', host.title);
  setLiveTitle(host.title);
  broadcast({ type: 'meta', title: host.title });
});
$('#lockBtn').addEventListener('click', () => {
  host.locked = !host.locked;
  $('#lockBtn').textContent = host.locked ? '🔒 Lezárva' : '🔓 Nyitott';
  $('#lockBtn').classList.toggle('locked', host.locked);
  addChat(null, host.locked ? 'A szoba lezárva: új nézők nem léphetnek be.' : 'A szoba újra nyitott.');
});

// --- webkamera ---
// --- kimenő hangerő: a hang egy erősítőn megy át, így stream közben állítható (0–200%) ---
const outVol = { ctx: null, gain: null, raw: [], level: +(localStorage.getItem('hl-outvol') || 100) };
function withOutGain(tracks) {
  outVol.raw = tracks;
  if (!tracks.length) return [];
  try {
    const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    const src = ctx.createMediaStreamSource(new MediaStream(tracks));
    const gain = ctx.createGain();
    gain.gain.value = outVol.level / 100;
    const dest = ctx.createMediaStreamDestination();
    dest.channelCount = 2;
    src.connect(gain).connect(dest);
    if (ctx.state === 'suspended') ctx.resume();
    outVol.ctx = ctx;
    outVol.gain = gain;
    const t = dest.stream.getAudioTracks()[0];
    t.contentHint = 'music';
    return [t];
  } catch (e) {
    console.warn('hangerő:', e);
    return tracks;
  }
}
function setOutVol(level) {
  outVol.level = Math.max(0, Math.min(200, Math.round(level)));
  localStorage.setItem('hl-outvol', outVol.level);
  if (outVol.gain) outVol.gain.gain.setTargetAtTime(outVol.level / 100, outVol.ctx.currentTime, 0.05);
  $('#outVol').value = outVol.level;
  $('#outVolLabel').textContent = outVol.level + '%';
}
function stopOutGain() {
  outVol.raw.forEach((t) => t.stop());
  outVol.raw = [];
  if (outVol.ctx) outVol.ctx.close().catch(() => {});
  outVol.ctx = null;
  outVol.gain = null;
}
$('#outVol').addEventListener('input', (e) => setOutVol(+e.target.value));
$('#outVolLabel').addEventListener('click', () => setOutVol(100));

// --- szünet / privát mód: a nézők egy elmosott állóképet látnak „Mindjárt jövök” felirattal, hang nincs ---
function makePauseTrack() {
  const c = document.createElement('canvas');
  c.width = 1280;
  c.height = 720;
  const ctx = c.getContext('2d');
  // az utolsó képkocka elmosva háttérnek
  const v = media.get(HOST_SCREEN) && media.get(HOST_SCREEN).video;
  const bg = document.createElement('canvas');
  bg.width = 320;
  bg.height = 180;
  const bctx = bg.getContext('2d');
  bctx.fillStyle = '#111';
  bctx.fillRect(0, 0, 320, 180);
  if (v && v.videoWidth) {
    bctx.filter = 'blur(6px) brightness(.45)';
    bctx.drawImage(v, -10, -10, 340, 200);
  }
  const started = Date.now();
  const draw = () => {
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(bg, 0, 0, 1280, 720);
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.fillRect(0, 0, 1280, 720);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 84px system-ui, sans-serif';
    ctx.fillText('⏸ Mindjárt jövök', 640, 340);
    ctx.font = '34px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,.8)';
    ctx.fillText(`${host.name} szünetet tart · ${fmtDuration(Date.now() - started)}`, 640, 410);
  };
  draw();
  const track = c.captureStream(5).getVideoTracks()[0];
  track.contentHint = 'detail';
  const timer = setInterval(draw, 500);
  return { canvas: c, track, timer };
}
// egy kimenő kapcsolat sávjainak cseréje (szünet ↔ élő kép), újratárgyalás nélkül
function swapOutgoing(pc, kind) {
  if (!pc || !host.stream) return;
  for (const t of pc.getTransceivers()) {
    const k = t.receiver && t.receiver.track && t.receiver.track.kind;
    if (!k || t.stopped) continue;
    let track = null;
    if (kind === 'cam') {
      track = host.paused ? null : (host.cam && host.cam.getTracks().find((x) => x.kind === k)) || null;
    } else if (k === 'video') {
      track = host.paused && host.pause ? host.pause.track : host.stream.getVideoTracks()[0];
    } else {
      track = host.paused ? null : host.stream.getAudioTracks()[0] || null;
    }
    t.sender.replaceTrack(track).catch(() => {});
  }
}
function setPaused(on) {
  if (!host.stream || on === host.paused) return;
  if (on) host.pause = makePauseTrack();
  host.paused = on;
  for (const v of host.viewers.values()) {
    for (const [feedId, call] of v.calls) swapOutgoing(call.peerConnection, feedId === HOST_CAM ? 'cam' : 'screen');
  }
  if (!on && host.pause) {
    clearInterval(host.pause.timer);
    host.pause.track.stop();
    host.pause = null;
  }
  $('#pauseBtn').textContent = on ? '▶ Folytatás' : '⏸ Szünet';
  $('#pauseBtn').classList.toggle('paused', on);
  $('#pauseBadge').classList.toggle('hidden', !on);
  const text = on ? `⏸ ${host.name} szünetet tart, mindjárt jön.` : `▶ ${host.name} folytatja a streamet.`;
  addChat(null, on ? '⏸ Szünet: a nézők a „Mindjárt jövök” képet látják, a hangod nem megy ki. (B: folytatás)' : '▶ Újra élő vagy.');
  broadcast({ type: 'sys', text });
  broadcast({ type: 'pause', on });
}
$('#pauseBtn').addEventListener('click', () => setPaused(!host.paused));

async function toggleCam() {
  if (!host.stream) return;
  if (host.cam) {
    host.cam.getTracks().forEach((t) => t.stop());
    host.cam = null;
    for (const v of host.viewers.values()) {
      const c = v.calls.get(HOST_CAM);
      if (c) { try { c.close(); } catch {} v.calls.delete(HOST_CAM); }
    }
    removeFeedMedia(HOST_CAM);
    broadcastFeeds();
    $('#camBtn').textContent = '📷 Kamera';
    return;
  }
  try {
    host.cam = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      audio: false,
    });
  } catch (e) {
    toast('A kamerát nem sikerült elindítani: ' + e.name);
    return;
  }
  host.cam.getVideoTracks()[0].contentHint = 'motion';
  setFeedStream({ id: HOST_CAM, kind: 'cam', name: host.name, local: true }, host.cam);
  for (const id of host.viewers.keys()) callFeed(id, HOST_CAM, host.cam, CAM_BITRATE);
  broadcastFeeds();
  $('#camBtn').textContent = '📷 Kamera ki';
}
$('#camBtn').addEventListener('click', toggleCam);

// --- felvétel a saját gépre ---
const rec = { mr: null, writable: null, chunks: [], start: 0, timer: null, mime: '', name: '' };
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}
function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function pickRecMime() {
  const types = [
    'video/mp4;codecs=avc1.640033,mp4a.40.2',
    'video/mp4;codecs=avc1,opus',
    'video/mp4',
    'video/webm;codecs=h264,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm',
  ];
  const mime = types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
  return { mime, ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm' };
}
async function toggleRecording() {
  if (rec.mr) { rec.mr.stop(); return; }
  if (!host.stream || !window.MediaRecorder) return;
  let ext;
  ({ mime: rec.mime, ext } = pickRecMime());
  rec.name = `BroLive-${stamp()}.${ext}`;
  rec.writable = null;
  rec.chunks = [];
  // ha lehet, egyből fájlba írjuk (hosszú felvételnél nem telik meg a memória)
  if (window.showSaveFilePicker) {
    try {
      const handle = await showSaveFilePicker({
        suggestedName: rec.name,
        types: [{ description: 'Videó', accept: { [rec.mime.split(';')[0] || 'video/webm']: ['.' + ext] } }],
      });
      rec.writable = await handle.createWritable();
    } catch (e) {
      if (e.name === 'AbortError') return;
      rec.writable = null;
    }
  }
  let mr;
  try {
    mr = new MediaRecorder(host.stream, {
      mimeType: rec.mime || undefined,
      videoBitsPerSecond: Math.max(8, host.bitrate) * 1_000_000,
      audioBitsPerSecond: 256000,
    });
  } catch (e) {
    toast('A felvétel nem indult el: ' + e.message);
    if (rec.writable) rec.writable.abort().catch(() => {});
    return;
  }
  let chain = Promise.resolve();
  mr.ondataavailable = (e) => {
    if (!e.data || !e.data.size) return;
    if (rec.writable) { const w = rec.writable; chain = chain.then(() => w.write(e.data)); }
    else rec.chunks.push(e.data);
  };
  mr.onstop = async () => {
    clearInterval(rec.timer);
    $('#recBtn').textContent = '⏺ Felvétel';
    $('#recBtn').classList.remove('rec');
    try {
      if (rec.writable) {
        await chain;
        await rec.writable.close();
        toast('Felvétel elmentve: ' + rec.name);
      } else {
        downloadBlob(new Blob(rec.chunks, { type: rec.mime || 'video/webm' }), rec.name);
        toast('Felvétel letöltve: ' + rec.name);
      }
    } catch (e) {
      toast('Hiba a felvétel mentésekor: ' + e.message);
    }
    addChat(null, 'Felvétel leállítva.');
    rec.mr = null;
    rec.writable = null;
    rec.chunks = [];
  };
  mr.start(1000);
  rec.mr = mr;
  rec.start = Date.now();
  $('#recBtn').classList.add('rec');
  const tick = () => { $('#recBtn').textContent = '⏹ ' + fmtDuration(Date.now() - rec.start); };
  tick();
  rec.timer = setInterval(tick, 1000);
  addChat(null, 'Felvétel elindult (csak a te gépeden).');
}
$('#recBtn').addEventListener('click', toggleRecording);

// --- klip: a háttérben folyamatosan rögzít, gombnyomásra a legutóbbi ~30 mp-et menti ---
// Két felvevő fut 20 mp eltolással, mindegyik 40 mp-enként újraindul; mentéskor a régebbi
// (20–40 mp hosszú) anyagát mentjük. Így a memória is korlátos marad.
const CLIP_PERIOD = 40000;
const clip = { on: false, stream: null, slots: [], mime: '', ext: '', timers: [] };
function clipSource() {
  if (host.stream) return host.stream;
  const m = media.get(selectedFeed) || media.get(HOST_SCREEN);
  return m && !m.local ? m.stream : null;
}
function startClipSlot(slot) {
  if (slot.mr && slot.mr.state !== 'inactive') {
    slot.mr.ondataavailable = null;
    try { slot.mr.stop(); } catch {}
  }
  slot.chunks = [];
  slot.mr = null;
  if (!clip.stream || !clip.stream.getVideoTracks().some((t) => t.readyState === 'live')) return;
  try {
    const mr = new MediaRecorder(clip.stream, { mimeType: clip.mime || undefined, videoBitsPerSecond: 10_000_000, audioBitsPerSecond: 192000 });
    mr.ondataavailable = (e) => { if (e.data && e.data.size) slot.chunks.push(e.data); };
    mr.start(1000);
    slot.mr = mr;
    slot.start = Date.now();
  } catch (e) {
    console.warn('klip:', e);
  }
}
function restartClip() {
  for (const t of clip.timers) { clearTimeout(t); clearInterval(t); }
  clip.timers = [];
  for (const s of clip.slots) { if (s.mr) { s.mr.ondataavailable = null; try { s.mr.stop(); } catch {} } }
  clip.stream = clipSource();
  clip.slots = [{ chunks: [] }, { chunks: [] }];
  if (!clip.stream) return;
  const [a, b] = clip.slots;
  const cycle = (slot) => {
    // ha közben másik képet nézünk / új forrás jött, mindent újraindítunk
    if (clipSource() !== clip.stream) { restartClip(); return; }
    startClipSlot(slot);
  };
  startClipSlot(a);
  clip.timers.push(setInterval(() => cycle(a), CLIP_PERIOD));
  clip.timers.push(setTimeout(() => {
    startClipSlot(b);
    clip.timers.push(setInterval(() => cycle(b), CLIP_PERIOD));
  }, CLIP_PERIOD / 2));
}
function startClip() {
  if (!window.MediaRecorder) { toast('Ez a böngésző nem tud felvenni.'); return; }
  ({ mime: clip.mime, ext: clip.ext } = pickRecMime());
  clip.on = true;
  localStorage.setItem('hl-clip', '1');
  restartClip();
  updateClipButtons();
  addChat(null, '🎬 Klip mód be: mostantól bármikor elmentheted a legutóbbi ~30 mp-et (C).');
}
function stopClip() {
  for (const t of clip.timers) { clearTimeout(t); clearInterval(t); }
  clip.timers = [];
  for (const s of clip.slots) { if (s.mr) { s.mr.ondataavailable = null; try { s.mr.stop(); } catch {} } }
  clip.slots = [];
  clip.stream = null;
  clip.on = false;
  updateClipButtons();
}
async function saveClip() {
  if (!clip.on) { startClip(); return; }
  if (clip.saving) return;
  if (clipSource() !== clip.stream) { restartClip(); toast('Új képforrás, a klip most indul újra – pár mp múlva menthető.'); return; }
  const ready = clip.slots.filter((s) => s.mr && s.mr.state === 'recording');
  if (!ready.length || Date.now() - Math.min(...ready.map((s) => s.start)) < 2000) { toast('Még nincs elég anyag, pár másodperc…'); return; }
  const slot = ready.reduce((x, y) => (x.start <= y.start ? x : y)); // a régebbi = hosszabb
  const secs = Math.round((Date.now() - slot.start) / 1000);
  // az MP4 író csak időnként ad ki adatot: most kikényszerítjük, hogy a legfrissebb rész is benne legyen
  clip.saving = true;
  const mr = slot.mr;
  await new Promise((res) => {
    const done = () => { mr.removeEventListener('dataavailable', done); setTimeout(res, 0); };
    mr.addEventListener('dataavailable', done);
    try { mr.requestData(); } catch { done(); }
    setTimeout(done, 1500);
  });
  clip.saving = false;
  if (!slot.chunks.length) { toast('A klip mentése nem sikerült.'); return; }
  const blob = new Blob(slot.chunks.slice(), { type: clip.mime || 'video/webm' });
  downloadBlob(blob, `BroLive-klip-${stamp()}.${clip.ext}`);
  toast(`🎬 Klip mentve (${secs} mp)`);
  const who = host.stream ? host.name : viewer.name;
  if (host.stream) { host.sum.clips++; broadcast({ type: 'sys', text: `🎬 ${who} klipet mentett.` }); }
  else if (viewer.conn && viewer.conn.open) viewer.conn.send({ type: 'clip' });
  addChat(null, `🎬 Klip mentve (utolsó ${secs} mp).`);
}
function updateClipButtons() {
  document.querySelectorAll('.clipBtn').forEach((b) => {
    b.textContent = clip.on ? '🎬 Klip mentése' : '🎬 Klip';
    b.classList.toggle('armed', clip.on);
    b.title = clip.on ? 'A legutóbbi ~30 mp mentése (C)' : 'Klip mód bekapcsolása: utána bármikor mentheted a legutóbbi ~30 mp-et (C)';
  });
  document.querySelectorAll('.clipOff').forEach((b) => b.classList.toggle('hidden', !clip.on));
}
document.querySelectorAll('.clipBtn').forEach((b) => b.addEventListener('click', saveClip));
document.querySelectorAll('.clipOff').forEach((b) => b.addEventListener('click', () => {
  stopClip();
  localStorage.setItem('hl-clip', '0');
  toast('Klip mód kikapcsolva.');
}));
// gyorsbillentyűk: C = klip, B = szünet (streamer)
document.addEventListener('keydown', (e) => {
  if ($('#live').classList.contains('hidden') || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.target instanceof Element && e.target.matches('input, textarea, select')) return;
  if (e.key === 'c' || e.key === 'C') saveClip();
  else if ((e.key === 'b' || e.key === 'B') && host.stream) setPaused(!host.paused);
  else if (e.key === 'n' || e.key === 'N') toggleDnd();
});

// ---------- KÖZÖS: élő infó, időzítő ----------
let liveTimer = null;
function fmtDuration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const p = (n) => String(n).padStart(2, '0');
  return (h ? h + ':' : '') + p(m) + ':' + p(s % 60);
}
function startLiveTimer(startedAt) {
  stopLiveTimer();
  const tick = () => { $('#liveTimer').textContent = '⏱ ' + fmtDuration(Date.now() - startedAt); };
  tick();
  liveTimer = setInterval(tick, 1000);
}
function stopLiveTimer() {
  clearInterval(liveTimer);
  liveTimer = null;
}
function setLiveTitle(t) {
  $('#liveTitle').textContent = t || '';
  document.title = t ? `${t} – BroLive` : 'BroLive';
}

// ---------- KÖZÖS: hangjelzések ----------
const sound = { on: localStorage.getItem('hl-sound') !== '0', ctx: null };
function unlockSound() {
  try {
    if (!sound.ctx) sound.ctx = new AudioContext();
    if (sound.ctx.state === 'suspended') sound.ctx.resume();
  } catch {}
}
function playSound(kind) {
  if (!sound.on || !sound.ctx || dnd.on) return;
  const notes = {
    chat: [[880, 0.07]],
    mention: [[988, 0.08], [1319, 0.08], [988, 0.08], [1319, 0.12]],
    join: [[660, 0.08], [990, 0.12]],
    leave: [[660, 0.08], [440, 0.12]],
    live: [[523, 0.1], [659, 0.1], [784, 0.1], [1047, 0.18]],
  }[kind];
  if (!notes) return;
  try {
    const ctx = sound.ctx;
    if (ctx.state === 'suspended') ctx.resume();
    let t = ctx.currentTime + 0.01;
    for (const [f, d] of notes) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + d + 0.02);
      t += d;
    }
  } catch {}
}
function updateSoundBtn() {
  $('#soundBtn').textContent = sound.on ? '🔔' : '🔕';
  $('#soundBtn').title = sound.on ? 'Hangjelzés bekapcsolva (kattints a kikapcsoláshoz)' : 'Hangjelzés kikapcsolva';
}
$('#soundBtn').addEventListener('click', () => {
  sound.on = !sound.on;
  localStorage.setItem('hl-sound', sound.on ? '1' : '0');
  unlockSound();
  updateSoundBtn();
  if (sound.on) playSound('chat');
});
updateSoundBtn();

// nem zavarható mód: se hangjelzés, se repkedő emoji (a chat üzenetek megmaradnak)
const dnd = { on: localStorage.getItem('hl-dnd') === '1' };
function updateDndBtn() {
  const b = $('#dndBtn');
  b.classList.toggle('on', dnd.on);
  b.textContent = dnd.on ? '🌙 Nem zavarható' : '🌙';
  b.title = dnd.on ? 'Nem zavarható mód BE: nincs hangjelzés és emoji-repkedés (kattints a kikapcsoláshoz)' : 'Nem zavarható mód: kikapcsolja a hangjelzéseket és a repkedő emojikat';
  document.body.classList.toggle('dnd', dnd.on);
}
function toggleDnd() {
  dnd.on = !dnd.on;
  localStorage.setItem('hl-dnd', dnd.on ? '1' : '0');
  updateDndBtn();
  if (dnd.on) { $('#reactLayer').innerHTML = ''; $('#chatReactLayer').innerHTML = ''; }
  toast(dnd.on ? '🌙 Nem zavarható mód bekapcsolva' : 'Nem zavarható mód kikapcsolva');
}
$('#dndBtn').addEventListener('click', toggleDnd);
updateDndBtn();

// ---------- KÖZÖS: streamek (fő kép, kamera, társ-streamerek) megjelenítése ----------
const media = new Map(); // feedId -> { feed, stream, call, wrap, video, label, local }
let selectedFeed = null;
let layout = 'single'; // 'single' | 'grid'
let userPicked = false;
let pipHidden = false;

function screenFeeds() {
  return [...media.values()].filter((m) => m.feed.kind === 'screen');
}
function mainVideo() {
  const m = media.get(selectedFeed);
  return m && m.video;
}

function setFeedStream(feed, stream, call) {
  let m = media.get(feed.id);
  if (feed.kind === 'cam') {
    if (!m) { m = { feed }; media.set(feed.id, m); }
    m.feed = { ...m.feed, ...feed };
    m.call = call || null;
    m.local = !!feed.local;
    m.stream = stream;
    const pip = $('#camPip');
    if (pip.srcObject !== stream) pip.srcObject = stream;
    pip.play().catch(() => {});
    updatePip();
    return;
  }
  if (!m) {
    const wrap = document.createElement('div');
    wrap.className = 'feed';
    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.addEventListener('dblclick', () => $('#fsBtn').click());
    video.addEventListener('click', () => {
      if (zoomDragged) { zoomDragged = false; return; }
      if (layout === 'grid') { selectedFeed = feed.id; userPicked = true; layout = 'single'; renderLayout(); }
    });
    initZoom(video);
    const label = document.createElement('span');
    label.className = 'feedLabel';
    wrap.append(video, label);
    $('#feeds').append(wrap);
    m = { feed, wrap, video, label };
    media.set(feed.id, m);
  }
  m.feed = { ...m.feed, ...feed };
  m.local = !!feed.local;
  m.call = call || null;
  m.label.textContent = m.feed.name;
  if (m.stream !== stream) {
    m.stream = stream;
    m.video.srcObject = stream;
  }
  // alapból a streamer fő képe látszik
  if (!selectedFeed || !media.has(selectedFeed) || (!userPicked && feed.id === HOST_SCREEN)) selectedFeed = feed.id;
  $('#overlay').classList.add('hidden');
  renderLayout();
  playVideo(m);
}

function playVideo(m) {
  if (m.local) { m.video.muted = true; m.video.play().catch(() => {}); return; }
  m.video.play().catch(() => {
    // a böngésző nem engedte hanggal indítani: némítva indul, egy kattintás a hangszóróra
    vol.blocked = true;
    applyVolume();
    m.video.play().catch(() => {});
    toast('Kattints a 🔇 gombra a hang bekapcsolásához.');
  });
}

function removeFeedMedia(feedId) {
  const m = media.get(feedId);
  if (!m) return;
  media.delete(feedId);
  if (m.feed.kind === 'cam') {
    $('#camPip').srcObject = null;
    updatePip();
    return;
  }
  m.video.srcObject = null;
  m.wrap.remove();
  if (selectedFeed === feedId) {
    const next = media.get(HOST_SCREEN) || screenFeeds()[0];
    selectedFeed = next ? next.feed.id : null;
  }
  if (!screenFeeds().length && !host.stream) {
    $('#overlay').textContent = 'Várakozás a videóra…';
    $('#overlay').classList.remove('hidden');
  }
  renderLayout();
}

function clearAllMedia() {
  for (const id of [...media.keys()]) removeFeedMedia(id);
  selectedFeed = null;
  layout = 'single';
  userPicked = false;
}

// a szoba stream-listája alapján eltünteti a megszűnt streameket, frissíti a neveket
function syncFeedList(list) {
  const ids = new Set(list.map((f) => f.id));
  for (const [id, m] of [...media.entries()]) {
    if (m.local) continue;
    if (!ids.has(id)) removeFeedMedia(id);
  }
  for (const f of list) {
    const m = media.get(f.id);
    if (m && !m.local && m.label) { m.feed.name = f.name; m.label.textContent = f.name; }
  }
  renderLayout();
}

// streamenkénti hangerő: alapból nagy nézetben csak a kiválasztott szól, egymás mellett mind;
// a 🔊/🔇 gombbal egy stream kézzel mindig szólóra vagy mindig némára állítható
const feedVol = new Map(); // feedId -> { level: 0–100, on: null | true | false }
function feedVolOf(id) {
  if (!feedVol.has(id)) feedVol.set(id, { level: 100, on: null });
  return feedVol.get(id);
}
function feedAudible(m) {
  const f = feedVolOf(m.feed.id);
  if (f.on !== null) return f.on;
  return layout === 'grid' || m.feed.id === selectedFeed;
}
function feedSpkIcon(m) {
  const f = feedVolOf(m.feed.id);
  return !feedAudible(m) || f.level === 0 ? '🔇' : '🔊';
}

function renderLayout() {
  const screens = screenFeeds();
  const grid = layout === 'grid' && screens.length > 1;
  $('#feeds').classList.toggle('grid', grid);
  for (const m of screens) m.wrap.classList.toggle('main', m.feed.id === selectedFeed);
  const bar = $('#feedBar');
  bar.innerHTML = '';
  bar.classList.toggle('hidden', screens.length < 2);
  if (screens.length >= 2) {
    for (const m of screens) {
      const item = document.createElement('span');
      item.className = 'feedItem';
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = '📺 ' + m.feed.name;
      b.classList.toggle('active', !grid && m.feed.id === selectedFeed);
      b.addEventListener('click', () => { selectedFeed = m.feed.id; userPicked = true; layout = 'single'; renderLayout(); });
      item.append(b);
      if (!m.local) {
        const f = feedVolOf(m.feed.id);
        const sp = document.createElement('button');
        sp.type = 'button';
        sp.className = 'feedSpk';
        sp.textContent = feedSpkIcon(m);
        sp.title = 'Ennek a streamnek a hangja: kattintásra mindig szól / némítva (akkor is, ha nem ezt nézed)';
        sp.addEventListener('click', () => { f.on = !feedAudible(m); if (f.on && f.level === 0) f.level = 50; renderLayout(); playAll(); });
        const r = document.createElement('input');
        r.type = 'range';
        r.min = 0;
        r.max = 100;
        r.value = f.level;
        r.className = 'feedVol';
        r.title = m.feed.name + ' hangereje';
        r.addEventListener('input', () => { f.level = +r.value; applyVolume(); sp.textContent = feedSpkIcon(m); });
        item.append(sp, r);
      }
      bar.append(item);
    }
    const g = document.createElement('button');
    g.type = 'button';
    g.textContent = '⊞ Egymás mellett';
    g.classList.toggle('active', grid);
    g.addEventListener('click', () => { layout = 'grid'; renderLayout(); });
    bar.append(g);
  }
  applyVolume();
  updateZoomBtn();
}

function updatePip() {
  const cam = [...media.values()].find((m) => m.feed.kind === 'cam');
  $('#camPip').classList.toggle('hidden', !cam || pipHidden);
  const btn = $('#camHideBtn');
  btn.classList.toggle('hidden', !cam || !!host.stream);
  btn.textContent = pipHidden ? '📷 Kamera mutatása' : '📷 Kamera elrejtése';
}
$('#camHideBtn').addEventListener('click', () => { pipHidden = !pipHidden; updatePip(); });

// bejövő hívás (fő kép, kamera, társ-stream) – a streamernél és a nézőknél is
function onIncomingCall(call) {
  const meta = call.metadata || {};
  const known = host.stream
    ? host.viewers.has(call.peer)
    : call.peer === PREFIX + viewer.code || viewer.memberIds.has(call.peer);
  if (!known) { call.close(); return; }
  const feed = { id: meta.feed || HOST_SCREEN, kind: meta.kind || 'screen', name: meta.name || '?' };
  if (!host.stream && feed.id === HOST_SCREEN) feed.name = viewer.hostName || feed.name;
  // a válaszban is a küldő által választott codec áll elöl, mert a küldő a válasz első codecét használja
  call.answer(undefined, { sdpTransform: (sdp) => tuneSdp(sdp, meta.codec, meta.bitrate) });
  call.on('stream', (stream) => {
    setFeedStream(feed, stream, call);
    if (!host.stream && feed.id === HOST_SCREEN) onViewerGotScreen(stream);
  });
  call.on('close', () => {
    const m = media.get(feed.id);
    if (m && m.call === call) removeFeedMedia(feed.id);
  });
}

// --- képernyőkép ---
function takeScreenshot() {
  const v = mainVideo();
  if (!v || !v.videoWidth) { toast('Még nincs kép.'); return; }
  const c = document.createElement('canvas');
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  c.toBlob((blob) => {
    if (!blob) return;
    downloadBlob(blob, `BroLive-${stamp()}.png`);
    toast(`Képernyőkép mentve (${c.width}×${c.height})`);
  }, 'image/png');
}
$('#shotBtn').addEventListener('click', takeScreenshot);
$('#shotBtnHost').addEventListener('click', takeScreenshot);
document.addEventListener('keydown', (e) => {
  if ($('#live').classList.contains('hidden') || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.target instanceof Element && e.target.matches('input, textarea, select')) return;
  if (e.key === 'p' || e.key === 'P') takeScreenshot();
});

// ---------- NÉZŐ ----------
const viewer = {
  peer: null,
  conn: null,
  code: null,
  name: '',
  joined: false,
  hostName: '',
  codec: 'H264',
  bitrate: 15,
  memberIds: new Set(),
  screenStream: null,
  gotScreenSent: false,
  relayCalls: new Map(), // továbbadás: childPeerId -> call
  pendingRelay: new Set(),
  co: { stream: null, calls: new Map() },
  needPw: false,
  // 'idle' (belépés előtt) | 'waiting' (várószoba) | 'connecting' | 'live' | 'reconnecting' | 'ended'
  state: 'idle',
  pw: '',
  relay: false,
  probeId: 0,
  probeTimer: null,
  attemptId: 0,
  retryTimer: null,
  lostAt: 0,
  waited: false,
  everJoined: false,
  leaving: false,
  statsOn: false,
};

const WAIT_LIMIT = 60 * 60000; // várószoba: ennyit várunk a stream indulására
const RECONNECT_LIMIT = 15 * 60000; // megszakadt kapcsolat: ennyit próbálkozunk

function viewerPeer() {
  if (viewer.peer && !viewer.peer.destroyed) return viewer.peer;
  const turn = JSON.parse(localStorage.getItem('hl-turn') || '{}');
  const peer = new Peer({ debug: 1, config: peerConfig(turn.urls ? turn : null) });
  viewer.peer = peer;
  peer.on('call', onIncomingCall);
  peer.on('disconnected', () => {
    // a jelzőszerverrel szakadt meg (pl. rövid net-kiesés) – a meglévő P2P kép megy tovább, újra bejelentkezünk
    setTimeout(() => { if (!peer.destroyed && peer.disconnected) { try { peer.reconnect(); } catch {} } }, 1500);
  });
  peer.on('error', (err) => {
    const st = viewer.state;
    if (err.type === 'peer-unavailable') {
      // más néző eltűnése nem baj; ha a streamer nem elérhető: várakozunk / újrapróbáljuk
      if (!String(err.message || '').includes(PREFIX + viewer.code)) return;
      if (st === 'connecting') {
        viewer.waited = true;
        setOverlay('⏳ A stream még nem indult el.\nVárakozás – automatikusan belépsz, amint elindul.');
        scheduleReconnect();
      } else if (st === 'reconnecting') scheduleReconnect();
      else onRoomMissing();
    } else if (['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'].includes(err.type)) {
      console.warn('peer:', err.type);
      if (st === 'connecting' || st === 'reconnecting') scheduleReconnect();
      else if (st === 'idle' || st === 'waiting') { clearTimeout(viewer.probeTimer); viewer.probeTimer = setTimeout(probeRoom, 4000); }
    } else {
      console.error(err);
      toast('Hiba: ' + err.type);
    }
  });
  return peer;
}
function whenOpen(peer, fn) {
  if (peer.open) fn();
  else peer.once('open', fn);
}
function setOverlay(text) {
  const o = $('#overlay');
  o.textContent = text;
  o.classList.remove('hidden');
}

// belépés előtt benézünk: cím, ki streamel, mióta, hány néző, kell-e jelszó.
// Ha még nem élő (várószoba), 4 mp-enként újra megnézzük.
function probeRoom() {
  clearTimeout(viewer.probeTimer);
  if (!viewer.code) return;
  if (viewer.state !== 'idle' && viewer.state !== 'waiting') return;
  const peer = viewerPeer();
  if (peer.disconnected && !peer.destroyed) { try { peer.reconnect(); } catch {} }
  const id = ++viewer.probeId;
  viewer.probeTimer = setTimeout(() => { if (id === viewer.probeId) onRoomMissing(); }, 10000);
  whenOpen(peer, () => {
    if (id !== viewer.probeId) return;
    const c = peer.connect(PREFIX + viewer.code, { metadata: { probe: true } });
    c.on('data', (msg) => {
      if (!msg || msg.type !== 'info' || id !== viewer.probeId) return;
      clearTimeout(viewer.probeTimer);
      onRoomInfo(msg);
    });
  });
}
function onRoomMissing() {
  if (viewer.state !== 'idle' && viewer.state !== 'waiting') return;
  viewer.state = 'waiting';
  viewer.probeId++;
  renderRoomWaiting();
  clearTimeout(viewer.probeTimer);
  viewer.probeTimer = setTimeout(probeRoom, 4000);
}
function onRoomInfo(info) {
  if (viewer.state !== 'idle' && viewer.state !== 'waiting') return;
  const wasWaiting = viewer.state === 'waiting';
  viewer.state = 'idle';
  renderRoomInfo(info);
  if (wasWaiting) {
    unlockSound();
    playSound('live');
    toast('🔴 Elindult a stream!');
    notify('🔴 ' + (info.title || info.host + ' streamje') + ' elindult', 'Kattints, és lépj be!');
  }
  // a nézők száma, cím frissüljön, amíg a belépésnél áll
  clearTimeout(viewer.probeTimer);
  viewer.probeTimer = setTimeout(probeRoom, 15000);
}
function renderRoomInfo(info) {
  const el = $('#roomInfo');
  el.innerHTML = '';
  const t = document.createElement('div');
  t.className = 't';
  t.textContent = info.title || `${info.host} streamje`;
  const d = document.createElement('div');
  const mins = Math.max(0, Math.round((Date.now() - info.startedAt) / 60000));
  d.textContent = `🎥 ${info.host} · ⏱ ${mins < 1 ? 'most kezdte' : mins + ' perce megy'} · 👁 ${info.viewers} néző` + (info.needPw ? ' · 🔒 jelszó kell' : '');
  el.append(t, d);
  if (info.locked) {
    const w = document.createElement('div');
    w.className = 'err';
    w.textContent = 'A szoba most le van zárva, nem lehet belépni.';
    el.append(w);
  }
  viewer.needPw = info.needPw;
  $('#viewerPwRow').classList.toggle('hidden', !info.needPw);
}
function renderRoomWaiting() {
  const el = $('#roomInfo');
  el.innerHTML = '';
  const t = document.createElement('div');
  t.className = 't';
  t.textContent = '⏳ A stream még nem indult el';
  const d = document.createElement('div');
  d.textContent = 'Lépj be nyugodtan: megvárjuk, és automatikusan bejutsz, amint a streamer elindítja. (Ha rossz a kód, kérd el újra.)';
  el.append(t, d);
  if (canNotify() && Notification.permission !== 'granted') {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = '🔔 Szólj, ha elindul (akkor is, ha másik lapon vagyok)';
    b.style.marginTop = '8px';
    b.addEventListener('click', async () => { await askNotify(); renderRoomWaiting(); });
    el.append(b);
  }
}

function startViewer() {
  viewer.name = cleanName($('#viewerName').value, 'Néző');
  localStorage.setItem('hl-name', viewer.name);
  viewer.pw = $('#viewerPw').value;
  viewer.relay = $('#relayOk').checked;
  localStorage.setItem('hl-relay', viewer.relay ? '1' : '0');
  unlockSound();
  // a benézés leáll, innentől a belépés próbálkozik
  viewer.probeId++;
  clearTimeout(viewer.probeTimer);
  viewer.state = 'connecting';
  viewer.waited = false;
  viewer.lostAt = Date.now();
  show('live');
  $('#viewerBar').classList.remove('hidden');
  setOverlay('Kapcsolódás…');
  if (!viewer.statsOn) { viewer.statsOn = true; startViewerStats(); }
  connectToHost();
}

function dropConn() {
  const c = viewer.conn;
  viewer.conn = null;
  if (c) { try { c.close(); } catch {} }
}

// egy belépési kísérlet; ha nem sikerül, scheduleReconnect újrapróbálja
function connectToHost() {
  clearTimeout(viewer.retryTimer);
  if (viewer.state !== 'connecting' && viewer.state !== 'reconnecting') return;
  const peer = viewerPeer();
  if (peer.disconnected && !peer.destroyed) { try { peer.reconnect(); } catch {} }
  const id = ++viewer.attemptId;
  // vészfék: ha 12 mp alatt semmi nem történt, újra
  viewer.retryTimer = setTimeout(() => {
    if (id === viewer.attemptId && viewer.state !== 'live') { dropConn(); scheduleReconnect(0); }
  }, 12000);
  whenOpen(peer, () => {
    if (id !== viewer.attemptId || (viewer.state !== 'connecting' && viewer.state !== 'reconnecting')) return;
    dropConn();
    const conn = peer.connect(PREFIX + viewer.code, {
      metadata: { name: viewer.name, pw: viewer.pw, relay: viewer.relay, re: viewer.everJoined },
      reliable: true,
    });
    viewer.conn = conn;
    conn.on('open', () => { if (viewer.conn === conn) setOverlay('Várakozás a videóra…'); });
    conn.on('data', (msg) => { if (viewer.conn === conn) viewerOnData(msg); });
    conn.on('close', () => {
      if (viewer.conn !== conn || viewer.leaving) return;
      if (viewer.state === 'live') beginReconnect('A kapcsolat megszakadt.');
    });
  });
}

function scheduleReconnect(delay = 4000) {
  clearTimeout(viewer.retryTimer);
  if (viewer.state !== 'connecting' && viewer.state !== 'reconnecting') return;
  const limit = viewer.state === 'reconnecting' ? RECONNECT_LIMIT : WAIT_LIMIT;
  if (Date.now() - viewer.lostAt > limit) {
    endViewer(viewer.state === 'reconnecting' ? 'Nem sikerült visszacsatlakozni, a stream valószínűleg véget ért.' : 'A stream nem indult el.');
    return;
  }
  viewer.retryTimer = setTimeout(connectToHost, delay);
}

// élő kapcsolat megszakadt, vagy a streamer újratölti az oldalt: mindent elengedünk, és visszalépünk, amint lehet
function beginReconnect(text) {
  if (viewer.state !== 'live') return;
  viewer.state = 'reconnecting';
  viewer.joined = false;
  viewer.lostAt = Date.now();
  viewer.gotScreenSent = false;
  viewer.screenStream = null;
  viewer.memberIds = new Set();
  stopCoStream();
  for (const c of viewer.relayCalls.values()) { try { c.close(); } catch {} }
  viewer.relayCalls.clear();
  viewer.pendingRelay.clear();
  dropConn();
  clearAllMedia();
  stopLiveTimer();
  setOverlay(text + '\n🔄 Újracsatlakozás… (automatikusan visszalépsz)');
  addChat(null, text + ' Automatikusan visszalépsz, amint lehet.');
  scheduleReconnect(1500);
}

function viewerOnData(msg) {
  if (!msg) return;
  switch (msg.type) {
    case 'hello':
      clearTimeout(viewer.retryTimer);
      if (viewer.state === 'reconnecting' || viewer.waited) playSound('live');
      if (viewer.waited) notify('🔴 ' + (msg.title || msg.host + ' streamje') + ' elindult', 'Bent vagy, már megy a kép.');
      rememberRoom(viewer.code, msg.host, msg.title);
      if (viewer.state === 'reconnecting') addChat(null, '✅ Visszacsatlakoztál.');
      viewer.state = 'live';
      viewer.waited = false;
      viewer.everJoined = true;
      viewer.joined = true;
      viewer.hostName = msg.host;
      viewer.codec = msg.codec;
      viewer.bitrate = msg.bitrate;
      if (msg.turn && msg.turn.urls) {
        const ice = viewer.peer.options.config.iceServers;
        if (!ice.some((s) => s.urls === msg.turn.urls)) ice.push(msg.turn);
      }
      $('#camPip').classList.toggle('pausedHide', !!msg.paused);
      setSlow(msg.slow || 0);
      afk.sent = false;
      afkCheck();
      setMembers(msg.members);
      setLiveTitle(msg.title);
      startLiveTimer(msg.startedAt);
      syncFeedList(msg.feeds || []);
      if (!viewer.greeted) addChat(null, `Csatlakoztál ${msg.host} streamjéhez.`);
      viewer.greeted = true;
      break;
    case 'denied':
      viewerDenied(msg.reason);
      break;
    case 'kicked':
      endViewer('A streamer kirúgott a szobából.');
      break;
    case 'chat':
      {
        const self = msg.from === (viewer.peer && viewer.peer.id);
        const mention = !self && isMention(msg.text);
        addChat(msg.name, msg.text, { host: msg.host, self, mention });
        if (!self && !(isMuted(msg.name) && !msg.host)) playSound(mention ? 'mention' : 'chat');
      }
      break;
    case 'img': {
      const data = String(msg.data || '');
      if (!IMG_RE.test(data) || data.length > IMG_MAX) break;
      const self = msg.from === (viewer.peer && viewer.peer.id);
      addChat(msg.name, '', { host: msg.host, self, img: data });
      if (!self && !(isMuted(msg.name) && !msg.host)) playSound('chat');
      break;
    }
    case 'slow':
      setSlow(msg.sec);
      break;
    case 'sys':
      addChat(null, msg.text);
      if (msg.sound) playSound(msg.sound);
      break;
    case 'viewers':
      setMembers(msg.list);
      break;
    case 'meta':
      setLiveTitle(msg.title);
      break;
    case 'feeds':
      syncFeedList(msg.list);
      break;
    case 'react':
      if (msg.from !== (viewer.peer && viewer.peer.id) && !(msg.from !== 'host' && isMuted(msg.name))) showReaction(msg.e, msg.name);
      break;
    case 'relay-to':
      relayTo(msg.peer);
      break;
    case 'co-call':
      coCall(msg.peers);
      break;
    case 'pause':
      $('#camPip').classList.toggle('pausedHide', !!msg.on);
      break;
    case 'end':
      if (msg.maybeBack) beginReconnect('A streamer kilépett vagy újratölti az oldalt.');
      else endViewer('A stream véget ért.');
      break;
  }
}

function setMembers(list) {
  viewer.lastMembers = list;
  viewer.memberIds = new Set(list.map((m) => m.id));
  renderViewers(list, false);
}

function viewerDenied(reason) {
  const texts = {
    pw: 'Rossz jelszó.',
    locked: 'A szoba le van zárva, most nem lehet belépni.',
    kicked: 'A streamer kirúgott, ezzel a névvel nem léphetsz vissza.',
  };
  const text = texts[reason] || 'A belépés nem sikerült.';
  clearTimeout(viewer.retryTimer);
  viewer.attemptId++;
  dropConn();
  if (reason === 'pw') {
    viewer.state = 'idle';
    // vissza a belépéshez, a jelszómező megjelenik
    show('join');
    $('#viewerPwRow').classList.remove('hidden');
    $('#viewerPw').value = '';
    $('#viewerPw').focus();
    toast(text);
    const el = $('#roomInfo');
    const e = document.createElement('div');
    e.className = 'err';
    e.textContent = text;
    el.append(e);
  } else {
    endViewer(text);
  }
}

// a fő kép megérkezett: szólunk a streamernek (továbbadóként így választható), és továbbadjuk, ha kell
function onViewerGotScreen(stream) {
  const changed = viewer.screenStream && viewer.screenStream !== stream;
  viewer.screenStream = stream;
  if (!viewer.gotScreenSent && viewer.conn && viewer.conn.open) {
    viewer.conn.send({ type: 'got-screen' });
    viewer.gotScreenSent = true;
  }
  if (changed) {
    // új forrás: a továbbadott hívásokban is cseréljük a sávokat
    for (const call of viewer.relayCalls.values()) {
      const pc = call.peerConnection;
      if (!pc) continue;
      for (const s of pc.getSenders()) {
        const t = s.track && stream.getTracks().find((x) => x.kind === s.track.kind);
        if (t) s.replaceTrack(t).catch(() => {});
      }
    }
  }
  for (const p of viewer.pendingRelay) relayTo(p);
  viewer.pendingRelay.clear();
  if (clip.on) { if (clipSource() !== clip.stream) restartClip(); }
  else if (localStorage.getItem('hl-clip') === '1') startClip();
}

function relayTo(peerId) {
  if (!viewer.screenStream) { viewer.pendingRelay.add(peerId); return; }
  const old = viewer.relayCalls.get(peerId);
  if (old) { try { old.close(); } catch {} }
  const call = viewer.peer.call(peerId, viewer.screenStream, {
    metadata: { feed: HOST_SCREEN, kind: 'screen', name: viewer.hostName, codec: viewer.codec, bitrate: viewer.bitrate },
    sdpTransform: (sdp) => tuneSdp(sdp, viewer.codec, viewer.bitrate),
  });
  if (!call) return;
  viewer.relayCalls.set(peerId, call);
  watchPc(call, (pc) => applySenderParams(pc, { bitrate: viewer.bitrate, fps: 60, hint: 'motion' }));
  call.on('close', () => { if (viewer.relayCalls.get(peerId) === call) viewer.relayCalls.delete(peerId); });
}

// --- társ-streamelés: a néző is megoszthatja a képernyőjét ---
async function toggleCoStream() {
  if (viewer.co.stream) { stopCoStream(); return; }
  if (!viewer.conn || !viewer.conn.open) return;
  let s;
  try {
    s = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 60, max: 60 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true },
      systemAudio: 'include',
      selfBrowserSurface: 'exclude',
    });
  } catch {
    toast('Képernyőmegosztás megszakítva.');
    return;
  }
  viewer.co.stream = s;
  const t = s.getVideoTracks()[0];
  t.contentHint = 'motion';
  t.addEventListener('ended', stopCoStream);
  setFeedStream({ id: viewer.peer.id + '-screen', kind: 'screen', name: viewer.name + ' (te)', local: true }, s);
  viewer.conn.send({ type: 'co-start' });
  $('#coBtn').textContent = '⏹ Streamelés leállítása';
}
function coCall(peers) {
  const s = viewer.co.stream;
  if (!s) return;
  for (const p of peers) {
    const old = viewer.co.calls.get(p);
    if (old) { try { old.close(); } catch {} }
    const call = viewer.peer.call(p, s, {
      metadata: { feed: viewer.peer.id + '-screen', kind: 'screen', name: viewer.name, codec: 'H264', bitrate: CO_BITRATE },
      sdpTransform: (sdp) => tuneSdp(sdp, 'H264', CO_BITRATE),
    });
    if (!call) continue;
    viewer.co.calls.set(p, call);
    watchPc(call, (pc) => applySenderParams(pc, { bitrate: CO_BITRATE, fps: 60, hint: 'motion' }));
    call.on('close', () => { if (viewer.co.calls.get(p) === call) viewer.co.calls.delete(p); });
  }
}
function stopCoStream() {
  const s = viewer.co.stream;
  if (!s) return;
  viewer.co.stream = null;
  s.getTracks().forEach((t) => t.stop());
  for (const c of viewer.co.calls.values()) { try { c.close(); } catch {} }
  viewer.co.calls.clear();
  removeFeedMedia(viewer.peer.id + '-screen');
  if (viewer.conn && viewer.conn.open) viewer.conn.send({ type: 'co-stop' });
  $('#coBtn').textContent = '📺 Én is streamelek';
}
$('#coBtn').addEventListener('click', toggleCoStream);

function endViewer(text) {
  const o = $('#overlay');
  if (!o.classList.contains('hidden') && o.textContent === text) return;
  viewer.state = 'ended';
  clearTimeout(viewer.retryTimer);
  clearTimeout(viewer.probeTimer);
  viewer.attemptId++;
  viewer.joined = false;
  stopClip();
  stopCoStream();
  for (const c of viewer.relayCalls.values()) { try { c.close(); } catch {} }
  viewer.relayCalls.clear();
  clearAllMedia();
  stopLiveTimer();
  o.textContent = text;
  o.classList.remove('hidden');
  addChat(null, text);
  if (viewer.peer && !viewer.peer.destroyed) viewer.peer.destroy();
}

function startViewerStats() {
  const el = $('#stats');
  let prev = null;
  let prevPc = null;
  let qPrev = null;
  let qPc = null;
  let tick = 0;
  setInterval(async () => {
    tick++;
    if (tick % 3 === 0) reportQuality();
    const m = media.get(selectedFeed);
    const pc = m && m.call && m.call.peerConnection;
    if (!pc || pc.connectionState === 'closed' || !$('#showStats').checked) { el.textContent = ''; return; }
    if (pc !== prevPc) { prev = null; prevPc = pc; }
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
    const via = selectedFeed === HOST_SCREEN && m.call.peer !== PREFIX + viewer.code ? ' · továbbadással' : '';
    el.textContent = `${rtp.frameWidth || '?'}×${rtp.frameHeight || '?'} @ ${Math.round(rtp.framesPerSecond || 0)} fps · ${mbps.toFixed(1)} Mbps · ${codec}${rtt}${via}\nelveszett csomag: ${rtp.packetsLost || 0}`;
  }, 1000);

  // a streamer fő képének minősége → a streamer nézőlistájában színes pötty
  async function reportQuality() {
    const m = media.get(HOST_SCREEN);
    const pc = m && m.call && m.call.peerConnection;
    if (!pc || pc.connectionState === 'closed' || !viewer.conn || !viewer.conn.open) return;
    if (pc !== qPc) { qPrev = null; qPc = pc; }
    const stats = await pc.getStats();
    let rtp = null;
    let rtt = 0;
    stats.forEach((r) => {
      if (r.type === 'inbound-rtp' && r.kind === 'video') rtp = r;
      if (r.type === 'candidate-pair' && r.nominated && r.currentRoundTripTime != null) rtt = r.currentRoundTripTime * 1000;
    });
    if (!rtp) return;
    const cur = { lost: rtp.packetsLost || 0, recv: rtp.packetsReceived || 0 };
    let loss = 0;
    if (qPrev) {
      const lost = cur.lost - qPrev.lost;
      const total = lost + (cur.recv - qPrev.recv);
      loss = total > 0 ? Math.max(0, (lost / total) * 100) : 0;
    }
    qPrev = cur;
    viewer.conn.send({ type: 'q', rtt, loss, fps: rtp.framesPerSecond || 0, relay: m.call.peer !== PREFIX + viewer.code });
  }
}

$('#joinBtn').addEventListener('click', startViewer);
$('#viewerName').addEventListener('keydown', (e) => { if (e.key === 'Enter') startViewer(); });
$('#viewerPw').addEventListener('keydown', (e) => { if (e.key === 'Enter') startViewer(); });
$('#goJoinBtn').addEventListener('click', () => {
  const code = $('#joinCode').value.trim().toLowerCase();
  if (code) location.search = '?room=' + encodeURIComponent(code);
});
$('#joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#goJoinBtn').click(); });

// ---------- hangerő (a néző saját hangereje, megjegyezzük) ----------
const vol = {
  level: localStorage.getItem('hl-volume') != null ? +localStorage.getItem('hl-volume') : 100,
  muted: localStorage.getItem('hl-muted') === '1',
  blocked: false, // a böngésző nem engedte hanggal indítani
};
function updateVolumeUi() {
  const muted = vol.muted || vol.blocked || vol.level === 0;
  $('#volume').value = vol.level;
  $('#volumeLabel').textContent = muted ? 'néma' : vol.level + '%';
  $('#muteBtn').textContent = muted ? '🔇' : vol.level < 40 ? '🔈' : vol.level < 75 ? '🔉' : '🔊';
}
function applyVolume() {
  for (const m of media.values()) {
    if (!m.video) continue;
    if (m.local) { m.video.muted = true; continue; }
    const f = feedVolOf(m.feed.id);
    m.video.volume = (vol.level / 100) * (f.level / 100);
    m.video.muted = vol.muted || vol.blocked || f.level === 0 || !feedAudible(m);
  }
  localStorage.setItem('hl-volume', vol.level);
  localStorage.setItem('hl-muted', vol.muted ? '1' : '0');
  updateVolumeUi();
}
function playAll() {
  for (const m of media.values()) if (m.video) m.video.play().catch(() => {});
}
function setVolume(level) {
  vol.level = Math.max(0, Math.min(100, Math.round(level)));
  if (vol.level > 0) vol.muted = false;
  vol.blocked = false;
  applyVolume();
  playAll();
}
function toggleMute() {
  if (vol.muted || vol.blocked) {
    vol.muted = false;
    vol.blocked = false;
    if (vol.level === 0) vol.level = 50;
  } else {
    vol.muted = true;
  }
  applyVolume();
  playAll();
}
$('#volume').addEventListener('input', (e) => setVolume(+e.target.value));
$('#muteBtn').addEventListener('click', toggleMute);
// görgővel a videó fölött (teljes képernyőn is működik)
$('.videoWrap').addEventListener('wheel', (e) => {
  if (e.ctrlKey) { e.preventDefault(); zoomWheel(e); return; }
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
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  } else if (w.requestFullscreen) {
    w.requestFullscreen().then(() => {
      // telefonon fektetve
      if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});
    }).catch(() => {});
  } else if (w.webkitRequestFullscreen) {
    w.webkitRequestFullscreen();
  } else {
    // iPhone: csak magát a videót lehet teljes képernyőre tenni
    const v = mainVideo();
    if (v && v.webkitEnterFullscreen) v.webkitEnterFullscreen();
  }
});

// ---------- EMOJI REAKCIÓK ----------
const EMOJIS = ['🔥', '😂', '👏', '😮', '❤️', '💀', '🎉', '👀'];
const MAX_FLOATING = 40;

// a chat fölött nagyban, névvel; a videón csak kicsiben, a jobb alsó sarokban
function showReaction(e, name) {
  if (!EMOJIS.includes(e) || dnd.on) return;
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
  host.sum.reacts[e] = (host.sum.reacts[e] || 0) + 1;
  if (!isMuted(v.name)) showReaction(e, v.name);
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
    host.sum.reacts[e] = (host.sum.reacts[e] || 0) + 1;
    showReaction(e, '🎥 ' + host.name);
    broadcast({ type: 'react', e, name: '🎥 ' + host.name, from: 'host' });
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

// ---------- LASSÚ CHAT ----------
const SLOW_STEPS = [0, 5, 10, 30];
function setSlow(sec) {
  viewer.slow = +sec || 0;
  $('#chatInput').placeholder = viewer.slow ? `🐢 Lassú chat: ${viewer.slow} mp-enként írhatsz…` : 'Írj valamit…';
}
function updateSlowBtn() {
  $('#slowBtn').textContent = host.slow ? `🐢 ${host.slow} mp` : '🐢 Lassú chat';
  $('#slowBtn').classList.toggle('on', !!host.slow);
}
$('#slowBtn').addEventListener('click', () => {
  host.slow = SLOW_STEPS[(SLOW_STEPS.indexOf(host.slow) + 1) % SLOW_STEPS.length];
  updateSlowBtn();
  const text = host.slow ? `🐢 Lassú chat bekapcsolva: ${host.slow} mp-enként lehet írni.` : '🐢 Lassú chat kikapcsolva.';
  addChat(null, text);
  broadcast({ type: 'slow', sec: host.slow });
  broadcast({ type: 'sys', text });
});

// ---------- AFK: ha a néző lapja 2 perce a háttérben van, a listában 💤 ----------
const AFK_MS = 120000;
const afk = { timer: null, sent: false };
function afkCheck() {
  clearTimeout(afk.timer);
  if (host.stream || !viewer.conn || !viewer.conn.open) return;
  if (document.hidden) {
    afk.timer = setTimeout(() => {
      if (document.hidden && viewer.conn && viewer.conn.open && !afk.sent) { viewer.conn.send({ type: 'afk', on: true }); afk.sent = true; }
    }, AFK_MS);
  } else if (afk.sent) {
    viewer.conn.send({ type: 'afk', on: false });
    afk.sent = false;
  }
}
document.addEventListener('visibilitychange', afkCheck);

// ---------- KÉPKOCKA A CHATBE ----------
const IMG_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
const IMG_MAX = 600000;
const IMG_COOLDOWN = 10000;
let lastSnap = 0;
function snapToChat() {
  const v = mainVideo();
  if (!v || !v.videoWidth) { toast('Még nincs kép.'); return; }
  const wait = IMG_COOLDOWN - (Date.now() - lastSnap);
  if (wait > 0) { toast(`Várj még ${Math.ceil(wait / 1000)} mp-et a következő képig.`); return; }
  if (!host.stream && !(viewer.conn && viewer.conn.open)) return;
  const scale = Math.min(1, 960 / v.videoWidth);
  const c = document.createElement('canvas');
  c.width = Math.round(v.videoWidth * scale);
  c.height = Math.round(v.videoHeight * scale);
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  let data = c.toDataURL('image/jpeg', 0.75);
  if (data.length > IMG_MAX) data = c.toDataURL('image/jpeg', 0.5);
  if (data.length > IMG_MAX) { toast('A kép túl nagy.'); return; }
  lastSnap = Date.now();
  if (host.stream) {
    host.sum.imgs++;
    addChat(host.name, '', { host: true, self: true, img: data });
    broadcast({ type: 'img', name: host.name, data, from: 'host', host: true });
  } else {
    viewer.conn.send({ type: 'img', data });
  }
}
document.querySelectorAll('.snapBtn').forEach((b) => b.addEventListener('click', snapToChat));

// ---------- ABLAK (gyorsbillentyűk, összesítő, nagyított kép) ----------
function openModal(build, cls) {
  const body = $('#modalBody');
  body.innerHTML = '';
  build(body);
  $('#modal').className = 'modal' + (cls ? ' ' + cls : '');
}
function closeModal() { $('#modal').classList.add('hidden'); }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.closest('.modalClose')) closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').classList.contains('hidden')) closeModal(); });
function el(tag, text, cls) {
  const x = document.createElement(tag);
  if (text != null) x.textContent = text;
  if (cls) x.className = cls;
  return x;
}
function openLightbox(src) {
  openModal((b) => { const img = el('img', null, 'big'); img.src = src; b.append(img); }, 'lightbox');
}
function showKeys() {
  const isHost = !!host.stream;
  const rows = [
    ['P', 'Képernyőkép mentése'],
    ['C', 'Klip: az első nyomás bekapcsolja, utána menti a legutóbbi ~30 mp-et'],
    ['1 – 8', 'Emoji reakció'],
    ['N', 'Nem zavarható mód (nincs hangjelzés, emoji-repkedés)'],
  ];
  if (isHost) rows.push(['B', 'Szünet / folytatás']);
  else rows.push(['M', 'Némítás'], ['↑ / ↓', 'Hangerő (görgővel is a kép fölött)'], ['F', 'Teljes képernyő (dupla kattintás a képre is)']);
  rows.push(['?', 'Ez a lista'], ['Esc', 'Ablak bezárása']);
  openModal((b) => {
    b.append(el('h3', '⌨️ Gyorsbillentyűk'));
    const t = el('table', null, 'keys');
    for (const [k, d] of rows) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.append(el('kbd', k));
      tr.append(td, el('td', d));
      t.append(tr);
    }
    b.append(t, el('p', 'Chat írása közben a billentyűk nem működnek, hogy ne zavarjanak.', 'hint'));
  });
}
$('#keysBtn').addEventListener('click', showKeys);
document.addEventListener('keydown', (e) => {
  if ($('#live').classList.contains('hidden') || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.target instanceof Element && e.target.matches('input, textarea, select')) return;
  if (e.key === '?') showKeys();
});

// ---------- STREAM ÖSSZEFOGLALÓ ----------
function showSummary(s) {
  const top = Object.entries(s.reacts).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const totalReacts = Object.values(s.reacts).reduce((a, b) => a + b, 0);
  openModal((b) => {
    b.append(el('h3', '📋 A stream véget ért'));
    if (s.title) b.append(el('div', s.title, 'sumTitle'));
    const grid = el('div', null, 'sumGrid');
    const tile = (big, small) => { const d = el('div', null, 'sumTile'); d.append(el('b', big), el('span', small)); grid.append(d); };
    tile(fmtDuration(s.dur), 'időtartam');
    tile(String(s.names.size), 'néző összesen');
    tile(String(s.peak), 'egyszerre max.');
    tile(String(s.msgs), 'chat üzenet');
    tile(String(totalReacts), 'reakció');
    tile(String(s.clips), 'mentett klip');
    if (s.imgs) tile(String(s.imgs), 'kép a chatben');
    b.append(grid);
    if (top.length) b.append(el('p', 'Legnépszerűbb reakció: ' + top.map(([e, n]) => `${e} ×${n}`).join('   ')));
    if (s.names.size) b.append(el('p', 'Nézők: ' + [...s.names].join(', '), 'hint'));
    else b.append(el('p', 'Most senki nem nézte – legközelebb küldd el előre a linket!', 'hint'));
  });
}

// ---------- NAGYÍTÁS (Ctrl + görgő, két ujj, húzás; 0 = vissza) ----------
let zoomDragged = false;
function zoomOf(v) { return v._zoom || (v._zoom = { s: 1, x: 0, y: 0 }); }
function applyZoom(v) {
  const z = zoomOf(v);
  const w = v.clientWidth;
  const h = v.clientHeight;
  // ne lehessen a képet kihúzni a keretből
  z.x = Math.min(0, Math.max(w - w * z.s, z.x));
  z.y = Math.min(0, Math.max(h - h * z.s, z.y));
  v.style.transform = z.s > 1.001 ? `translate(${z.x}px, ${z.y}px) scale(${z.s})` : '';
  v.classList.toggle('zoomed', z.s > 1.001);
  if (v === mainVideo()) updateZoomBtn();
}
function zoomAt(v, px, py, factor) {
  const z = zoomOf(v);
  const s = Math.min(8, Math.max(1, z.s * factor));
  z.x = px - (px - z.x) * (s / z.s);
  z.y = py - (py - z.y) * (s / z.s);
  z.s = s;
  if (s === 1) { z.x = 0; z.y = 0; }
  applyZoom(v);
}
function resetZoom(v) {
  if (!v) return;
  const z = zoomOf(v);
  z.s = 1; z.x = 0; z.y = 0;
  applyZoom(v);
}
function updateZoomBtn() {
  const v = mainVideo();
  const s = v ? zoomOf(v).s : 1;
  const b = $('#zoomReset');
  b.classList.toggle('hidden', s <= 1.001);
  b.textContent = `🔍 ${s.toFixed(1)}× · vissza`;
}
function zoomWheel(e) {
  const v = e.target instanceof HTMLVideoElement ? e.target : mainVideo();
  if (!v) return;
  const r = v.getBoundingClientRect();
  zoomAt(v, e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15);
}
function initZoom(v) {
  const pts = new Map();
  let last = null; // { x, y, dist }
  const center = () => {
    const a = [...pts.values()];
    const r = v.getBoundingClientRect();
    const x = a.reduce((t, p) => t + p.x, 0) / a.length - r.left;
    const y = a.reduce((t, p) => t + p.y, 0) / a.length - r.top;
    const dist = a.length > 1 ? Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) : 0;
    return { x, y, dist };
  };
  v.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && (e.button !== 0 || zoomOf(v).s <= 1.001)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    last = center();
    zoomDragged = false;
    if (pts.size === 1 && zoomOf(v).s > 1.001) { try { v.setPointerCapture(e.pointerId); } catch {} }
  });
  v.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const c = center();
    const z = zoomOf(v);
    if (pts.size >= 2 && last && last.dist > 0) {
      e.preventDefault();
      z.x += c.x - last.x;
      z.y += c.y - last.y;
      zoomAt(v, c.x, c.y, c.dist / last.dist);
      zoomDragged = true;
    } else if (pts.size === 1 && z.s > 1.001 && last) {
      z.x += c.x - last.x;
      z.y += c.y - last.y;
      if (Math.abs(c.x - last.x) + Math.abs(c.y - last.y) > 1) zoomDragged = true;
      v.classList.add('dragging');
      applyZoom(v);
    }
    last = c;
  });
  const up = (e) => {
    pts.delete(e.pointerId);
    last = pts.size ? center() : null;
    v.classList.remove('dragging');
  };
  v.addEventListener('pointerup', up);
  v.addEventListener('pointercancel', up);
  window.addEventListener('resize', () => applyZoom(v));
}
$('#zoomReset').addEventListener('click', () => resetZoom(mainVideo()));
document.addEventListener('keydown', (e) => {
  if ($('#live').classList.contains('hidden') || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.target instanceof Element && e.target.matches('input, textarea, select')) return;
  if (e.key === '0') resetZoom(mainVideo());
});

// ---------- ÉRTESÍTÉS, HA ÉLŐ LESZ ----------
function canNotify() { return 'Notification' in window && window.isSecureContext; }
async function askNotify() {
  if (!canNotify()) { toast('Ez a böngésző nem tud értesítést küldeni.'); return false; }
  const p = await Notification.requestPermission();
  localStorage.setItem('hl-notify', p === 'granted' ? '1' : '0');
  toast(p === 'granted' ? '🔔 Értesítés bekapcsolva' : 'Az értesítést a böngésző nem engedte (a címsor melletti lakatnál engedélyezhető).');
  updateNotifyBtn();
  return p === 'granted';
}
function notifyOn() { return canNotify() && Notification.permission === 'granted' && localStorage.getItem('hl-notify') !== '0'; }
function notify(title, body, url) {
  if (!notifyOn() || !document.hidden) return;
  try {
    const n = new Notification(title, { body, tag: 'brolive-' + title, icon: undefined });
    n.onclick = () => { window.focus(); if (url) location.href = url; n.close(); };
  } catch {}
}
function updateNotifyBtn() {
  const b = $('#notifyBtn');
  if (!canNotify()) { b.classList.add('hidden'); return; }
  b.textContent = notifyOn() ? '🔔' : '🔕';
  b.title = notifyOn() ? 'Értesítés bekapcsolva: szól, ha valaki élő lesz (kattints a kikapcsoláshoz)' : 'Értesítés, ha valaki élő lesz (kattints a bekapcsoláshoz)';
}
$('#notifyBtn').addEventListener('click', async () => {
  if (notifyOn()) { localStorage.setItem('hl-notify', '0'); updateNotifyBtn(); toast('Értesítés kikapcsolva'); }
  else await askNotify();
});

// ---------- BARÁTLISTA: korábban meglátogatott szobák, ki élő most ----------
const FRIENDS_MAX = 12;
function loadRooms() {
  try { return JSON.parse(localStorage.getItem('hl-rooms') || '[]').filter((r) => r && /^[a-z0-9]{4,12}$/.test(r.code)); } catch { return []; }
}
function rememberRoom(code, hostName, title) {
  if (!code) return;
  const list = loadRooms().filter((r) => r.code !== code);
  list.unshift({ code, host: hostName || '?', title: title || '', t: Date.now() });
  localStorage.setItem('hl-rooms', JSON.stringify(list.slice(0, FRIENDS_MAX)));
}
function forgetRoom(code) {
  localStorage.setItem('hl-rooms', JSON.stringify(loadRooms().filter((r) => r.code !== code)));
  friendState.delete(code);
  renderFriends();
}
const friendState = new Map(); // code -> { live, info }
let friendTimer = null;
function renderFriends() {
  const rooms = loadRooms().filter((r) => r.code !== myRoomCode());
  $('#friends').classList.toggle('hidden', !rooms.length);
  const ul = $('#friendList');
  ul.innerHTML = '';
  rooms.sort((a, b) => (friendState.get(b.code)?.live ? 1 : 0) - (friendState.get(a.code)?.live ? 1 : 0));
  for (const r of rooms) {
    const st = friendState.get(r.code);
    const li = document.createElement('li');
    li.classList.toggle('live', !!(st && st.live));
    const dot = el('span', null, 'fdot');
    const main = el('span', null, 'fmain');
    const info = st && st.info;
    main.append(el('span', (info && info.host) || r.host, 'fname'));
    let sub;
    if (!st) sub = 'ellenőrzés…';
    else if (st.live) sub = `🔴 ÉLŐ · ${info.title || 'stream'} · 👁 ${info.viewers}` + (info.locked ? ' · 🔒' : '');
    else sub = 'nem élő' + (r.title ? ` · legutóbb: ${r.title}` : '');
    main.append(el('span', sub, 'fsub'));
    const del = el('button', '✕', 'fdel');
    del.type = 'button';
    del.title = 'Törlés a listából';
    del.addEventListener('click', (e) => { e.stopPropagation(); forgetRoom(r.code); });
    li.append(dot, main, del);
    li.title = 'Belépés: ' + r.code;
    li.addEventListener('click', () => { location.search = '?room=' + r.code; });
    ul.append(li);
  }
}
function setFriend(code, live, info) {
  const prev = friendState.get(code);
  friendState.set(code, { live, info: info || (prev && prev.info) });
  if (live && prev && !prev.live) {
    playSound('live');
    notify(`🔴 ${info.host} élő!`, info.title || 'Kattints a belépéshez', roomUrl(code));
    toast(`🔴 ${info.host} élőben van!`);
  }
  if (live) rememberRoomInfo(code, info);
  renderFriends();
}
function rememberRoomInfo(code, info) {
  const list = loadRooms();
  const r = list.find((x) => x.code === code);
  if (r) { r.host = info.host || r.host; if (info.title) r.title = info.title; localStorage.setItem('hl-rooms', JSON.stringify(list)); }
}
function probeFriends() {
  clearTimeout(friendTimer);
  if ($('#home').classList.contains('hidden') || host.stream) return;
  const rooms = loadRooms().filter((r) => r.code !== myRoomCode());
  if (!rooms.length) return;
  const peer = viewerPeer();
  if (peer.disconnected && !peer.destroyed) { try { peer.reconnect(); } catch {} }
  whenOpen(peer, () => {
    for (const r of rooms) {
      let done = false;
      const c = peer.connect(PREFIX + r.code, { metadata: { probe: true } });
      c.on('data', (msg) => {
        if (msg && msg.type === 'info' && !done) { done = true; setFriend(r.code, true, msg); }
      });
      // ha nem jön válasz, nem élő (a „nincs ilyen” hibát a peer 'error' eseménye is jelzi)
      setTimeout(() => { if (!done) { done = true; setFriend(r.code, false); try { c.close(); } catch {} } }, 8000);
    }
  });
  friendTimer = setTimeout(probeFriends, 30000);
}

// ---------- CHAT PARANCSOK: a streamer gépe sorsol, így nem lehet csalni ----------
function rand(n) {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % n;
}
function runCommand(who, text, reply) {
  const [cmd0, ...rest] = text.slice(1).trim().split(/\s+/);
  const cmd = (cmd0 || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const arg = rest.join(' ').trim();
  let out = null;
  if (['dobas', 'roll', 'kocka', 'd'].includes(cmd)) {
    const max = Math.min(1_000_000, Math.max(2, parseInt(arg, 10) || 100));
    out = `🎲 ${who} dobott: ${rand(max) + 1} (1–${max})`;
  } else if (['erme', 'coin', 'penz'].includes(cmd)) {
    out = `🪙 ${who} feldobott egy érmét: ${rand(2) ? 'FEJ' : 'ÍRÁS'}`;
  } else if (['valaszt', 'pick', 'valassz'].includes(cmd)) {
    const opts = arg.split(/[|,]/).map((x) => x.trim()).filter(Boolean).slice(0, 20);
    if (opts.length < 2) { reply('Használat: /választ pizza | burger | gyros'); return; }
    out = `🤔 ${who} választott (${opts.join(' / ')}): ${opts[rand(opts.length)]}`;
  } else {
    reply('Parancsok: /dobás [max] (pl. /dobás 6), /érme, /választ pizza | burger');
    return;
  }
  out = out.slice(0, 400);
  addChat(null, out);
  broadcast({ type: 'sys', text: out });
}

// ---------- AUTOMATIKUS MINŐSÉG ----------
// a nézők jelentései alapján: ha a közvetlen nézők legalább felénél csomagvesztés van, egy fokkal lejjebb;
// ha 30 mp-ig mindenkinél tiszta, egy fokkal vissza (legfeljebb a kézzel beállított értékig)
const autoQ = { on: localStorage.getItem('hl-autoq') === '1', max: 15, goodSince: 0, lastChange: 0 };
function updateAutoQBtn() {
  const b = $('#autoQBtn');
  b.classList.toggle('on', autoQ.on);
  b.textContent = autoQ.on ? '📶 Auto: be' : '📶 Auto';
}
$('#autoQBtn').addEventListener('click', () => {
  autoQ.on = !autoQ.on;
  localStorage.setItem('hl-autoq', autoQ.on ? '1' : '0');
  autoQ.max = Math.max(autoQ.max, host.bitrate);
  autoQ.goodSince = 0;
  updateAutoQBtn();
  addChat(null, autoQ.on ? `📶 Automatikus minőség be: ha akad a kép, lejjebb veszi a bitrátát (max. ${autoQ.max} Mbps).` : '📶 Automatikus minőség ki.');
});
setInterval(() => {
  if (!autoQ.on || !host.stream || host.paused) return;
  const now = Date.now();
  const reports = [...host.viewers.values()].filter((v) => v.source === 'host' && v.q && now - v.q.t < 10000);
  if (!reports.length) { autoQ.goodSince = 0; return; }
  const lossy = reports.filter((v) => v.q.loss >= 2).length;
  const idx = BITRATES.indexOf(host.bitrate);
  if (lossy * 2 >= reports.length) {
    autoQ.goodSince = 0;
    if (now - autoQ.lastChange < 10000 || idx <= 0) return;
    const nb = BITRATES[idx - 1];
    addChat(null, `📶 Akad a kép ${lossy} nézőnél: bitráta ${host.bitrate} → ${nb} Mbps`);
    setHostBitrate(nb);
    autoQ.lastChange = now;
  } else if (lossy === 0) {
    if (!autoQ.goodSince) autoQ.goodSince = now;
    if (now - autoQ.goodSince < 30000 || now - autoQ.lastChange < 30000) return;
    const nb = BITRATES[idx + 1];
    if (!nb || nb > autoQ.max) return;
    addChat(null, `📶 Tiszta a kapcsolat: bitráta ${host.bitrate} → ${nb} Mbps`);
    setHostBitrate(nb);
    autoQ.lastChange = now;
    autoQ.goodSince = now;
  } else {
    autoQ.goodSince = 0;
  }
}, 5000);

// ---------- BELEHALLGATÁS: azt hallod, amit a nézők ----------
const monitor = { el: null };
function stopMonitor() {
  if (monitor.el) { monitor.el.pause(); monitor.el.srcObject = null; monitor.el = null; }
  $('#monitorBtn').classList.remove('on');
  $('#monitorBtn').textContent = '🎧';
}
$('#monitorBtn').addEventListener('click', () => {
  if (monitor.el) { stopMonitor(); return; }
  const t = host.stream && host.stream.getAudioTracks()[0];
  if (!t) { toast('A streamben nincs hang.'); return; }
  const a = new Audio();
  a.srcObject = new MediaStream([t]);
  a.play().catch(() => toast('Nem sikerült lejátszani.'));
  monitor.el = a;
  $('#monitorBtn').classList.add('on');
  $('#monitorBtn').textContent = '🎧 Hallgatod';
  toast('🎧 Ezt hallják a nézők (a 🎵 hangerővel együtt). Fejhallgatóval használd!');
});

// ---------- CHAT ----------
$('#chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#chatInput');
  const text = input.value.trim().slice(0, 300);
  if (!text) return;
  input.value = '';
  if (host.stream && text.startsWith('/')) {
    runCommand('🎥 ' + host.name, text, (t) => addChat(null, t));
  } else if (host.stream) {
    host.sum.msgs++;
    addChat(host.name, text, { host: true, self: true });
    broadcast({ type: 'chat', name: host.name, text, from: 'host', host: true });
  } else if (viewer.conn && viewer.conn.open) {
    const wait = viewer.slow * 1000 - (Date.now() - (viewer.lastSent || 0));
    if (viewer.slow && wait > 0) {
      input.value = text;
      toast(`🐢 Lassú chat: még ${Math.ceil(wait / 1000)} mp`);
      return;
    }
    viewer.lastSent = Date.now();
    viewer.conn.send({ type: 'chat', text });
  }
});

// újratöltés/bezárás: a nézők megvárnak (ha visszajön a streamer, maguktól visszalépnek)
window.addEventListener('beforeunload', () => {
  if (host.stream) broadcast({ type: 'end', maybeBack: true });
  if (viewer.conn && viewer.conn.open) viewer.leaving = true;
});

// ---------- indulás ----------
$('#streamTitle').value = localStorage.getItem('hl-title') || '';
$('#relayOk').checked = localStorage.getItem('hl-relay') === '1';
try {
  const t = JSON.parse(localStorage.getItem('hl-turn') || '{}');
  if (t.urls) { $('#turnUrl').value = t.urls; $('#turnUser').value = t.username || ''; $('#turnPass').value = t.credential || ''; }
} catch {}
const room = params.get('room');
if (room) {
  viewer.code = room.toLowerCase().replace(/[^a-z0-9]/g, '');
  $('#joinRoomLabel').textContent = viewer.code;
  show('join');
  $('#viewerName').focus();
  probeRoom();
} else {
  show('home');
}
renderHomeLink();
updateNotifyBtn();
if (!room) { renderFriends(); probeFriends(); }
// telefonon / régi böngészőben nincs képernyőmegosztás: csak nézni lehet
if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
  $('#startBtn').disabled = true;
  $('#noShareHint').classList.remove('hidden');
  $('#coBtn').classList.add('hidden');
}
if (!window.MediaRecorder) document.querySelectorAll('.clipBtn, .clipOff, #recBtn').forEach((b) => b.classList.add('hidden'));
