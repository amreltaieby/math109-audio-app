'use client';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AudioAnalyzer } from './analyzer';

const TAU = 2 * Math.PI;
const COLORS = ['#5ec8ff', '#ffb454', '#7ee787', '#ff7b9c'];
const maxAbs = (a) => { let m = 0; for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > m) m = v; } return m; };
const fmt = (v) => {
  if (Math.abs(v) < 1e-6) v = 0;
  return ((v < 0 ? '−' : '+') + Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 3, minimumFractionDigits: 3 })).padStart(19);
};
const g4 = (v) => v.toPrecision(4);

/* ---------- exact (analytic) waveforms and derivatives ---------- */
// sine: y = A sin(ωt); k-th derivative = A·ω^k · [sin, cos, −sin, −cos](ωt)
const sineD = (t, f, A, o) => { const w = TAU * f, a = w * t; return A * w ** o * [Math.sin(a), Math.cos(a), -Math.sin(a), -Math.cos(a)][o]; };
// ideal square wave A·sgn(sin ωt) (value 0 exactly at the jumps)
const idealSq = (t, f, A) => { const s = Math.sin(TAU * f * t); return A * (s > 1e-9 ? 1 : s < -1e-9 ? -1 : 0); };
// Fourier partial sum with K odd harmonics n = 1,3,…,2K−1 and its exact derivatives
//   y_K   = (4A/π)        Σ sin(nωt)/n
//   y_K′  = (4Aω/π)       Σ cos(nωt)
//   y_K″  = −(4Aω²/π)     Σ n·sin(nωt)
//   y_K‴  = −(4Aω³/π)     Σ n²·cos(nωt)
const fourier = (t, f, A, K, o) => {
  const w = TAU * f; let s = 0;
  for (let k = 1; k <= K; k++) {
    const n = 2 * k - 1, a = n * w * t;
    s += o === 0 ? Math.sin(a) / n : o === 1 ? Math.cos(a) : o === 2 ? -n * Math.sin(a) : -n * n * Math.cos(a);
  }
  return ((4 * A) / Math.PI) * (o === 0 ? 1 : w ** o) * s;
};

/* ---------- catches runtime errors so the page never goes blank ---------- */
class Boundary extends React.Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  render() {
    if (this.state.err) return (<div className="card"><div className="lbl">Something went wrong on this page</div>
      <div className="eq" style={{ marginBottom: 10 }}>{String(this.state.err.message || this.state.err)}</div>
      <button className="act" onClick={() => this.setState({ err: null })}>Try again</button></div>);
    return this.props.children;
  }
}

