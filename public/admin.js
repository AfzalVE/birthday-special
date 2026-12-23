import { buildTimeline, segmentAt, youtubeId } from '/timeline.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let pin = sessionStorage.pin || '';
let socket = null, state = null, offset = 0, photoKey = '';

// ---------------- auth ----------------
$('#pinForm').addEventListener('submit', (e) => { e.preventDefault(); pin = $('#pin').value.trim(); connect(); });
function connect() {
  socket?.close();
  socket = io({ auth: { role: 'admin', pin } });
  socket.on('connect_error', (e) => {
    if (e.message === 'bad-pin') { socket.close(); $('#pinBox').hidden = false; $('#pinErr').textContent = pin ? 'Wrong PIN' : ''; }
  });
  socket.on('connect', () => { sessionStorage.pin = pin; $('#pinBox').hidden = true; setConn(true); });
  socket.on('disconnect', () => setConn(false));
  socket.on('state', onState);
  socket.on('devices', renderDevices);
  socket.on('meter', renderMeter);
}
if (pin) connect();
const setConn = (ok) => { $('#conn').textContent = ok ? 'connected' : 'offline - reconnecting'; $('#conn').classList.toggle('ok', ok); };
const cmd = (c, extra = {}) => socket.emit('cmd', { cmd: c, ...extra });
const patch = (p) => cmd('config', { patch: p });

// ---------------- show controls ----------------
document.querySelectorAll('[data-cmd]').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.cmd === 'stop' && !confirm('Return every laptop to the standby screen?')) return;
  if (b.dataset.cmd === 'start' && state?.show.startedAt != null && !confirm('Restart the celebration from the beginning on every laptop?')) return;
  cmd(b.dataset.cmd);
}));
$('#pauseBtn').addEventListener('click', () => cmd(state?.show.pausedAt != null ? 'resume' : 'pause'));
$('#muteBtn').addEventListener('click', () => patch({ muted: !state.config.muted }));
$('#volume').addEventListener('change', (e) => patch({ volume: +e.target.value }));
$('#volume').addEventListener('input', (e) => ($('#volVal').textContent = e.target.value));
$('#thresholdDb').addEventListener('change', (e) => patch({ thresholdDb: +e.target.value }));
$('#thresholdDb').addEventListener('input', (e) => { $('#thrVal').textContent = e.target.value; markers(); });
$('#minFlatness').addEventListener('change', (e) => patch({ minFlatness: +e.target.value }));
$('#minFlatness').addEventListener('input', (e) => { $('#flatVal').textContent = e.target.value; markers(); });

// ---------------- config forms ----------------
// inputs keep what the admin is typing until they press Save; [data-key] maps an input to a config field
const fields = [...document.querySelectorAll('[data-key]')];
fields.forEach((el) => el.addEventListener('input', () => (el.dataset.dirty = '1')));
const valueOf = (el) => (el.dataset.num !== undefined ? Number(el.value) : el.dataset.lines !== undefined ? el.value.split('\n') : el.value);
document.querySelectorAll('[data-save]').forEach((b) => b.addEventListener('click', () => {
  const keys = b.dataset.save.split(','), p = {};
  for (const el of fields.filter((f) => keys.includes(f.dataset.key))) {
    if (el.dataset.idx !== undefined) (p[el.dataset.key] ||= [...state.config[el.dataset.key]])[+el.dataset.idx] = el.value;
    else p[el.dataset.key] = valueOf(el);
    delete el.dataset.dirty;
  }
  patch(p);
}));

function fillForms(cfg) {
  for (const el of fields) {
    if (el.dataset.dirty || el === document.activeElement) continue;
    const v = cfg[el.dataset.key];
    el.value = el.dataset.idx !== undefined ? v[+el.dataset.idx] : Array.isArray(v) ? v.join('\n') : v;
  }
  for (const id of ['volume', 'thresholdDb', 'minFlatness']) if (document.activeElement !== $('#' + id)) $('#' + id).value = cfg[id];
  $('#volVal').textContent = cfg.volume;
  $('#thrVal').textContent = cfg.thresholdDb;
  $('#flatVal').textContent = cfg.minFlatness;
  $('#muteBtn').textContent = cfg.muted ? 'Unmute all' : 'Mute all';
  const id = youtubeId(cfg.youtubeUrl);
  $('#musicFileRow').hidden = !cfg.musicFile;
  $('#musicName').textContent = cfg.musicName;
  $('#videoRow').hidden = !cfg.videoFile;
  if ((videoMeta.getAttribute('src') || '') !== cfg.videoFile) videoMeta.src = cfg.videoFile; // only to learn its length
  $('#videoName').textContent = cfg.videoName;
  $('#ytHint').innerHTML = cfg.musicFile ? 'The uploaded song below is playing instead of YouTube.' : !cfg.youtubeUrl ? 'No song set: the show runs silently.' : id ? `Video id <code>${esc(id)}</code>` : '<span class="bad">That does not look like a YouTube video link.</span>';
  markers();
}

