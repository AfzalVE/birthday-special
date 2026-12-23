// Shared by server and browsers: the whole show is a pure function of config + elapsed seconds,
// so every laptop (including late joiners) derives the same scene from the same clock.
export const INTRO = 1.5;

export function buildTimeline(cfg) {
  const segs = [];
  let t = INTRO;
  cfg.messages.forEach((text, i) => {
    segs.push({ type: 'msg', i, text, last: i === cfg.messages.length - 1, start: t, dur: cfg.messageSeconds });
    t += cfg.messageSeconds;
  });
  cfg.photos.forEach((p, i) => {
    segs.push({ type: 'photo', i, src: p.src, caption: p.caption, start: t, dur: cfg.photoSeconds });
    t += cfg.photoSeconds;
  });
  segs.push({ type: 'cake', start: t, dur: Infinity });
  return segs;
}

export function segmentAt(segs, pos) {
  for (let i = segs.length - 1; i >= 0; i--) if (pos >= segs[i].start) return segs[i];
  return null;
}

export function youtubeId(url) {
  const m = String(url || '').match(/(?:youtu\.be\/|v=|\/embed\/|\/shorts\/|\/live\/)([\w-]{11})/);
  if (m) return m[1];
  return /^[\w-]{11}$/.test(url) ? url : null;
}
