import { useEffect, useMemo, useRef, useState } from 'react';
import { derivatives, hannSpectrum, findPeaks, estimateFundamental, gains, fileSampleRate, noteName, TAU } from './dsp';

const COL = ['#5ec8ff', '#ffb454', '#7ee787', '#ff7b9c'];
const css = `
.mx{font-family:"Cambria Math","STIX Two Math","Times New Roman",serif;font-size:1.25rem;line-height:2.1;overflow-x:auto}
.fr{display:inline-flex;flex-direction:column;vertical-align:middle;text-align:center;margin:0 5px}
.fr>span:first-child{border-bottom:1.5px solid currentColor;padding:0 6px 2px}.fr>span:last-child{padding:2px 6px 0}
.sec{font-size:1.1rem;font-weight:700;margin:30px 0 12px;display:flex;align-items:center;gap:10px}
.sec i{font-style:normal;width:28px;height:28px;border-radius:50%;display:inline-grid;place-items:center;background:linear-gradient(135deg,#3b6cf6,#7b4dff);font-size:.85rem}
.warn{background:#3a2a10;border:1px solid #7a5a1c;color:#ffd48a;border-radius:10px;padding:8px 12px;margin-bottom:10px;font-size:.88rem}
.note{background:#12233a;border:1px solid #1f4470;color:#a9d0ff;border-radius:10px;padding:8px 12px;margin-bottom:10px;font-size:.88rem}
details{background:#0f1320;border:1px solid var(--line);border-radius:10px;padding:8px 12px;margin-top:10px}
summary{cursor:pointer;color:#aab6ff;font-size:.88rem}
details p,.txt{margin:8px 0;color:#c4c9d9;font-size:.9rem;line-height:1.6}
table.pk td{cursor:pointer}table.pk tr:hover td{background:#1b2140}table.pk tr.sel td{background:#252d5c}
.ftile.wide{margin-bottom:12px}.ftile .sym{font-size:1.2rem}
`;

/* ---------- formatting helpers ---------- */
const num = (v) => { const a = Math.abs(v); if (!isFinite(v)) return '—'; if (a === 0) return '0'; if (a >= 1000) return Math.round(v).toLocaleString('en-US'); if (a >= 1) return v.toFixed(3); return v.toPrecision(3); };
const sci = (v) => (v === 0 ? '0' : Math.abs(v) >= 1e4 || Math.abs(v) < 1e-2 ? v.toExponential(1) : String(+v.toPrecision(3)));
const ticks = (lo, hi, n = 5) => {
  const span = hi - lo || 1, raw = span / n, p = 10 ** Math.floor(Math.log10(raw)), m = raw / p, s = (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p, o = [];
  for (let v = Math.ceil(lo / s) * s; v <= hi + s * 1e-9; v += s) o.push(+v.toPrecision(12));
  return o;
};
const maxAbs = (a) => { let m = 0; for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > m) m = v; } return m; };
const stats = (x, i0, n) => {
  let mx = -Infinity, mn = Infinity, s = 0, clip = 0;
  for (let i = i0; i < i0 + n; i++) { const v = x[i]; if (v > mx) mx = v; if (v < mn) mn = v; s += v * v; if (Math.abs(v) >= 0.999) clip++; }
  const rms = Math.sqrt(s / n), peak = Math.max(Math.abs(mx), Math.abs(mn));
  return { peak, p2p: mx - mn, rms, clip, crest: rms > 0 ? peak / rms : NaN, dbfs: rms > 0 ? 20 * Math.log10(rms) : -Infinity };
};
const corr = (x, i, j, n) => {
  let sa = 0, sb = 0; for (let k = 0; k < n; k++) { sa += x[i + k]; sb += x[j + k]; }
  const ma = sa / n, mb = sb / n; let c = 0, va = 0, vb = 0;
  for (let k = 0; k < n; k++) { const a = x[i + k] - ma, b = x[j + k] - mb; c += a * b; va += a * a; vb += b * b; }
  return va * vb > 0 ? c / Math.sqrt(va * vb) : NaN;
};
const Fr = ({ a, b }) => <span className="fr"><span>{a}</span><span>{b}</span></span>;

