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
});
if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) loadAudioDevices(false);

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
  if (audioSource !== 'system' && audioSource !== 'none' && audioSource !== 'list') {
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
