import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildTimeline } from './public/timeline.js';

const PORT = Number(process.env.PORT) || 3000;
const PIN = process.env.ADMIN_PIN || 'birthday';
const LEAD_MS = 2500; // start slightly in the future so every laptop receives the command before t=0

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, 'data');
const UPLOADS = path.join(ROOT, 'public', 'uploads');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS, { recursive: true });

const DEFAULTS = {
  messages: [
    "Today is more than just a special day...",
    "It's a celebration of someone truly extraordinary.",
    "A leader who inspires, motivates, and guides us.",
    "A leader who inspires us, believes in us, and brings out our best.",
    "Your vision lights the way, and your leadership inspires us to grow.",
    "May life bless you with endless happiness, good health, and remarkable success.",
    "With respect, gratitude, and warm wishes… Happy Birthday, Sir! ❤️"
  ],
  messageSeconds: 6,
  photos: [
    { src: '/placeholders/photo1.svg', caption: 'A vision that guides us all' },
    { src: '/placeholders/photo2.svg', caption: 'Leading by example, every single day' },
    { src: '/placeholders/photo3.svg', caption: 'Thank you for believing in us' },
  ],
  photoSeconds: 6,
  cakeMessages: ["Sir, close your eyes and make a little wish! ✨", 'One big smile… and blow! 🎂'],
  finalMessages: ['May all your wishes come true! ❤️', 'Happiest Birthday, Sir! 🎉❤️'],
  youtubeUrl: '',
  musicFile: '', // an uploaded song; when set it is used instead of YouTube
  musicName: '',
  videoFile: '', // finale video, played on every screen when the admin presses Play
  videoName: '',
  songStart: 0,
  volume: 70,
  muted: false,
  thresholdDb: 22,
  minFlatness: 0.45,
};

function loadConfig() {
  try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) }; }
  catch { return { ...DEFAULTS }; }
}
let config = loadConfig();
const saveConfig = () => fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
// only ever delete files we created ourselves
const removeUpload = (src) => {
  if (/^\/uploads\/[a-f0-9]{24}\.(jpg|png|webp|mp3|m4a|aac|ogg|wav|webm|flac|mp4|m4v|mov|ogv)$/.test(src || '')) fs.rm(path.join(ROOT, 'public', src), () => { });
};

let show = { runId: 0, startedAt: null, pausedAt: null, extinguishedAt: null, videoAt: null };
let mainDeviceId = null;
const devices = new Map(); // socket.id -> device info

// ---- validation of admin-supplied config (trust boundary) ----
const str = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : null);
const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
const strList = (v, maxItems, exact) => {
  if (!Array.isArray(v)) return null;
  const list = v.map((s) => str(s)).filter((s) => s);
  if (exact && list.length !== exact) return null;
  return list.length ? list.slice(0, maxItems) : null;
};
function applyConfig(patch = {}) {
  const set = (k, v) => { if (v !== null && v !== undefined) config[k] = v; };
  set('messages', strList(patch.messages, 30));
  set('cakeMessages', strList(patch.cakeMessages, 2, 2));
  set('finalMessages', strList(patch.finalMessages, 2, 2));
  set('messageSeconds', num(patch.messageSeconds, 3, 30));
  set('photoSeconds', num(patch.photoSeconds, 3, 30));
  set('youtubeUrl', str(patch.youtubeUrl, 500));
  set('songStart', num(patch.songStart, 0, 3600));
  set('volume', num(patch.volume, 0, 100));
  set('thresholdDb', num(patch.thresholdDb, 6, 45));
  set('minFlatness', num(patch.minFlatness, 0.05, 0.95));
  if (typeof patch.muted === 'boolean') config.muted = patch.muted;
  if (Array.isArray(patch.captions)) {
    patch.captions.forEach((c, i) => { if (config.photos[i] && typeof c === 'string') config.photos[i].caption = c.trim().slice(0, 200); });
  }
  saveConfig();
}

// ---- show clock ----
const now = () => Date.now();
const cakeStartMs = () => buildTimeline(config).at(-1).start * 1000;
const positionMs = () => (show.startedAt == null ? null : (show.pausedAt ?? now()) - show.startedAt);
const inCake = () => positionMs() != null && positionMs() >= cakeStartMs() - 500;

function jumpToCake() {
  show = { runId: show.runId + 1, startedAt: now() - cakeStartMs(), pausedAt: null, extinguishedAt: null };
}