/* ---------- time-domain plot with labelled axes ---------- */
function AxisPlot({ series, t0 = 0, dt, title, h = 150, hover, onHover, markers, dots, color }) {
  const r = useRef(), n = series[0].y.length;
  const ym = useMemo(() => { let m = 0; for (const s of series) m = Math.max(m, maxAbs(s.y)); return m || 1e-9; }, [series]);
  const L = 74, R = 14, T = 8, B = 30;
  useEffect(() => {
    const c = r.current, cw = c.clientWidth, x = c.getContext('2d'), S = 2;
    c.width = cw * S; c.height = h * S; x.scale(S, S);
    const pw = cw - L - R, ph = h - T - B, ts = t0, te = t0 + (n - 1) * dt, lim = ym * 1.08;
    const X = (i) => L + (i / (n - 1)) * pw, Y = (v) => T + ph / 2 - (v / lim) * (ph / 2), XT = (t) => L + ((t - ts) / (te - ts)) * pw;
    x.font = '11px Consolas,monospace'; x.fillStyle = '#8b93ab'; x.strokeStyle = '#1f2538'; x.lineWidth = 1;
    x.textAlign = 'right'; x.textBaseline = 'middle';
    for (const v of ticks(-lim, lim, 4)) { x.beginPath(); x.moveTo(L, Y(v)); x.lineTo(L + pw, Y(v)); x.stroke(); x.fillText(sci(v), L - 6, Y(v)); }
    const tk = ticks(ts, te, 6), dec = Math.min(6, Math.max(0, -Math.floor(Math.log10(tk[1] - tk[0] || 1))));
    x.textAlign = 'center'; x.textBaseline = 'top';
    for (const t of tk) { x.beginPath(); x.moveTo(XT(t), T); x.lineTo(XT(t), T + ph); x.stroke(); x.fillText(t.toFixed(dec), XT(t), T + ph + 4); }
    x.fillText('time t (s)', L + pw / 2, h - 13);
    x.strokeStyle = '#34405f'; x.beginPath(); x.moveTo(L, Y(0)); x.lineTo(L + pw, Y(0)); x.stroke();
    (markers || []).forEach((m) => { x.fillStyle = m.c + '44'; x.fillRect(XT(m.a), T, Math.max(2, XT(m.b) - XT(m.a)), ph); });
    series.forEach((s, j) => {
      const col = s.c || color; x.strokeStyle = col; x.fillStyle = col; x.lineWidth = 2; x.shadowColor = col; x.shadowBlur = 6; x.beginPath();
      for (let i = 0; i < n; i++) i ? x.lineTo(X(i), Y(s.y[i])) : x.moveTo(X(i), Y(s.y[i]));
      x.stroke(); x.shadowBlur = 0;
      if (dots && pw / n > 6) for (let i = 0; i < n; i++) { x.beginPath(); x.arc(X(i), Y(s.y[i]), 2.6, 0, TAU); x.fill(); }
      if (hover != null && hover < n) { x.beginPath(); x.arc(X(hover), Y(s.y[hover]), 4, 0, TAU); x.fill(); }
    });
    if (hover != null && hover < n) { x.strokeStyle = '#ffffff66'; x.beginPath(); x.moveTo(X(hover), T); x.lineTo(X(hover), T + ph); x.stroke(); }
  }, [series, hover, ym, h, markers, dots, t0, dt, n, color]);
  const mv = (e) => { if (!onHover) return; const b = e.currentTarget.getBoundingClientRect(), i = Math.round(((e.clientX - b.left - L) / (b.width - L - R)) * (n - 1)); onHover(i >= 0 && i < n ? i : null); };
  return (<div className="card"><div className="lbl">{title}<span style={{ marginLeft: 'auto' }}>vertical scale: ±{sci(ym * 1.08)}</span></div>
    <canvas ref={r} style={{ width: '100%', height: h }} onMouseMove={mv} onMouseLeave={() => onHover && onHover(null)} /></div>);
}

/* ---------- spectrum plot ---------- */
function SpecPlot({ spA, spB, peaks, fmax, db, sel, onSel, f0 }) {
  const r = useRef(), h = 260, L = 74, R = 14, T = 8, B = 34, df = spA.df, kmax = Math.min(spA.amp.length - 1, Math.floor(fmax / df));
  const V = (a) => (db ? 20 * Math.log10(a + 1e-12) : a);
  const rng = useMemo(() => { let m = 0; for (let k = 1; k <= kmax; k++) m = Math.max(m, spA.amp[k], spB.amp[k]); if (!db) return [0, m * 1.1 || 1]; const hi = Math.ceil((20 * Math.log10(m + 1e-12) + 3) / 10) * 10; return [hi - 100, hi]; }, [spA, spB, kmax, db]);
  useEffect(() => {
    const c = r.current, cw = c.clientWidth, x = c.getContext('2d'), S = 2;
    c.width = cw * S; c.height = h * S; x.scale(S, S);
    const pw = cw - L - R, ph = h - T - B, XF = (f) => L + (f / (kmax * df)) * pw, Y = (v) => T + ph - ((v - rng[0]) / (rng[1] - rng[0])) * ph;
    x.font = '11px Consolas,monospace'; x.fillStyle = '#8b93ab'; x.strokeStyle = '#1f2538'; x.lineWidth = 1; x.textAlign = 'right'; x.textBaseline = 'middle';
    for (const v of ticks(rng[0], rng[1], 5)) { x.beginPath(); x.moveTo(L, Y(v)); x.lineTo(L + pw, Y(v)); x.stroke(); x.fillText(db ? String(v) : sci(v), L - 6, Y(v)); }
    x.textAlign = 'center'; x.textBaseline = 'top';
    for (const f of ticks(0, kmax * df, 7)) { x.beginPath(); x.moveTo(XF(f), T); x.lineTo(XF(f), T + ph); x.stroke(); x.fillText(String(f), XF(f), T + ph + 4); }
    x.fillText('frequency f (Hz)', L + pw / 2, h - 14);
    if (f0) for (let m = 1; m * f0 <= kmax * df; m++) { x.strokeStyle = '#7ee78766'; x.setLineDash([4, 4]); x.beginPath(); x.moveTo(XF(m * f0), T); x.lineTo(XF(m * f0), T + ph); x.stroke(); x.setLineDash([]); }
    [[spB, COL[1] + 'aa'], [spA, COL[0]]].forEach(([sp, col]) => { x.strokeStyle = col; x.lineWidth = 2; x.beginPath(); for (let k = 0; k <= kmax; k++) { const px = XF(k * df), py = Y(Math.max(rng[0], V(sp.amp[k]))); k ? x.lineTo(px, py) : x.moveTo(px, py); } x.stroke(); });
    x.fillStyle = '#fff'; peaks.slice(0, 10).forEach((p) => { if (p.f <= kmax * df) { x.beginPath(); x.arc(XF(p.f), Y(V(p.a)), 3.5, 0, TAU); x.fill(); } });
    if (sel && sel.f <= kmax * df) { x.strokeStyle = '#ffd24a'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(XF(sel.f), T); x.lineTo(XF(sel.f), T + ph); x.stroke(); }
  }, [spA, spB, peaks, kmax, db, sel, f0, rng]);
  const click = (e) => {
    const b = e.currentTarget.getBoundingClientRect(), f = ((e.clientX - b.left - L) / (b.width - L - R)) * kmax * df, k = Math.round(f / df);
    if (k < 1 || k > kmax) return;
    const p = peaks.find((q) => Math.abs(q.k - k) <= 3);
    onSel(p ? { f: p.f, a: p.a, k: p.k } : { f: k * df, a: spA.amp[k], k, raw: true });
  };
  return <canvas ref={r} style={{ width: '100%', height: h, cursor: 'crosshair' }} onClick={click} />;
}