// ---------------- photos ----------------
function renderPhotos(cfg) {
  const key = JSON.stringify(cfg.photos.map((p) => p.src));
  if (key === photoKey) return;
  photoKey = key;
  $('#photos').innerHTML = cfg.photos.map((p, i) => `
    <div class="photo">
      <img src="${esc(p.src)}" alt="Photo ${i + 1}" loading="lazy">
      <div class="ctl">
        <input type="text" class="cap" data-i="${i}" value="${esc(p.caption)}" placeholder="Caption shown beside the photo" aria-label="Caption for photo ${i + 1}">
        <div class="row">
          <button data-move="${i}" data-dir="-1" aria-label="Move photo ${i + 1} earlier" ${i === 0 ? 'disabled' : ''}>&uarr;</button>
          <button data-move="${i}" data-dir="1" aria-label="Move photo ${i + 1} later" ${i === cfg.photos.length - 1 ? 'disabled' : ''}>&darr;</button>
          <button class="danger" data-del="${i}" aria-label="Remove photo ${i + 1}">Remove</button>
        </div>
      </div>
    </div>`).join('') || '<p class="hint">No photos: the slideshow is skipped.</p>';
}
$('#photos').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.move) cmd('photoMove', { index: +b.dataset.move, dir: +b.dataset.dir });
  if (b.dataset.del && confirm('Remove this photo?')) cmd('photoDelete', { index: +b.dataset.del });
});
$('#saveCaptions').addEventListener('click', () => {
  const captions = [...document.querySelectorAll('.cap')].map((i) => i.value);
  delete $('#photoSeconds').dataset.dirty;
  patch({ captions, photoSeconds: Number($('#photoSeconds').value) });
});

async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 2560 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', .88));
}
$('#upload').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  let done = 0, failed = 0;
  for (const f of files) {
    $('#uploadStatus').textContent = `Uploading ${done + failed + 1} of ${files.length}...`;
    try {
      const res = await fetch('/api/photos', { method: 'POST', headers: { 'content-type': 'image/jpeg', 'x-admin-pin': pin }, body: await shrink(f) });
      if (!res.ok) throw new Error((await res.json()).error);
      done++;
    } catch (err) { failed++; console.error(f.name, err); }
  }
  $('#uploadStatus').textContent = `${done} uploaded${failed ? `, ${failed} failed (not an image?)` : ''}.`;
  e.target.value = '';
});

// ---------------- uploaded music ----------------
const AUDIO_TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', wav: 'audio/wav', webm: 'audio/webm', flac: 'audio/flac' };
$('#musicUpload').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  // some systems report no type (or an odd one) for audio files, so fall back to the extension
  const type = AUDIO_TYPES[f.name.split('.').pop().toLowerCase()] || f.type;
  $('#musicStatus').textContent = `Uploading ${f.name} (${(f.size / 1048576).toFixed(1)} MB)...`;
  try {
    const res = await fetch('/api/music', { method: 'POST', headers: { 'content-type': type, 'x-admin-pin': pin, 'x-file-name': encodeURIComponent(f.name) }, body: f });
    if (!res.ok) throw new Error(res.status === 413 ? 'File too large (max 150 MB)' : (await res.json().catch(() => ({}))).error || `Upload failed (${res.status})`);
    $('#musicStatus').textContent = 'Uploaded. Every laptop now uses this song.';
  } catch (err) { $('#musicStatus').innerHTML = `<span class="bad">${esc(err.message)}</span>`; }
  e.target.value = '';
});
// ---------------- finale video ----------------
const videoMeta = document.createElement('video');
videoMeta.preload = 'metadata';
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const VIDEO_TYPES = { mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm' };
$('#videoUpload').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const type = VIDEO_TYPES[f.name.split('.').pop().toLowerCase()] || f.type;
  const mb = (f.size / 1048576).toFixed(0);
  // XHR rather than fetch: it reports upload progress, which matters for big files
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/video');
  xhr.setRequestHeader('content-type', type);
  xhr.setRequestHeader('x-admin-pin', pin);
  xhr.setRequestHeader('x-file-name', encodeURIComponent(f.name));
  xhr.upload.onprogress = (p) => ($('#videoStatus').textContent = `Uploading ${f.name}: ${Math.round((p.loaded / p.total) * 100)}% of ${mb} MB`);
  const failed = (msg) => ($('#videoStatus').innerHTML = `<span class="bad">${esc(msg)}</span>`);
  xhr.onload = () => {
    if (xhr.status === 200) return ($('#videoStatus').textContent = 'Uploaded. Ready to play.');
    let msg = `Upload failed (${xhr.status})`;
    try { msg = JSON.parse(xhr.responseText).error || msg; } catch { }
    failed(msg);
  };
  xhr.onerror = () => failed('Upload failed: connection lost');
  xhr.send(f);
  e.target.value = '';
});
$('#videoPlay').addEventListener('click', () => (state?.show.videoAt == null || confirm('Restart the video from the beginning on every laptop?')) && cmd('videoPlay'));
$('#videoStop').addEventListener('click', () => cmd('videoStop'));
$('#videoRemove').addEventListener('click', () => confirm('Remove the uploaded video?') && cmd('videoRemove'));