const commands = {
  start() { show = { runId: show.runId + 1, startedAt: now() + LEAD_MS, pausedAt: null, extinguishedAt: null }; },
  pause() { if (show.startedAt != null && show.pausedAt == null) show.pausedAt = now(); },
  resume() {
    if (show.pausedAt == null) return;
    show.startedAt += now() - show.pausedAt;
    if (show.videoAt != null) show.videoAt += now() - show.pausedAt;
    show.pausedAt = null;
  },
  stop() { show = { runId: show.runId + 1, startedAt: null, pausedAt: null, extinguishedAt: null }; },
  cake() { jumpToCake(); },
  extinguish() {
    if (!inCake()) jumpToCake();
    if (show.pausedAt != null) commands.resume();
    show.extinguishedAt ??= now();
  },
  config({ patch }) {
    // edits that lengthen/shorten the timeline must not throw a running candle scene back into the greetings
    const wasCake = inCake(), before = cakeStartMs();
    applyConfig(patch);
    if (wasCake) show.startedAt -= cakeStartMs() - before;
  },
  setMain({ deviceId }) { mainDeviceId = typeof deviceId === 'string' ? deviceId : null; },
  photoMove({ index, dir }) {
    const j = index + dir;
    if (!config.photos[index] || !config.photos[j]) return;
    [config.photos[index], config.photos[j]] = [config.photos[j], config.photos[index]];
    saveConfig();
  },
  photoDelete({ index }) {
    const p = config.photos[index];
    if (!p) return;
    config.photos.splice(index, 1);
    removeUpload(p.src);
    saveConfig();
  },
  videoPlay() {
    if (!config.videoFile) return false;
    if (show.pausedAt != null) commands.resume();
    show.videoAt = now() + 1500; // small lead so every screen starts together
  },
  videoStop() { show.videoAt = null; },
  videoRemove() {
    removeUpload(config.videoFile);
    config.videoFile = '';
    config.videoName = '';
    show.videoAt = null;
    saveConfig();
  },
  musicRemove() {
    removeUpload(config.musicFile);
    config.musicFile = '';
    config.musicName = '';
    saveConfig();
  },
  identify({ sid }) { io.to(sid).emit('identify'); return false; },
  reload({ sid }) { io.to(sid).emit('reload'); return false; },
};

// ---- http ----
const app = express();
const server = createServer(app);
const io = new Server(server);

