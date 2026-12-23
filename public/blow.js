// Blow detection core. Pure functions so it can be unit-tested in Node (see test/blow.test.mjs).
//
// A breath blown at a laptop mic is loud, broadband turbulent noise (spectrally "flat"),
// and steady for half a second or more. Speech is harmonic (spiky spectrum, low flatness);
// claps and door slams are short. We require all three: level well above the calibrated
// room level, noise-like spectrum, and sustained duration.

// db: Float32Array from AnalyserNode.getFloatFrequencyData, binHz = sampleRate / fftSize
export function spectrumFeatures(db, binHz) {
  const W = 12; // local window (+-12 bins, ~560 Hz at 48 kHz): wider than voice harmonic spacing
  const hi = Math.min(db.length - W - 1, Math.floor(3000 / binHz)), lo = Math.max(W, Math.ceil(100 / binHz));
  const p = new Float64Array(hi + W + 1);
  let band = 0;
  for (let i = 1; i <= hi + W; i++) {
    p[i] = Number.isFinite(db[i]) ? 10 ** (db[i] / 10) : 0;
    const f = i * binHz;
    if (f >= 40 && f <= 2000) band += p[i];
  }
  // flatness of the spectrum divided by its local average: breath noise scores high whatever its
  // tilt (it is strongly low-frequency), while harmonic sounds (voices, music) score low
  const csum = new Float64Array(p.length + 1);
  for (let i = 0; i < p.length; i++) csum[i + 1] = csum[i] + p[i];
  let sumR = 0, sumLn = 0, n = 0;
  for (let i = lo; i <= hi; i++) {
    const local = (csum[i + W + 1] - csum[i - W]) / (2 * W + 1);
    const r = local > 0 ? p[i] / local : 0;
    sumR += r; sumLn += Math.log(r + 1e-12); n++;
  }
  const mean = sumR / Math.max(n, 1);
  return {
    levelDb: 10 * Math.log10(band + 1e-20),
    flatness: mean > 0 ? Math.min(1, Math.exp(sumLn / n) / mean) : 0,
  };
}

export function createBlowDetector(opts = {}) {
  const o = { thresholdDb: 22, minFlatness: 0.45, sustainMs: 450, gapMs: 120, calibrateMs: 1500, ...opts };
  let calib = [], calibMs = 0, baseline = null, activeMs = 0, gap = 0, fired = false;

  return {
    get baseline() { return baseline; },
    set(next) { Object.assign(o, next); },
    reset() { calib = []; calibMs = 0; baseline = null; activeMs = 0; gap = 0; fired = false; },
    // f = spectrumFeatures(...), dt = ms since last frame, pucker = 0..1 from the camera (0 if none)
    update(f, dt, pucker = 0) {
      if (baseline === null) {
        calib.push(f.levelDb);
        calibMs += dt;
        if (calibMs >= o.calibrateMs) baseline = calib.sort((a, b) => a - b)[calib.length >> 1];
        return { calibrating: true, strength: 0, progress: 0, excess: 0, triggered: false };
      }
      const excess = f.levelDb - baseline;
      // lips visibly pursed for a blow -> trust a slightly softer breath
      const thr = o.thresholdDb - (pucker > 0.35 ? 6 : 0);
      const noisy = f.flatness >= o.minFlatness;
      const qualifies = excess >= thr && noisy;

      if (qualifies) { activeMs += dt; gap = 0; }
      else if ((gap += dt) > o.gapMs) activeMs = 0;
      // follow slow changes in room noise, but never while someone may be blowing
      if (!qualifies && excess < 6) baseline += (f.levelDb - baseline) * Math.min(1, dt / 8000);

      const triggered = !fired && activeMs >= o.sustainMs;
      if (triggered) fired = true;
      return {
        calibrating: false,
        excess,
        flatness: f.flatness,
        strength: Math.max(0, Math.min(1.5, excess / thr)) * (noisy ? 1 : 0.3), // drives the live flame lean
        progress: Math.min(1, activeMs / o.sustainMs),
        triggered,
      };
    },
  };
}
