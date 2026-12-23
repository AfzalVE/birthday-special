import test from 'node:test';
import assert from 'node:assert/strict';
import { spectrumFeatures, createBlowDetector } from '../public/blow.js';
import { buildTimeline, segmentAt, youtubeId } from '../public/timeline.js';

const BIN = 48000 / 2048;
const spectrum = (fn) => Float32Array.from({ length: 1024 }, (_, i) => fn(i * BIN));
const noise = (levelDb) => spectrum(() => levelDb + (Math.random() - 0.5) * 6);
// voiced speech: harmonics of 140 Hz rising far above a low floor
const speech = (levelDb) => spectrum((f) => (Math.abs(((f / 140) % 1) - 0.5) > 0.42 ? levelDb : levelDb - 55));

function run(det, spec, ms) {
  let r;
  for (let t = 0; t < ms; t += 16) { r = det.update(spectrumFeatures(spec(), BIN), 16); if (r.triggered) return r; }
  return r;
}

test('flatness separates noise from harmonic sound', () => {
  assert.ok(spectrumFeatures(noise(-40), BIN).flatness > 0.5);
  assert.ok(spectrumFeatures(speech(-40), BIN).flatness < 0.05);
  // real breath is strongly low-frequency: a steep tilt must still read as noise
  assert.ok(spectrumFeatures(spectrum((f) => -30 - f / 40 + (Math.random() - 0.5) * 6), BIN).flatness > 0.45);
});

test('sustained blow triggers', () => {
  const d = createBlowDetector();
  run(d, () => noise(-75), 1600);
  assert.ok(d.baseline < -40);
  assert.equal(run(d, () => noise(-30), 800).triggered, true);
});

test('loud speech does not trigger', () => {
  const d = createBlowDetector();
  run(d, () => noise(-75), 1600);
  assert.equal(run(d, () => speech(-20), 3000).triggered, false);
});

test('short clap does not trigger, and moderate office noise does not', () => {
  const d = createBlowDetector();
  run(d, () => noise(-75), 1600);
  assert.equal(run(d, () => noise(-20), 200).triggered, false);
  run(d, () => noise(-75), 300);
  assert.equal(run(d, () => noise(-60), 3000).triggered, false);
});

test('fires only once', () => {
  const d = createBlowDetector();
  run(d, () => noise(-75), 1600);
  assert.equal(run(d, () => noise(-30), 800).triggered, true);
  assert.equal(run(d, () => noise(-30), 800).triggered, false);
});

test('timeline and youtube id', () => {
  const segs = buildTimeline({ messages: ['a', 'b'], messageSeconds: 5, photos: [{ src: 'x', caption: '' }], photoSeconds: 4 });
  assert.equal(segmentAt(segs, 0), null);
  assert.equal(segmentAt(segs, 7).i, 1);
  assert.equal(segmentAt(segs, 12).type, 'photo');
  assert.equal(segmentAt(segs, 99).type, 'cake');
  assert.equal(youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3'), 'dQw4w9WgXcQ');
  assert.equal(youtubeId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(youtubeId('nope'), null);
});