/* ---------- plotting ---------- */
function Plot({ series, title, h = 130, scale, win, dots, arrows, ci = 0, range }) {
  const r = useRef();
  const m = useMemo(() => scale || Math.max(1e-12, ...series.map((s) => maxAbs(s.d))), [series, scale]);
  useEffect(() => {
    const c = r.current, x = c.getContext('2d');
    const w = (c.width = c.clientWidth * 2), H = (c.height = h * 2);
    const X = (t) => (t / win) * w, Y = (v) => H / 2 - (v / m) * H * 0.42;
    x.clearRect(0, 0, w, H);
    x.strokeStyle = '#1f2538'; x.lineWidth = 1;
    for (let i = 1; i < 8; i++) { x.beginPath(); x.moveTo((i / 8) * w, 0); x.lineTo((i / 8) * w, H); x.stroke(); }
    x.strokeStyle = '#34405f'; x.beginPath(); x.moveTo(0, H / 2); x.lineTo(w, H / 2); x.stroke();
    series.forEach((s) => {
      x.strokeStyle = s.c; x.lineWidth = s.lw || 3; x.setLineDash(s.dash || []);
      if (!s.dash) { x.shadowColor = s.c; x.shadowBlur = 10; }
      x.beginPath();
      const n = s.d.length;
      for (let i = 0; i < n; i++) { const px = (i / (n - 1)) * w, py = Y(s.d[i]); i ? x.lineTo(px, py) : x.moveTo(px, py); }
      x.stroke(); x.shadowBlur = 0; x.setLineDash([]);
    });
    if (arrows && arrows.length) { // symbolic impulse glyphs: height is NOT a value
      const big = H * 0.34, sp = arrows.length > 1 ? X(arrows[1].t) - X(arrows[0].t) : w / 4, gap = Math.max(8, Math.min(24, sp * 0.15));
      const arrow = (px, len, col) => {
        const y1 = H / 2 - len, d = len > 0 ? 1 : -1;
        x.strokeStyle = col; x.fillStyle = col; x.lineWidth = 3;
        x.beginPath(); x.moveTo(px, H / 2); x.lineTo(px, y1 + d * 12); x.stroke();
        x.beginPath(); x.moveTo(px, y1); x.lineTo(px - 7, y1 + d * 16); x.lineTo(px + 7, y1 + d * 16); x.closePath(); x.fill();
      };
      arrows.forEach((a) => {
        const px = X(a.t), s = a.w > 0 ? 1 : -1, col = a.hot ? '#ffffff' : COLORS[ci];
        if (a.k === 0) arrow(px, s * big, col);
        if (a.k === 1) { arrow(px - gap, s * big * 0.8, col); arrow(px + gap, -s * big * 0.8, col); }
        if (a.k === 2) { arrow(px - gap * 1.7, s * big * 0.55, col); arrow(px, -s * big * 0.9, col); arrow(px + gap * 1.7, s * big * 0.55, col); }
        if (sp > 110) {
          x.fillStyle = col; x.font = '22px Consolas,monospace'; x.textAlign = 'center';
          x.fillText(`${s > 0 ? '+' : '−'}2A·δ${['', '′', '″'][a.k]}`, px, s > 0 ? H / 2 - big - 10 : H / 2 + big + 26);
        }
      });
    }
    (dots || []).forEach((d, i) => {
      if (i === 0) { x.strokeStyle = '#ffffff77'; x.lineWidth = 1.5; x.setLineDash([6, 6]); x.beginPath(); x.moveTo(X(d.t), 0); x.lineTo(X(d.t), H); x.stroke(); x.setLineDash([]); }
      x.beginPath(); x.arc(X(d.t), Y(Math.max(-m * 1.2, Math.min(m * 1.2, d.y))), d.ref ? 6 : 9, 0, TAU);
      x.fillStyle = d.ref ? '#8b93ab' : '#ffffff'; x.fill(); x.lineWidth = 3; x.strokeStyle = d.ref ? '#ffffff' : d.c; x.stroke();
    });
  }, [series, h, m, win, dots, arrows, ci]);
  return (<div className="card"><div className="lbl"><span className="dot" style={{ background: COLORS[ci], color: COLORS[ci] }} />{title}{range ? ` · y-range ±${m.toExponential(2)}` : ''}</div><canvas ref={r} style={{ width: '100%', height: h }} /></div>);
}

const tx = { margin: '8px 0', color: '#c4c9d9', fontSize: '.9rem', lineHeight: 1.6 };
const Tiles = ({ items }) => (<div className="ftiles">{items.map((f, i) => (
  <div key={i} className="ftile" style={{ '--c': COLORS[i] }}><div className="k">{f.k}</div><div className="sym">{f.sym}</div><div className="num">{f.num}</div></div>))}</div>);

