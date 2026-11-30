export const TAU = 2 * Math.PI;

/** Finite-difference derivatives for samples i0..i1-1. Needs i0 >= 2 and i1 <= x.length-2. */
export function derivatives(x, dt, i0, i1) {
  const n = i1 - i0, X = new Float64Array(n), d1 = new Float64Array(n), d2 = new Float64Array(n), d3 = new Float64Array(n);
  const dt2 = dt * dt, dt3 = dt2 * dt;
  for (let k = 0; k < n; k++) {
    const i = i0 + k;
    X[k] = x[i];
    d1[k] = (x[i + 1] - x[i - 1]) / (2 * dt);
    d2[k] = (x[i + 1] - 2 * x[i] + x[i - 1]) / dt2;
    d3[k] = (x[i + 2] - 2 * x[i + 1] + 2 * x[i - 1] - x[i - 2]) / (2 * dt3);
  }
  return { x: X, d1, d2, d3 };
}

/** In-place radix-2 FFT (n must be a power of two). */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  const cs = new Float64Array(n / 2), sn = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) { cs[k] = Math.cos((TAU * k) / n); sn[k] = -Math.sin((TAU * k) / n); }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, st = n / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < h; k++) {
      const u = i + k, v = u + h, wr = cs[k * st], wi = sn[k * st];
      const tr = re[v] * wr - im[v] * wi, ti = re[v] * wi + im[v] * wr;
      re[v] = re[u] - tr; im[v] = im[u] - ti; re[u] += tr; im[u] += ti;
    }
  }
}

/** Hann-windowed single-sided amplitude spectrum. amp[k] = peak amplitude of a sinusoid at bin k (full-scale units). */
export function hannSpectrum(x, i0, N, fs) {
  const re = new Float64Array(N), im = new Float64Array(N);
  let sw = 0;
  for (let i = 0; i < N; i++) { const w = 0.5 - 0.5 * Math.cos((TAU * i) / N); sw += w; re[i] = (x[i0 + i] || 0) * w; }
  fft(re, im);
  const amp = new Float64Array(N / 2 + 1);
  for (let k = 0; k <= N / 2; k++) amp[k] = ((k === 0 || k === N / 2 ? 1 : 2) * Math.hypot(re[k], im[k])) / sw;
  return { amp, df: fs / N, N, fs, sw };
}

/** Local maxima (within +-hw bins) above relDb below the strongest peak, refined by parabolic interpolation of ln(amp). */
export function findPeaks(sp, relDb = -40, hw = 3) {
  const { amp, df } = sp;
  let mx = 0;
  for (let k = 3; k < amp.length - 1; k++) if (amp[k] > mx) mx = amp[k];
  const thr = Math.max(mx * 10 ** (relDb / 20), 1e-6), out = [];
  for (let k = 3; k < amp.length - 1; k++) {
    if (amp[k] < thr) continue;
    let ok = true;
    for (let j = Math.max(1, k - hw); j <= Math.min(amp.length - 1, k + hw); j++) if (amp[j] > amp[k]) { ok = false; break; }
    if (!ok) continue;
    const a = Math.log(amp[k - 1] + 1e-300), b = Math.log(amp[k]), c = Math.log(amp[k + 1] + 1e-300);
    const den = a - 2 * b + c, d = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
    out.push({ k, f: (k + d) * df, a: Math.exp(b - 0.25 * (a - c) * d) });
  }
  return out.sort((p, q) => q.a - p.a);
}

/** Conservative fundamental estimate: needs >=3 harmonics (2..8) among the peaks; never just "the strongest peak". */
export function estimateFundamental(peaks, df) {
  if (!peaks.length) return { status: 'none' };
  if (peaks.length === 1) return { status: 'single', f0: peaks[0].f };
  let best = null;
  for (const c of peaks) {
    const hs = [];
    for (let h = 2; h <= 8; h++) {
      const tol = Math.max(2 * df, 0.01 * h * c.f);
      let m = null;
      for (const p of peaks) if (Math.abs(p.f - h * c.f) <= tol && (!m || Math.abs(p.f - h * c.f) < Math.abs(m.f - h * c.f))) m = p;
      hs.push(m ? { h, ...m } : { h, miss: true });
    }
    const cnt = hs.filter((q) => !q.miss).length;
    if (cnt >= 3 && (!best || cnt > best.cnt || (cnt === best.cnt && c.f < best.f0))) best = { status: 'harmonic', f0: c.f, a0: c.a, cnt, hs };
  }
  return best || { status: 'none' };
}

/** Gain of each finite-difference operator on a sinusoid, relative to the exact derivative (theta = 2*pi*f*dt). */
export function gains(f, fs) {
  const th = (TAU * f) / fs;
  if (th < 1e-9) return [1, 1, 1];
  return [Math.sin(th) / th, (Math.sin(th / 2) / (th / 2)) ** 2, (2 * Math.sin(th) - Math.sin(2 * th)) / th ** 3];
}

const NOTES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export function noteName(f) {
  const m = 69 + 12 * Math.log2(f / 440), n = Math.round(m);
  return `${NOTES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1} ${(m - n) * 100 >= 0 ? '+' : '−'}${Math.abs((m - n) * 100).toFixed(0)}¢`;
}

/** Sample rate stored in the file header (WAV or MP3). Returns 0 when it cannot be read (e.g. ogg, m4a, flac). */
export function fileSampleRate(ab) {
  const b = new Uint8Array(ab), s = (o, t) => [...t].every((c, i) => b[o + i] === c.charCodeAt(0));
  const u32 = (o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  if (s(0, 'OggS') || s(0, 'fLaC') || s(4, 'ftyp')) return 0;
  if (b.length > 28 && s(0, 'RIFF') && s(8, 'WAVE')) {
    for (let p = 12; p + 16 <= b.length;) { // walk the chunks until 'fmt '
      if (s(p, 'fmt ')) return u32(p + 12);
      p += 8 + u32(p + 4) + (u32(p + 4) & 1);
    }
    return 0;
  }
  let i = 0;
  if (s(0, 'ID3')) i = 10 + (((b[6] & 127) << 21) | ((b[7] & 127) << 14) | ((b[8] & 127) << 7) | (b[9] & 127));
  const end = Math.min(b.length - 3, i + 4096);
  for (; i < end; i++) {
    if (b[i] === 0xff && (b[i + 1] & 0xe0) === 0xe0) {
      const ver = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3, idx = (b[i + 2] >> 2) & 3;
      if (ver === 1 || layer === 0 || idx === 3) continue;
      return { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] }[ver][idx];
    }
  }
  return 0;
}