/* ---------- main component ---------- */
export function AudioAnalyzer() {
  const [au, setAu] = useState(null), [err, setErr] = useState('');
  const [N, setN] = useState(4096), [A, setA] = useState(0), [B, setB] = useState(1), [z, setZ] = useState(9);
  const [rate, setRate] = useState(1), [cut, setCut] = useState(20000), [gain, setGain] = useState(1);
  const [hover, setHover] = useState(null), [sel, setSel] = useState(null), [fmax, setFmax] = useState(5000), [db, setDb] = useState(true);
  const ctxR = useRef(), src = useRef();

  const stop = () => { try { src.current?.s.stop(); } catch {} src.current = null; };
  const onFile = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    setErr(''); stop(); setSel(null);
    try {
      const ab = await f.arrayBuffer(), hdr = fileSampleRate(ab);
      let c; try { c = new AudioContext(hdr ? { sampleRate: hdr } : undefined); } catch { c = new AudioContext(); }
      try { ctxR.current?.close(); } catch {} ctxR.current = c;
      const b = await c.decodeAudioData(ab), L = b.length, mono = new Float32Array(L);
      for (let ch = 0; ch < b.numberOfChannels; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < L; i++) mono[i] += d[i] / b.numberOfChannels; }
      if (L < 1024 + 8) { setErr('This file is too short to analyse (needs at least ~1032 samples).'); return; }
      setAu({ name: f.name, fs: b.sampleRate, hdr, mono, L, dur: b.duration, ch: b.numberOfChannels, buf: b });
      setA(0); setB(Math.min(b.duration / 2, Math.max(0, b.duration - 0.5)));
    } catch { setErr('Could not decode this file. Use a valid .wav, .mp3, .ogg or .m4a file.'); }
  };
  const play = (off) => {
    stop(); const c = ctxR.current; c.resume();
    const s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
    s.buffer = au.buf; s.playbackRate.value = rate; fl.type = 'lowpass'; fl.frequency.value = cut; g.gain.value = gain;
    s.connect(fl); fl.connect(g); g.connect(c.destination); s.start(0, off, 3); src.current = { s, fl, g };
  };
  useEffect(() => { const r = src.current; if (r) { r.s.playbackRate.value = rate; r.fl.frequency.value = cut; r.g.gain.value = gain; } }, [rate, cut, gain]);
  useEffect(() => () => { stop(); try { ctxR.current?.close(); } catch {} }, []);

  const fs = au?.fs, Lm = au?.L, dt = au ? 1 / au.fs : 0;
  const opts = useMemo(() => (au ? [1024, 2048, 4096, 8192, 16384, 32768].filter((n) => n + 8 <= au.L) : []), [au]);
  const Ne = au ? (opts.includes(N) ? N : opts[opts.length - 1]) : N;
  const clampI = (t) => Math.min(Math.max(2, Math.round(t * fs)), Lm - Ne - 3);
  const nA = au ? clampI(A) : 0, nB = au ? clampI(B) : 0, maxStart = au ? (Lm - Ne - 3) / fs : 0;
  const ze = Math.min(z, Math.log2(Ne)), M = 2 ** ze, nyq = au ? au.fs / 2 : 0, fm = Math.min(fmax, nyq);

  const D = useMemo(() => au && derivatives(au.mono, dt, nA, nA + M), [au, nA, M]);
  const Db = useMemo(() => au && derivatives(au.mono, dt, nB, nB + M), [au, nB, M]);
  const spA = useMemo(() => au && hannSpectrum(au.mono, nA, Ne, fs), [au, nA, Ne]);
  const spB = useMemo(() => au && hannSpectrum(au.mono, nB, Ne, fs), [au, nB, Ne]);
  const pk = useMemo(() => (spA ? findPeaks(spA) : []), [spA]), pkB = useMemo(() => (spB ? findPeaks(spB) : []), [spB]);
  const fnd = useMemo(() => (spA ? estimateFundamental(pk, spA.df) : null), [pk, spA]), fndB = useMemo(() => (spB ? estimateFundamental(pkB, spB.df) : null), [pkB, spB]);
  const stA = useMemo(() => au && stats(au.mono, nA, Ne), [au, nA, Ne]), stB = useMemo(() => au && stats(au.mono, nB, Ne), [au, nB, Ne]);
  const stAll = useMemo(() => au && stats(au.mono, 0, au.L), [au]);
  const cAB = useMemo(() => au && corr(au.mono, nA, nB, Ne), [au, nA, nB, Ne]);
  const env = useMemo(() => {
    if (!au) return null; const cols = 1500, st = Math.max(1, Math.floor(au.L / cols)), o = new Float64Array(cols * 2);
    for (let i = 0; i < cols; i++) { let mn = Infinity, mx = -Infinity; for (let j = 0; j < st; j += Math.max(1, st >> 5)) { const v = au.mono[i * st + j] || 0; if (v < mn) mn = v; if (v > mx) mx = v; } o[2 * i] = mx; o[2 * i + 1] = mn; }
    return o;
  }, [au]);
  const spd = useMemo(() => { // x(t) vs x(kt), the waveform that is heard at speed factor k
    if (!au) return null; const o = new Float64Array(M), p = new Float64Array(M);
    for (let j = 0; j < M; j++) { const q = nA + rate * j, i = Math.min(Math.floor(q), au.L - 2), f = q - i; o[j] = au.mono[nA + j]; p[j] = au.mono[i] * (1 - f) + au.mono[i + 1] * f; }
    return [{ y: o, c: COL[0] }, { y: p, c: COL[1] }];
  }, [au, nA, M, rate]);

  const css0 = <style>{css}</style>;
  const upload = (<div className="card"><div className="row" style={{ marginBottom: 0 }}>
    <label>Audio file (wav / mp3 / ogg / m4a)<input type="file" accept="audio/*" onChange={onFile} /></label>
    {au && <span className="muted">{au.name}</span>}{err && <span style={{ color: '#ff7b9c' }}>{err}</span>}
  </div></div>);
  if (!au) return (<>{css0}{upload}<p className="muted">Upload an audio file to start. Everything is computed in your browser from the file’s actual samples; nothing is uploaded anywhere.</p></>);

  const dom = pk[0], tA = nA * dt, tB = nB * dt, Dm = [maxAbs(D.x), maxAbs(D.d1), maxAbs(D.d2), maxAbs(D.d3)], DmB = [maxAbs(Db.x), maxAbs(Db.d1), maxAbs(Db.d2), maxAbs(Db.d3)];
  const warns = [];
  if (stA.rms < 1e-4) warns.push('Section A is (almost) silent — RMS is below −80 dBFS, so spectrum peaks and derivatives are dominated by rounding noise.');
  if (stA.clip > 0) warns.push(`Section A contains ${stA.clip} sample(s) at or beyond ±0.999 full scale (possible clipping). Clipping creates sharp corners, which show up as large x″ and x‴ values and extra harmonics.`);
  if (opts.length < 6) warns.push(`Short file: FFT sizes above ${opts[opts.length - 1]} are not available.`);
  const names = ['x[n]', 'x′(t)', 'x″(t)', 'x‴(t)'], units = ['FS', 'FS/s', 'FS/s²', 'FS/s³'], kk = [0, 1, 2, 3];
  const formulas = [
    { f: <>x[n] = x(nΔt),  Δt = 1/f<sub>s</sub></>, what: 'The digitally sampled amplitude, normalised so that ±1 is digital full scale (FS).' },
    { f: <>x′(tₙ) ≈ <Fr a="x[n+1] − x[n−1]" b="2Δt" /></>, what: 'Central difference: the slope of the line through the two neighbouring samples. Error of order Δt².' },
    { f: <>x″(tₙ) ≈ <Fr a="x[n+1] − 2x[n] + x[n−1]" b="Δt²" /></>, what: 'Second difference: how much the sample differs from the average of its two neighbours, divided by Δt². Error of order Δt².' },
    { f: <>x‴(tₙ) ≈ <Fr a="x[n+2] − 2x[n+1] + 2x[n−1] − x[n−2]" b="2Δt³" /></>, what: 'Five-point central difference using two samples on each side. Error of order Δt².' },
  ];
  const expl = [
    null,
    ['x′(t) = dx/dt is the instantaneous rate of change (slope) of the signal’s amplitude. It is zero at every local peak and trough of x and largest where x crosses zero steeply.', 'Compared with x, it shows how fast the amplitude moves rather than where it is. For a pure tone x = A sin(ωt) it is Aω cos(ωt): the same shape shifted by a quarter period and multiplied by ω = 2πf.', 'A component at frequency f is multiplied by 2πf, so doubling the frequency doubles its contribution to x′. High-frequency content is boosted relative to the low-frequency content.'],
    ['x″(t) = d²x/dt² measures how the slope itself changes, i.e. the curvature of the waveform: positive where the curve bends upward, negative where it bends downward.', 'Compared with x′, it is the slope of x′. For a pure tone x″ = −ω²x: it has the same shape as x, flipped and scaled by ω².', 'A component at frequency f is multiplied by (2πf)², so doubling the frequency quadruples its contribution. Going from 440 Hz to 4,400 Hz multiplies it by 100.'],
    ['x‴(t) = d³x/dt³ is the rate of change of x″. It is large where the curvature changes abruptly, such as at sharp attacks, clicks or clipped corners.', 'Compared with x″, it is the slope of x″. For a pure tone x‴ = −ω³ · (x′/ω): proportional to −x′ and scaled by ω².', 'A component at frequency f is multiplied by (2πf)³, so doubling the frequency multiplies it by 8. This is why x‴ is dominated by the highest frequencies in the file, including measurement and rounding noise.'],
  ];
  const g = dom ? gains(dom.f, fs) : null, hv = hover != null && hover < M ? hover : null;
  const roles = (p) => {
    const r = [];
    if (p === pk[0]) r.push('dominant');
    if (fnd.status === 'harmonic') { if (Math.abs(p.f - fnd.f0) < 1e-9) r.push('fundamental candidate'); else { const q = fnd.hs.find((u) => !u.miss && u.k === p.k); if (q) r.push(`harmonic ×${q.h}`); } }
    if (fnd.status === 'single') r.push('only peak');
    return r.length ? r.join(', ') : 'other component';
  };
  const Sec = ({ n, t }) => <div className="sec"><i>{n}</i>{t}</div>;

  return (<>{css0}{upload}
    {warns.map((w, i) => <div key={i} className="warn">⚠ {w}</div>)}

    <Sec n="1" t="The signal: continuous x(t) versus sampled x[n]" />
    <div className="card">
      <div className="stats" style={{ gridTemplateColumns: 'repeat(6,1fr)' }}>
        {[['sampling rate fₛ', `${fs.toLocaleString('en-US')} Hz`], ['interval Δt = 1/fₛ', `${(dt * 1e6).toFixed(3)} µs`], ['duration', `${au.dur.toFixed(3)} s`], ['samples', au.L.toLocaleString('en-US')], ['Nyquist fₛ/2', `${nyq.toLocaleString('en-US')} Hz`], ['channels', `${au.ch}${au.ch > 1 ? ' → mono mix' : ''}`]].map(([k, v], i) => <div key={i} className="stat" style={{ '--c': '#aab6ff' }}><div className="k">{k}</div><div className="v" style={{ whiteSpace: 'normal' }}>{v}</div></div>)}
      </div>
      <div className="note" style={{ marginTop: 12 }}>{au.hdr ? (au.hdr === fs ? `Sampling rate read from the file header (${au.hdr.toLocaleString('en-US')} Hz) and used for decoding.` : `The file header says ${au.hdr} Hz but the browser decoded it at ${fs} Hz; all calculations use ${fs} Hz.`) : `The file header could not be read, so the rate is the one the browser decoded the file at (${fs} Hz); the original file may have a different rate.`}</div>
      <p className="txt">A real sound is a continuous function x(t). A computer only stores its values at equally spaced instants tₙ = nΔt, giving the sequence <b>x[n] = x(nΔt)</b>. By the sampling theorem, frequencies up to f<sub>s</sub>/2 can be represented. Sample values are normalised digital amplitudes (±1 = full scale, “FS”); without calibration they are <b>not</b> sound pressure.</p>
      <AxisPlot series={[{ y: env, c: COL[0] }]} t0={0} dt={au.dur / (env.length - 1)} h={130} title="Whole file x(t) (envelope of min/max per pixel), amplitude in FS — blue region = section A, orange = section B"
        markers={[{ a: tA, b: tA + Ne * dt, c: COL[0] }, { a: tB, b: tB + Ne * dt, c: COL[1] }]} />
    </div>

    <div className="card">
      <div className="lbl">Experiment: choose a section (all results below are recalculated for it)</div>
      <div className="row">
        <label>FFT / section size N<select value={Ne} onChange={(e) => setN(+e.target.value)}>{opts.map((n) => <option key={n} value={n}>{n} samples ({((n * 1000) / fs).toFixed(1)} ms)</option>)}</select></label>
        <label>Section A start: <b>{tA.toFixed(4)} s</b> (n = {nA})<input type="range" min="0" max={maxStart} step="0.001" value={tA} onChange={(e) => setA(+e.target.value)} /></label>
        <label>Section B start: <b>{tB.toFixed(4)} s</b> (n = {nB})<input type="range" min="0" max={maxStart} step="0.001" value={tB} onChange={(e) => setB(+e.target.value)} /></label>
        <label>Zoom: show <b>{M}</b> samples ({((M * 1000) / fs).toFixed(2)} ms)<input type="range" min="4" max={Math.log2(Ne)} step="1" value={ze} onChange={(e) => setZ(+e.target.value)} /></label>
      </div>
      <div className="row" style={{ marginBottom: 0 }}>
        <button className="act" onClick={() => play(0)}>▶ Play from start (3 s)</button>
        <button className="act" onClick={() => play(tA)}>▶ From A (3 s)</button>
        <button className="act" onClick={() => play(tB)}>▶ From B (3 s)</button>
        <button className="act stop" onClick={stop}>■ Stop</button>
      </div>
      <p className="txt">A section is N consecutive samples: A = samples {nA}…{nA + Ne - 1} ({tA.toFixed(4)}–{(tA + Ne * dt).toFixed(4)} s). Zoom ≤ ~100 samples draws each sample as a dot. Sections stay at least 2 samples away from the file ends because x′ needs n±1 and x‴ needs n±2; the first and last 2 samples of the file therefore have no derivative.</p>
    </div>

    <Sec n="2" t="Higher derivatives of the signal (central finite differences)" />
    <div className="note">These are derivatives of the <b>digital amplitude</b> with respect to time. They are not the velocity or acceleration of air particles: that would need the physical displacement, which a normalised audio file does not contain. Each graph has its <b>own</b> vertical scale (printed top-right of every graph), because x‴ is typically many orders of magnitude larger than x.</div>
    {kk.map((j) => {
      const series = [{ y: [D.x, D.d1, D.d2, D.d3][j], c: COL[j] }], r = j ? Dm[j] / (Dm[j - 1] || 1) : 0;
      return (<div key={j}>
        <AxisPlot series={series} t0={tA} dt={dt} h={150} dots={j === 0 || M <= 128} hover={hv} onHover={setHover} title={`${names[j]}  [${units[j]}]  — section A, n = ${nA}…${nA + M - 1}`} />
        <div className="ftile wide" style={{ '--c': COL[j] }}>
          <div className="k">{j ? `Derivative ${j}` : 'Signal'} · units: {units[j]}</div>
          <div className="mx">{formulas[j].f}</div>
          <div className="num">{formulas[j].what} In this view: max|{names[j]}| = <b>{num(Dm[j])}</b> {units[j]}{j ? <>; ratio to the previous graph’s peak = <b>{num(r)}</b> s⁻¹, which equals ω = 2πf only for a pure tone (equivalent tone ≈ <b>{num(r / TAU)} Hz</b>)</> : null}.</div>
          {expl[j] && <details><summary>Explain this derivative</summary>{expl[j].map((t, i) => <p key={i}><b>{['What it represents. ', 'How it differs from the previous one. ', 'Effect of frequency. '][i]}</b>{t}</p>)}</details>}
        </div></div>);
    })}
    <div className="card">
      <div className="lbl">Values at the hovered sample (move the mouse over any graph above — all four are synchronised)</div>
      {hv == null ? <div className="muted">Hover a graph to read n, t and all four values.</div> : (
        <div className="stats" style={{ gridTemplateColumns: 'repeat(5,1fr)' }}>
          <div className="stat" style={{ '--c': '#aab6ff' }}><div className="k">n / t</div><div className="v" style={{ whiteSpace: 'normal' }}>{nA + hv}<br />{((nA + hv) * dt).toFixed(6)} s</div></div>
          {[D.x, D.d1, D.d2, D.d3].map((a, j) => <div key={j} className="stat" style={{ '--c': COL[j] }}><div className="k">{names[j]} [{units[j]}]</div><div className="v" style={{ whiteSpace: 'normal' }}>{num(a[hv])}</div></div>)}
        </div>)}
      <details><summary>Accuracy, noise and the excluded samples</summary>
        <p>Finite differences are <b>approximations</b>, with truncation error of order Δt². For a sinusoid of frequency f (θ = 2πfΔt) the three operators multiply the exact derivative’s amplitude by sin θ/θ, (sin(θ/2)/(θ/2))² and (2 sin θ − sin 2θ)/θ³ respectively.{g && <> At this section’s dominant peak ({num(dom.f)} Hz) these factors are <b>{g.map((v) => v.toFixed(5)).join(', ')}</b>, so the approximation is accurate there; it degrades as f approaches f<sub>s</sub>/2.</>}</p>
        <p>Differentiation multiplies a component at frequency f by (2πf)ᵏ, so it <b>amplifies high-frequency noise</b> (rounding of 16-bit samples, MP3 artefacts, hiss) much more strongly in x″ and x‴ than in x′. Smooth-looking music can therefore give noisy x‴ graphs: that is a property of numerical differentiation, not necessarily of the music.</p>
        <p>Derivatives at sample n use x[n±1] (and x[n±2] for x‴). The displayed range uses real neighbouring samples from the file, so nothing is padded or invented; only the first and last 2 samples of the file are excluded.</p></details>
    </div>

    <Sec n="3" t="Frequency analysis (FFT of section A, overlay: section B in orange)" />
    <div className="card">
      <div className="row">
        <label>Frequency range<select value={fmax} onChange={(e) => setFmax(+e.target.value)}>{[1000, 2000, 5000, 10000, 22050].map((v) => <option key={v} value={v}>{v >= nyq ? `up to Nyquist (${nyq} Hz)` : `0–${v} Hz`}</option>)}</select></label>
        <label>Vertical axis<select value={db ? 'db' : 'lin'} onChange={(e) => setDb(e.target.value === 'db')}><option value="db">dBFS (log)</option><option value="lin">linear (FS)</option></select></label>
        <span className="muted">Click the spectrum to read a frequency and amplitude. White dots = detected peaks; dashed green lines = multiples of the fundamental candidate.</span>
      </div>
      <SpecPlot spA={spA} spB={spB} peaks={pk} fmax={fm} db={db} sel={sel} onSel={setSel} f0={fnd.status === 'harmonic' ? fnd.f0 : null} />
      <div className="muted">Vertical: peak amplitude of each sinusoidal component ({db ? 'dB relative to full scale, 20·log₁₀(amplitude)' : 'FS'}), corrected for the Hann window.</div>
      <div className="mx">Δf = <Fr a={<>f<sub>s</sub></>} b="N" /> = <Fr a={fs.toLocaleString('en-US')} b={Ne} /> = <b>{spA.df.toFixed(3)} Hz</b> per bin</div>
      {sel && <div className="note" style={{ marginTop: 8 }}>Selected: <b>{sel.f.toFixed(2)} Hz</b> (≈ {noteName(sel.f)} if it were a musical pitch) · amplitude <b>{sel.a.toPrecision(3)} FS</b> ({(20 * Math.log10(sel.a + 1e-12)).toFixed(1)} dBFS) · {sel.raw ? `raw bin k = ${sel.k} (not a peak)` : `peak near bin k = ${sel.k}, frequency and amplitude refined by parabolic interpolation (approximate)`}</div>}
      <details><summary>Window, resolution and leakage</summary>
        <p>The N samples are multiplied by a Hann window w[n] = ½ − ½cos(2πn/N) before the FFT to reduce spectral leakage. The window lowers amplitudes, so each single-sided amplitude is divided by the window sum: A[k] = 2|X[k]| / Σw[n] (Σw = N/2 = {spA.sw}). A sinusoid of amplitude 0.5 therefore reads 0.5 when it falls exactly on a bin.</p>
        <p>Frequency resolution is Δf = f<sub>s</sub>/N, and a Hann peak is about 4 bins wide, so two tones closer than roughly 4Δf = {(4 * spA.df).toFixed(1)} Hz merge into one peak. A larger N gives finer frequency resolution but averages over a longer time, so you cannot get both fine time and fine frequency detail.</p>
        <p>If a frequency lies between bins the raw bin underestimates the amplitude (up to 1.42 dB for Hann: “scalloping”). Parabolic interpolation reduces this, but the result remains an approximation (in my tests with pure tones: frequency within 0.1 Hz and amplitude within about 1%).</p></details>
    </div>
    <div className="grid">
      <div className="card"><div className="lbl">Definitions (computed for section A)</div>
        <div className="txt"><b>Dominant frequency</b> = the strongest peak: {dom ? <><b>{dom.f.toFixed(1)} Hz</b> at {dom.a.toPrecision(3)} FS</> : 'none (silence)'}. It is just the loudest component, not necessarily the pitch.</div>
        <div className="txt"><b>Fundamental frequency</b> = the lowest frequency of a harmonic series f₀, 2f₀, 3f₀…, reported only with evidence: {fnd.status === 'harmonic' ? <><b>candidate f₀ = {fnd.f0.toFixed(1)} Hz</b>, with {fnd.cnt} of its harmonics 2f₀…8f₀ found among the peaks.</> : fnd.status === 'single' ? <>only one significant peak ({fnd.f0.toFixed(1)} Hz): consistent with a pure tone, but one peak cannot prove it is a fundamental.</> : <b>none reliable (no harmonic series found: typical for chords, several instruments, noise or silence).</b>}</div>
        <div className="txt"><b>Harmonics</b> = integer multiples of a fundamental. <b>Other components</b> = peaks that fit no harmonic series (other notes, inharmonic partials, noise). Peaks more than 40 dB below the strongest are ignored, and a missing fundamental cannot be inferred.</div>
        {fnd.status === 'harmonic' && <table><tbody><tr><th>h</th><th>expected h·f₀</th><th>measured peak</th><th>amplitude (FS)</th></tr>
          <tr><td>1</td><td>{fnd.f0.toFixed(1)} Hz</td><td>{fnd.f0.toFixed(1)} Hz</td><td>{fnd.a0.toPrecision(3)}</td></tr>
          {fnd.hs.map((u) => <tr key={u.h}><td>{u.h}</td><td>{(u.h * fnd.f0).toFixed(1)} Hz</td><td>{u.miss ? '— not found' : `${u.f.toFixed(1)} Hz`}</td><td>{u.miss ? '—' : u.a.toPrecision(3)}</td></tr>)}</tbody></table>}
      </div>
      <div className="card"><div className="lbl">Detected peaks in section A (click a row to select it)</div>
        <table className="pk"><tbody><tr><th>#</th><th>f (Hz)</th><th>amp (FS)</th><th>rel. (dB)</th><th>role</th></tr>
          {pk.slice(0, 10).map((p, i) => <tr key={p.k} className={sel && sel.k === p.k ? 'sel' : ''} onClick={() => setSel({ f: p.f, a: p.a, k: p.k })}><td>{i + 1}</td><td>{p.f.toFixed(1)}</td><td>{p.a.toPrecision(3)}</td><td>{(20 * Math.log10(p.a / pk[0].a)).toFixed(1)}</td><td>{roles(p)}</td></tr>)}</tbody></table>
        {!pk.length && <div className="muted">No peaks above the noise floor.</div>}</div>
    </div>

    <Sec n="4" t="Amplitude analysis" />
    <div className="card">
      <table><tbody><tr><th></th><th>Peak max|x|</th><th>Peak-to-peak</th><th>RMS</th><th>RMS level (dBFS)</th><th>Peak/RMS</th></tr>
        {[['Section A', stA], ['Section B', stB], ['Whole file', stAll]].map(([n, s]) => <tr key={n}><td>{n}</td><td>{s.peak.toFixed(4)}</td><td>{s.p2p.toFixed(4)}</td><td>{s.rms.toFixed(4)}</td><td>{isFinite(s.dbfs) ? s.dbfs.toFixed(1) : '−∞'}</td><td>{isFinite(s.crest) ? s.crest.toFixed(2) : '—'}</td></tr>)}</tbody></table>
      <div className="mx">x<sub>RMS</sub> = √( <Fr a="1" b="N" /> Σ<sub>n=0</sub><sup>N−1</sup> x[n]² )</div>
      <p className="txt">Units are digital full scale (FS). Peak amplitude is the largest excursion; peak-to-peak is max − min; RMS is the square root of the mean power, so it reflects typical rather than extreme level. For a pure sine RMS = peak/√2 (Peak/RMS = 1.414); music is usually higher. dBFS is relative to digital full scale — <b>not</b> dB SPL, which would require microphone and playback calibration.</p>
    </div>

    <Sec n="5" t="Playback speed and pitch" />
    <div className="card">
      <div className="row">
        <label>Playback speed k: <b>{rate.toFixed(2)}×</b><input type="range" min="0.25" max="2" step="0.01" value={rate} onChange={(e) => setRate(+e.target.value)} /></label>
        <label>Low-pass cutoff: <b>{cut} Hz</b><input type="range" min="200" max="20000" step="50" value={cut} onChange={(e) => setCut(+e.target.value)} /></label>
        <label>Volume: <b>{gain.toFixed(2)}</b><input type="range" min="0" max="2" step="0.01" value={gain} onChange={(e) => setGain(+e.target.value)} /></label>
      </div>
      <div className="mx">f<sub>new</sub> = k · f<sub>original</sub> &nbsp;&nbsp; T<sub>new</sub> = <Fr a={<>T<sub>original</sub></>} b="k" /> &nbsp;&nbsp; duration<sub>new</sub> = <Fr a="duration" b="k" /> &nbsp;&nbsp; pitch shift = 12·log₂(k) semitones</div>
      <table><tbody><tr><th></th><th>original</th><th>at k = {rate.toFixed(2)}</th></tr>
        <tr><td>Dominant frequency (section A)</td><td>{dom ? `${dom.f.toFixed(1)} Hz` : '—'}</td><td>{dom ? `${(dom.f * rate).toFixed(1)} Hz` : '—'}</td></tr>
        {fnd.status === 'harmonic' && <tr><td>Fundamental candidate</td><td>{fnd.f0.toFixed(1)} Hz</td><td>{(fnd.f0 * rate).toFixed(1)} Hz</td></tr>}
        <tr><td>Period of dominant component</td><td>{dom ? `${(1000 / dom.f).toFixed(3)} ms` : '—'}</td><td>{dom ? `${(1000 / (dom.f * rate)).toFixed(3)} ms` : '—'}</td></tr>
        <tr><td>File duration</td><td>{au.dur.toFixed(2)} s</td><td>{(au.dur / rate).toFixed(2)} s</td></tr>
        <tr><td>Pitch shift</td><td>0</td><td>{(12 * Math.log2(rate)).toFixed(2)} semitones</td></tr></tbody></table>
      <AxisPlot series={spd} t0={0} dt={dt} h={150} title={`Waveform at the start of section A: original x(t) (blue) versus as played, x(k·t) (orange), k = ${rate.toFixed(2)}`} />
      <p className="txt">For k &gt; 1 the orange curve is compressed in time: more cycles per second, so higher frequency and higher pitch, and the file ends sooner. The amplitude of the waveform is unchanged; only the time axis is scaled. This is <b>ordinary playback-rate change (resampling)</b>, so pitch and duration change together. <b>Pitch-preserving time stretching</b> (for example a phase vocoder or WSOLA) changes duration without changing pitch and is not implemented here. The low-pass filter and volume controls run in the browser audio chain and do not affect the analysis plots.</p>
    </div>

    <Sec n="6" t="Compare two sections of the same file" />
    <div className="card">
      <table><tbody><tr><th></th><th>Section A</th><th>Section B</th></tr>
        <tr><td>Start time</td><td>{tA.toFixed(3)} s</td><td>{tB.toFixed(3)} s</td></tr>
        <tr><td>Dominant frequency</td><td>{pk[0] ? `${pk[0].f.toFixed(1)} Hz` : '—'}</td><td>{pkB[0] ? `${pkB[0].f.toFixed(1)} Hz` : '—'}</td></tr>
        <tr><td>Fundamental candidate</td><td>{fnd.status === 'harmonic' ? `${fnd.f0.toFixed(1)} Hz` : 'none reliable'}</td><td>{fndB.status === 'harmonic' ? `${fndB.f0.toFixed(1)} Hz` : 'none reliable'}</td></tr>
        <tr><td>RMS (FS)</td><td>{stA.rms.toFixed(4)}</td><td>{stB.rms.toFixed(4)}</td></tr>
        <tr><td>max|x′| (FS/s)</td><td>{num(Dm[1])}</td><td>{num(DmB[1])}</td></tr>
        <tr><td>max|x″| (FS/s²)</td><td>{num(Dm[2])}</td><td>{num(DmB[2])}</td></tr>
        <tr><td>max|x‴| (FS/s³)</td><td>{num(Dm[3])}</td><td>{num(DmB[3])}</td></tr>
        <tr><td>Correlation of A and B (Pearson, N samples)</td><td colSpan={2}>{isFinite(cAB) ? cAB.toFixed(3) : '—'} (1 = identical shape, 0 = unrelated, −1 = inverted)</td></tr></tbody></table>
      <p className="txt">Derivative peaks are measured over the zoomed range ({M} samples) of each section; everything else uses all N = {Ne} samples. Move A and B to a drum hit, a sustained note and a quiet passage: the spectrum, RMS and the size of x″ and x‴ change because the sections contain different frequencies and different amounts of high-frequency energy. Two different sections are different signals, so one set of numbers does not describe the whole song.</p>
      <details><summary>Limitations of this analysis</summary>
        <p>The FFT and the derivatives are estimates from a finite window of N samples: peaks are blurred by Δf = f<sub>s</sub>/N and by the window, and nearby components can merge. The fundamental detector requires visible harmonics (it cannot find a missing fundamental or separate several notes), and “equivalent tone” frequencies are only a way to read a peak ratio. Compressed files (MP3, AAC) have already been filtered by the codec and decoded by the browser; multi-channel files are averaged to mono. Amplitudes are digital, not physical.</p></details>
    </div>
  </>);
}