/* ---------- Mode 1: synthesizer ---------- */
function Synth() {
  const [type, setType] = useState('sine'), [freq, setFreq] = useState(440), [ft, setFt] = useState('440'), [amp, setAmp] = useState(0.5), [K, setK] = useState(5);
  const [on, setOn] = useState(false), [tLive, setTLive] = useState(null);
  const [manual, setManual] = useState(false), [ph, setPh] = useState(0.25);
  const a = useRef({}), live = useRef(), t0 = useRef(0), last = useRef(0), P = useRef({});
  P.current = { freq };

  const setF = (v) => { v = Math.min(5000, Math.max(20, Math.round(v))); setFreq(v); setFt(String(v)); };
  const onHz = (e) => { setFt(e.target.value); const n = +e.target.value; if (n >= 20 && n <= 5000) setFreq(Math.round(n)); };

  const start = () => {
    const ctx = a.current.ctx || new AudioContext(); ctx.resume();
    const osc = ctx.createOscillator(), g = ctx.createGain(), an = ctx.createAnalyser();
    an.fftSize = 2048; osc.type = type; osc.frequency.value = freq; g.gain.value = amp;
    osc.connect(g); g.connect(an); an.connect(ctx.destination); osc.start();
    a.current = { ctx, osc, g, an }; t0.current = ctx.currentTime; setOn(true);
  };
  const stop = () => { try { a.current.osc?.stop(); } catch {} a.current.osc = null; setOn(false); };

  useEffect(() => {
    const { osc, g, ctx } = a.current;
    if (!osc) return;
    osc.type = type; osc.frequency.setTargetAtTime(freq, ctx.currentTime, 0.01); g.gain.setTargetAtTime(amp, ctx.currentTime, 0.01);
  }, [type, freq, amp]);

  useEffect(() => {
    let id; const buf = new Float32Array(2048);
    const loop = () => {
      const { an, ctx, osc } = a.current, c = live.current;
      if (c) {
        const w = (c.width = c.clientWidth * 2), H = (c.height = 300), x = c.getContext('2d');
        x.strokeStyle = '#1f2538'; x.lineWidth = 1;
        for (let i = 1; i < 8; i++) { x.beginPath(); x.moveTo((i / 8) * w, 0); x.lineTo((i / 8) * w, H); x.stroke(); }
        x.strokeStyle = '#34405f'; x.beginPath(); x.moveTo(0, H / 2); x.lineTo(w, H / 2); x.stroke();
        x.strokeStyle = '#5ec8ff'; x.lineWidth = 3; x.shadowColor = '#5ec8ff'; x.shadowBlur = 12; x.beginPath();
        if (osc) {
          an.getFloatTimeDomainData(buf);
          let s = 0; while (s < 900 && !(buf[s] <= 0 && buf[s + 1] > 0)) s++;
          for (let i = 0; i < 1000; i++) { const px = (i / 999) * w, py = H / 2 - buf[s + i] * H * 0.45; i ? x.lineTo(px, py) : x.moveTo(px, py); }
        } else { x.moveTo(0, H / 2); x.lineTo(w, H / 2); }
        x.stroke(); x.shadowBlur = 0;
      }
      if (osc) {
        const now = performance.now();
        if (now - last.current > 200) { last.current = now; setTLive((ctx.currentTime - t0.current) % (1 / P.current.freq)); }
      }
      id = requestAnimationFrame(loop);
    };
    loop(); return () => { cancelAnimationFrame(id); try { a.current.osc?.stop(); } catch {} };
  }, []);

  const sq = type === 'square', T = 1 / freq, w = TAU * freq, win = Math.max(0.01, 2 / freq);
  const arrays = useMemo(() => {
    const N = 1500, dt = win / N, ar = [0, 1, 2, 3].map(() => new Float64Array(N)), id = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const t = i * dt;
      for (let o = 0; o < 4; o++) ar[o][i] = sq ? fourier(t, freq, amp, K, o) : sineD(t, freq, amp, o);
      id[i] = idealSq(t, freq, amp);
    }
    return { ar, id };
  }, [sq, freq, amp, K, win]);
  const jumps = useMemo(() => { const o = []; if (sq) for (let j = 0; j * T / 2 < win; j++) o.push({ t: (j * T) / 2, w: j % 2 === 0 ? 2 * amp : -2 * amp }); return o; }, [sq, T, win, amp]);

  const tRaw = manual ? ph * T : tLive, tn = tRaw == null ? null : tRaw % T;   // the marked instant, within one period
  const cur = tn == null ? null : [0, 1, 2, 3].map((o) => (sq ? fourier(tn, freq, amp, K, o) : sineD(tn, freq, amp, o)));
  const curIdeal = tn == null || !sq ? null : idealSq(tn, freq, amp);
  const q = tn == null ? 0 : tn / (T / 2), atJump = sq && tn != null && Math.abs(q - Math.round(q)) < 0.001;
  const gib = sq && amp > 0 ? maxAbs(arrays.ar[0]) / amp : 0, hiF = (2 * K - 1) * freq, c1 = (4 * amp) / Math.PI;

  const names = ['y(t)', 'y′(t)', 'y″(t)', 'y‴(t)'];
  const sineTiles = [
    { k: 'Wave', sym: 'y(t) = A · sin(ωt)', num: <>= <b>{amp.toFixed(2)}</b> · sin(<b>{w.toFixed(1)}</b> t)</> },
    { k: 'Derivative 1', sym: 'y′(t) = A·ω · cos(ωt)', num: <>= <b>{g4(amp * w)}</b> · cos({w.toFixed(1)} t)</> },
    { k: 'Derivative 2', sym: 'y″(t) = −A·ω² · sin(ωt)', num: <>= −<b>{g4(amp * w ** 2)}</b> · sin({w.toFixed(1)} t)</> },
    { k: 'Derivative 3', sym: 'y‴(t) = −A·ω³ · cos(ωt)', num: <>= −<b>{g4(amp * w ** 3)}</b> · cos({w.toFixed(1)} t)</> },
  ];
  const idealTiles = [
    { k: 'Ideal wave', sym: 'y(t) = A · sgn( sin ωt )', num: <>= ±<b>{amp.toFixed(2)}</b>; it jumps by ±2A = ±<b>{g4(2 * amp)}</b> at every t = k·T/2 (T/2 = {(500 / freq).toFixed(3)} ms)</> },
    { k: 'Ideal derivative 1', sym: 'y′(t) = 2A · Σₖ [ δ(t − kT) − δ(t − kT − T/2) ]', num: <>Zero between the jumps. At each jump an impulse of <b>area</b> ±2A = ±<b>{g4(2 * amp)}</b> (+ at rising edges, − at falling edges). δ is a distribution, not a function with a finite height.</> },
    { k: 'Ideal derivative 2', sym: 'y″(t) = 2A · Σₖ [ δ′(t − kT) − δ′(t − kT − T/2) ]', num: <>The derivative of the impulses: doublets δ′, defined by ∫ δ′(t−t₀) φ(t) dt = −φ′(t₀). Not an ordinary spike.</> },
    { k: 'Ideal derivative 3', sym: 'y‴(t) = 2A · Σₖ [ δ″(t − kT) − δ″(t − kT − T/2) ]', num: <>Defined by ∫ δ″(t−t₀) φ(t) dt = φ″(t₀). Again a distribution, not a function with values.</> },
  ];
  const fourTiles = [
    { k: `Fourier approximation, K = ${K}`, sym: <>y<sub>K</sub>(t) = (4A/π) Σ<sub>k=1</sub><sup>K</sup> sin((2k−1)ωt)/(2k−1)</>, num: <>4A/π = <b>{g4(c1)}</b>; odd harmonics up to (2K−1)·f = <b>{hiF.toLocaleString('en-US')} Hz</b></> },
    { k: 'Derivative 1 (analytic)', sym: <>y<sub>K</sub>′(t) = (4Aω/π) Σ cos((2k−1)ωt)</>, num: <>4Aω/π = <b>{g4(c1 * w)}</b>. Equivalent closed form (2Aω/π)·sin(2Kωt)/sin(ωt); its peak at a jump is 4AωK/π = <b>{g4(c1 * w * K)}</b></> },
    { k: 'Derivative 2 (analytic)', sym: <>y<sub>K</sub>″(t) = −(4Aω²/π) Σ (2k−1) sin((2k−1)ωt)</>, num: <>4Aω²/π = <b>{g4(c1 * w ** 2)}</b>; harmonic n is multiplied by n</> },
    { k: 'Derivative 3 (analytic)', sym: <>y<sub>K</sub>‴(t) = −(4Aω³/π) Σ (2k−1)² cos((2k−1)ωt)</>, num: <>4Aω³/π = <b>{g4(c1 * w ** 3)}</b>; harmonic n is multiplied by n²</> },
  ];
  const series = (j) => (sq && j === 0 ? [{ d: arrays.id, c: '#8b93ab', dash: [10, 8], lw: 2 }, { d: arrays.ar[0], c: COLORS[0] }] : [{ d: arrays.ar[j], c: COLORS[j] }]);
  const dotsFor = (j) => (tn == null ? [] : [{ t: tn, y: cur[j], c: COLORS[j] }, ...(sq && j === 0 ? [{ t: tn, y: curIdeal, c: '#8b93ab', ref: true }] : [])]);
  const arrowsFor = (j) => (sq && j > 0 ? jumps.map((p) => ({ ...p, k: j - 1, hot: atJump && tn != null && Math.abs(p.t - tn) < 0.001 * T })) : null);
  const titles = sq
    ? ['y(t): ideal square wave (dashed grey) vs Fourier approximation (colour)', 'y′(t): Fourier approximation (curve); ideal = impulses, arrow label = area ±2A', 'y″(t): Fourier approximation (curve); ideal = doublets δ′ (symbolic)', 'y‴(t): Fourier approximation (curve); ideal = δ″ (symbolic)']
    : names.map((n) => `${n} — first ${(win * 1000).toFixed(0)} ms`);

  return (<>
    <div className="card">
      <div className="row">
        <label>Waveform<select value={type} onChange={(e) => setType(e.target.value)}>{['sine', 'square'].map((k) => <option key={k}>{k}</option>)}</select></label>
        <label>Frequency
          <div className="hzbox">
            <input type="range" min="100" max="1000" value={Math.min(1000, Math.max(100, freq))} onChange={(e) => setF(+e.target.value)} />
            <input className="hz" type="number" min="20" max="5000" value={ft} onChange={onHz} onBlur={() => setFt(String(freq))} /> <b>Hz</b>
            <button className="chip" onClick={() => setF(440)}>440 Hz</button>
          </div>
        </label>
        <label>Amplitude: <b>{amp.toFixed(2)}</b><input type="range" min="0" max="1" step="0.01" value={amp} onChange={(e) => setAmp(+e.target.value)} /></label>
        {sq && <label>Fourier harmonics K: <b>{K}</b> (odd harmonics 1…{2 * K - 1})<input type="range" min="1" max="50" value={K} onChange={(e) => setK(+e.target.value)} /></label>}
        {on ? <button className="act stop" onClick={stop}>■ Stop</button> : <button className="act" onClick={start}>▶ Play</button>}
      </div>
      <div className="lbl"><span className="dot" style={{ background: COLORS[0], color: COLORS[0] }} />Live waveform (from the audio output{sq ? '; the browser’s built-in band-limited square oscillator' : ''})</div>
      <canvas ref={live} style={{ width: '100%', height: 150 }} />
    </div>

    <div className="card">
      <div className="lbl">{sq ? 'Ideal mathematical model' : 'Formulas'} — A = {amp.toFixed(2)}, f = {freq} Hz, ω = 2πf = {w.toFixed(1)} rad/s, T = 1/f = {(1000 / freq).toFixed(3)} ms</div>
      <Tiles items={sq ? idealTiles : sineTiles} />
      {sq && <>
        <div className="lbl" style={{ marginTop: 16 }}>Finite Fourier approximation with K = {K} harmonic term{K > 1 ? 's' : ''} (a different, smooth function: its derivatives are ordinary finite functions)</div>
        <Tiles items={fourTiles} />
      </>}
    </div>

    <div className="card">
      <div className="lbl">Values at the marked instant — {sq ? `Fourier approximation K = ${K}, exact analytic derivatives` : 'exact analytic values'} · shown as the white dot on every graph below</div>
      <div className="stats">
        {['t (ms)', ...names].map((n, i) => (
          <div key={i} className="stat" style={{ '--c': i === 0 ? '#aab6ff' : COLORS[i - 1] }}>
            <div className="k">{n}{sq && i ? ' (Fourier)' : ''}</div>
            <div className="v">{tn == null ? '—' : i === 0 ? (tn * 1000).toFixed(3).padStart(10) : fmt(cur[i - 1])}</div>
          </div>
        ))}
      </div>
      {sq && tn != null && <div className="muted" style={{ marginTop: 8 }}>Ideal model at this instant: {atJump
        ? <>this is a <b>jump</b>: y is discontinuous (sgn(0) = 0 by convention) and y′, y″, y‴ contain {Math.round(q) % 2 === 0 ? '+' : '−'}2A·δ, δ′, δ″ here (they have no numerical value).</>
        : <>y = <b>{curIdeal > 0 ? '+' : '−'}{amp.toFixed(2)}</b>, and y′ = y″ = y‴ = <b>0</b> exactly (between jumps).</>}</div>}
      <div className="row" style={{ marginTop: 12, marginBottom: 4 }}>
        <label style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><input type="checkbox" checked={manual} onChange={(e) => setManual(e.target.checked)} />Manual: freeze time and move the point through one period</label>
        {manual && <label>Position in period: <b>{(ph * 100).toFixed(1)} %</b> ({((ph * 1000) / freq).toFixed(3)} ms)<input type="range" min="0" max="1" step="0.001" value={ph} onChange={(e) => setPh(+e.target.value)} /></label>}
      </div>
      <div className="muted">{manual ? 'The white dot follows the slider on all four graphs.' : 'While playing, the dot jumps to the current moment within the period 5 times per second (the wave repeats ' + freq + ' times per second, too fast to follow). Tick Manual to place it yourself.'}{sq ? ' For the square wave try 0 % and 50 % (the jumps).' : ''}</div>
    </div>

    <div className="grid">{[0, 1, 2, 3].map((j) => <Plot key={j} ci={j} series={series(j)} win={win} scale={j === 0 ? 1.25 : undefined} range={j > 0} dots={dotsFor(j)} arrows={arrowsFor(j)} title={titles[j]} />)}</div>

    {sq && <div className="card">
      <div className="lbl">How to read the square-wave graphs: ideal model versus Fourier approximation</div>
      <p style={tx}><b>Ideal square wave.</b> y(t) = A·sgn(sin ωt) is constant between jumps of height ±2A at t = k·T/2. Between the jumps its derivative is exactly 0. At a jump the ordinary derivative does not exist; in the theory of distributions the derivative of a step of height h at t₀ is h·δ(t − t₀). Therefore y′ is an alternating train of impulses of weight +2A (rising edges) and −2A (falling edges).</p>
      <p style={tx}><b>Impulses are not tall spikes.</b> δ has no finite height. It is defined by what it does inside an integral, ∫ δ(t−t₀) φ(t) dt = φ(t₀), and has area 1. The arrows in the y′ graph have an arbitrary drawn height; the number beside them (±2A = ±{g4(2 * amp)}) is the <i>area</i>.</p>
      <p style={tx}><b>y″ and y‴.</b> Differentiating again gives δ′ and δ″, the derivatives of the impulse. They are defined by ∫ δ′(t−t₀) φ(t) dt = −φ′(t₀) and ∫ δ″(t−t₀) φ(t) dt = φ″(t₀). They are <b>not</b> taller vertical spikes. The glyphs drawn for them (a +/− pair of arrows for δ′, a +/−/+ triple for δ″) are only symbols.</p>
      <p style={tx}><b>Fourier approximation.</b> y<sub>K</sub> keeps only the first K odd harmonics, so it is smooth and its derivatives are ordinary finite functions, calculated here analytically term by term (each differentiation multiplies harmonic n by nω). As K grows, the peaks of y<sub>K</sub>′ become taller (4AωK/π) and narrower while their area stays ≈ 2A, so they approach the ideal impulse only in the sense of distributions, not pointwise. y<sub>K</sub>″ and y<sub>K</sub>‴ have no finite limiting function.</p>
      <p style={tx}><b>Gibbs overshoot.</b> Near each jump y<sub>K</sub> overshoots: for your K the maximum is <b>{gib.toFixed(4)}·A</b>; as K → ∞ it tends to about 1.179·A (≈ 9 % of the jump 2A) and does not disappear.{hiF > 22050 ? ' The highest harmonic exceeds 22,050 Hz, so this sum is a purely mathematical object; a 44.1 kHz digital signal could not contain those terms.' : ''}</p>
      <p style={tx}><b>Audio.</b> Playback uses the browser’s built-in band-limited square oscillator. It is neither the ideal wave nor this K-term sum.</p>
    </div>}
  </>);
}

export default function Page() {
  const [mode, setMode] = useState('synth');
  return (
    <div className="wrap">
      <div className="hero">
        <h1>Sound, Derivatives &amp; Fourier</h1>
        <p>Math 109 — how calculus describes and analyses audio signals</p>
      </div>
      <div className="tabs">
        <button className={mode === 'synth' ? 'on' : ''} onClick={() => setMode('synth')}>🎹 Synthesizer mode</button>
        <button className={mode === 'audio' ? 'on' : ''} onClick={() => setMode('audio')}>🎧 Audio file analysis</button>
      </div>
      <Boundary key={mode}>{mode === 'synth' ? <Synth /> : <AudioAnalyzer />}</Boundary>
    </div>
  );
}