$('#musicRemove').addEventListener('click', () => confirm('Remove the uploaded song and go back to the YouTube link?') && cmd('musicRemove'));

// ---------------- devices ----------------
const ago = (t) => { const s = Math.round((Date.now() + offset - t) / 1000); return s < 60 ? `${s}s` : `${Math.round(s / 60)}m`; };
const cls = (v) => (/playing|ready|tracking/.test(v) ? 'good' : /block|denied|error|needs|unreach|unavail/.test(v) ? 'bad' : '');
function renderDevices(list) {
  $('#devices').innerHTML = list.sort((a, b) => b.main - a.main || a.name.localeCompare(b.name)).map((d) => `
    <tr>
      <td>${esc(d.name)}${d.main ? '<span class="badge">BIRTHDAY LAPTOP</span>' : ''}</td>
      <td class="${cls(d.audio)}">${esc(d.audio)}</td>
      <td class="${cls(d.mic)}">${esc(d.mic)}</td>
      <td class="${cls(d.cam)}">${esc(d.cam)}</td>
      <td>${ago(d.since)}</td>
      <td><div class="row">
        ${d.main ? '' : `<button data-main="${esc(d.deviceId)}">Make birthday laptop</button>`}
        <button data-identify="${esc(d.sid)}">Identify</button>
        <button data-reload="${esc(d.sid)}">Reload</button>
      </div></td>
    </tr>`).join('') || '<tr><td colspan="6" class="hint">No laptops connected yet.</td></tr>';
}
$('#devices').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.main) cmd('setMain', { deviceId: b.dataset.main });
  if (b.dataset.identify) cmd('identify', { sid: b.dataset.identify });
  if (b.dataset.reload) cmd('reload', { sid: b.dataset.reload });
});

// ---------------- live blow meter ----------------
const bar = (id, frac) => ($(id).style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`);
function markers() {
  $('#markExcess').style.left = `${(+$('#thresholdDb').value / 50) * 100}%`;
  $('#markFlat').style.left = `${+$('#minFlatness').value * 100}%`;
}
function renderMeter(m) {
  $('#calib').textContent = m.calibrating ? '(measuring room noise...)' : '(live)';
  $('#mExcess').textContent = m.excess; bar('#barExcess', m.excess / 50);
  $('#mFlat').textContent = m.flatness; bar('#barFlat', m.flatness);
  $('#mPucker').textContent = m.pucker; bar('#barPucker', m.pucker);
  bar('#barHold', m.progress);
}

// ---------------- state + stage readout ----------------
function onState(s) {
  state = s;
  offset = s.serverNow - Date.now();
  fillForms(s.config);
  renderPhotos(s.config);
  $('#displayUrl').textContent = (s.urls?.[0] || location.origin) + '/';
  $('#mainUrl').textContent = `http://localhost:${new URL(s.urls?.[0] || location.origin).port || 80}/?main`;
  $('#startBtn').textContent = s.show.startedAt == null ? 'Start celebration' : 'Restart celebration';
  $('#pauseBtn').textContent = s.show.pausedAt != null ? 'Resume' : 'Pause';
}
setInterval(() => {
  if (!state) return;
  const s = state.show;
  const vt = s.videoAt == null ? null : ((s.pausedAt ?? Date.now() + offset) - s.videoAt) / 1000;
  const videoLabel = vt == null ? '' : vt < 0 ? 'Video starting...' : vt < (videoMeta.duration || Infinity) ? `Video playing ${mmss(vt)}${videoMeta.duration ? ` / ${mmss(videoMeta.duration)}` : ''}` : '';
  if (s.startedAt == null && videoLabel) { $('#stageInfo').textContent = videoLabel; $('#elapsed').textContent = ''; return; }
  if (s.startedAt == null) { $('#stageInfo').textContent = 'Standby'; $('#elapsed').textContent = ''; return; }
  const pos = ((s.pausedAt ?? Date.now() + offset) - s.startedAt) / 1000;
  const segs = buildTimeline(state.config), seg = segmentAt(segs, pos);
  const label = s.extinguishedAt ? 'Candle blown out, wish made'
    : !seg ? (pos < 0 ? 'Starting...' : 'Intro')
    : seg.type === 'msg' ? `Greeting ${seg.i + 1} of ${state.config.messages.length}`
    : seg.type === 'photo' ? `Photo ${seg.i + 1} of ${state.config.photos.length}`
    : 'Candle: waiting for the blow';
  $('#stageInfo').textContent = (s.pausedAt != null ? 'PAUSED: ' : '') + (videoLabel || label);
  $('#elapsed').textContent = pos >= 0 ? `${Math.floor(pos / 60)}:${String(Math.floor(pos % 60)).padStart(2, '0')}` : '';
}, 250);