app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'] }));

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
app.post('/api/photos', express.raw({ type: Object.keys(EXT), limit: '20mb' }), (req, res) => {
  if (req.get('x-admin-pin') !== PIN) return res.status(401).json({ error: 'Wrong PIN' });
  const ext = EXT[req.get('content-type')];
  if (!ext || !Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Send a JPEG, PNG or WebP image' });
  if (config.photos.length >= 60) return res.status(400).json({ error: 'Too many photos (max 60)' });
  const src = `/uploads/${crypto.randomBytes(12).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(ROOT, 'public', src), req.body);
  config.photos.push({ src, caption: '' });
  saveConfig();
  broadcast();
  res.json({ ok: true, src });
});

const AUDIO = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg',
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/webm': 'webm', 'audio/flac': 'flac',
};
app.post('/api/music', express.raw({ type: Object.keys(AUDIO), limit: '150mb' }), (req, res) => {
  if (req.get('x-admin-pin') !== PIN) return res.status(401).json({ error: 'Wrong PIN' });
  const ext = AUDIO[req.get('content-type')];
  if (!ext || !Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Send an MP3, M4A, AAC, OGG, WAV, WebM or FLAC file' });
  const src = `/uploads/${crypto.randomBytes(12).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(ROOT, 'public', src), req.body);
  removeUpload(config.musicFile);
  config.musicFile = src;
  let name = '';
  try { name = decodeURIComponent(req.get('x-file-name') || ''); } catch { }
  config.musicName = str(name, 120) || `song.${ext}`;
  saveConfig();
  broadcast();
  res.json({ ok: true, src });
});

// streamed to disk rather than buffered: videos can be large
const VIDEO = { 'video/mp4': 'mp4', 'video/x-m4v': 'm4v', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/ogg': 'ogv' };
const VIDEO_MAX = 2 * 1024 ** 3;
app.post('/api/video', (req, res) => {
  if (req.get('x-admin-pin') !== PIN) return res.status(401).json({ error: 'Wrong PIN' });
  const ext = VIDEO[req.get('content-type')];
  if (!ext) return res.status(400).json({ error: 'Send an MP4, WebM or MOV video' });
  if (Number(req.get('content-length')) > VIDEO_MAX) return res.status(413).json({ error: 'Video too large (max 2 GB)' });
  const src = `/uploads/${crypto.randomBytes(12).toString('hex')}.${ext}`;
  const file = path.join(ROOT, 'public', src);
  const out = fs.createWriteStream(file);
  let size = 0, failed = false;
  const fail = (code, error) => {
    if (failed) return;
    failed = true;
    req.unpipe(out); out.destroy(); fs.rm(file, () => { });
    if (!res.headersSent) res.status(code).json({ error });
  };
  req.on('data', (c) => { if ((size += c.length) > VIDEO_MAX) fail(413, 'Video too large (max 2 GB)'); });
  req.on('aborted', () => fail(400, 'Upload interrupted'));
  out.on('error', () => fail(500, 'Could not save the video'));
  out.on('finish', () => {
    if (failed) return;
    if (!size) return fail(400, 'Empty file');
    removeUpload(config.videoFile);
    config.videoFile = src;
    let name = '';
    try { name = decodeURIComponent(req.get('x-file-name') || ''); } catch { }
    config.videoName = str(name, 120) || `video.${ext}`;
    show.videoAt = null;
    saveConfig();
    broadcast();
    res.json({ ok: true, src });
  });
  req.pipe(out);
});

// ---- sockets ----
const lanIps = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
const urls = lanIps.map((ip) => `http://${ip}:${PORT}`);
const publicState = () => ({ config, show, mainDeviceId, urls, serverNow: now() });
const broadcast = () => io.emit('state', publicState());
const sendDevices = () => io.to('admins').emit('devices', [...devices.values()].map((d) => ({ ...d, main: d.deviceId === mainDeviceId })));

io.use((socket, next) => {
  const a = socket.handshake.auth || {};
  if (a.role === 'admin' && a.pin !== PIN) return next(new Error('bad-pin'));
  next();
});

io.on('connection', (socket) => {
  const a = socket.handshake.auth || {};
  const isAdmin = a.role === 'admin';
  socket.on('time', (_, ack) => typeof ack === 'function' && ack(now()));

  if (isAdmin) {
    socket.join('admins');
    socket.on('cmd', (msg = {}) => {
      const fn = commands[msg.cmd];
      if (!fn) return;
      if (fn(msg) !== false) broadcast();
      sendDevices();
    });
  } else {
    const deviceId = str(a.deviceId, 64) || socket.id;
    if (a.claimMain) mainDeviceId = deviceId;
    devices.set(socket.id, { sid: socket.id, deviceId, name: str(a.name, 40) || 'Laptop', ua: str(socket.handshake.headers['user-agent'], 200), audio: 'waiting', mic: '-', cam: '-', since: now() });
    socket.on('status', (s = {}) => {
      const d = devices.get(socket.id);
      for (const k of ['audio', 'mic', 'cam', 'name']) if (typeof s[k] === 'string') d[k] = s[k].slice(0, 40);
      sendDevices();
    });
    // live blow meter from the main laptop: relayed so every screen's flame reacts, and admins can calibrate
    socket.on('meter', (m) => { if (deviceId === mainDeviceId) socket.broadcast.volatile.emit('meter', m); });
    socket.on('blow', () => {
      if (deviceId !== mainDeviceId || !inCake() || show.extinguishedAt || show.pausedAt) return;
      show.extinguishedAt = now();
      broadcast();
    });
    socket.on('disconnect', () => { devices.delete(socket.id); sendDevices(); });
  }
  socket.emit('state', publicState());
  if (a.claimMain && !isAdmin) broadcast();
  sendDevices();
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  Birthday celebration server running\n`);
  console.log(`  Boss's laptop (this machine): http://localhost:${PORT}/?main`);
  for (const u of urls) console.log(`  Office laptops:               ${u}/`);
  console.log(`  Admin panel:                  http://localhost:${PORT}/admin   (PIN: ${PIN === 'birthday' ? 'birthday  <- set ADMIN_PIN to change' : 'from ADMIN_PIN'})\n`);
});
