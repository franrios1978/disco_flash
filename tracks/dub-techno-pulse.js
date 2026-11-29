/**
 * dub-techno-pulse.js — Dub Techno "Pulse": hipnótico, gateado y con phaser, generado con Web Audio API.
 *
 * Duración: 132 compases a 132 BPM = 240 s (4:00) + cola de delay/reverb de 8 s.
 * Tonalidad: Mi menor (Em9 · Em9 · Cmaj7 · Bm7).
 * Carácter: acordes cortados con un gate rítmico 3-3-2 que pasan por un phaser (cadena de filtros
 *           allpass con LFO), clics y cortes de ruido repartidos por el estéreo, hi-hats en
 *           semicorcheas, delays cortos (3/16 y 1/16), hiss de cinta y barridos de ruido lentos.
 *           Rápido, repetitivo y envolvente.
 *
 * USO BÁSICO (tiempo real) — misma API que el resto de temas:
 *   import { DubTechnoPulse } from './dub-techno-pulse.js';
 *   const track = new DubTechnoPulse({ volume: 0.8, onEnded: (completed) => {} });
 *   await track.start();      // debe llamarse desde un gesto del usuario (click)
 *   track.pause(); track.resume();
 *   track.stop();
 *   track.position;           // segundos transcurridos
 *   track.currentSection;     // nombre de la sección actual ('Intro', 'Gate'...)
 *   track.analyser;           // AnalyserNode para visualizadores
 *   track.setVolume(0.5);
 *
 * USO CON TU PROPIO AudioContext / DESTINO:
 *   new DubTechnoPulse({ context: miCtx, destination: miNodoGain });
 *
 * EXPORTAR A WAV (render offline, más rápido que el tiempo real):
 *   const buffer = await DubTechnoPulse.renderToBuffer();
 *   const blob = audioBufferToWav(buffer);
 *
 * Es determinista: misma `seed` => mismo resultado (los clics usan un PRNG).
 * Limitación: no hay seek; para cambiar de punto habría que reiniciar el scheduler.
 */

// ───────────────────────────── Utilidades ─────────────────────────────

const midiToHz = (n) => 440 * 2 ** ((n - 69) / 12);

function mulberry32(seed) {
  let a = seed | 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DEFAULTS = {
  bpm: 132,
  seed: 505,
  volume: 0.8,
  tailSeconds: 8, // cola tras el último compás (delay + reverb)
  lookahead: 0.6, // segundos que se programan por adelantado
  tickMs: 250, // frecuencia del scheduler
};

const STEPS_PER_BAR = 16; // semicorcheas

// Progresión de 4 compases. `root` es la nota del bajo; `chord`, el voicing de los acordes gateados.
const PROGRESSION = [
  { root: 40, chord: [52, 55, 59, 62, 66] }, // Em9
  { root: 40, chord: [52, 55, 59, 62, 66] }, // Em9
  { root: 36, chord: [52, 55, 59, 60] }, // Cmaj7
  { root: 35, chord: [50, 54, 57, 59] }, // Bm7
];

// Patrones del gate: pasos del compás en los que suena el acorde
const GATE = {
  a: [0, 3, 6, 8, 11, 14], // 3-3-2-3-3-2
  b: [0, 2, 3, 6, 8, 10, 11, 14], // más denso
  c: [0, 6, 11], // escaso
};

// Arreglo. layers: capas activas; pat: patrón del gate; cut: apertura base del filtro del acorde
// (inicio→fin de la sección); delay/fb: envío y feedback del delay; sweep: barrido de ruido
// en los 4 últimos compases; clicks: densidad de los clics (0‑1).
const SECTIONS = [
  {
    name: "Intro",
    bars: 8,
    layers: ["kick", "clicks"],
    pat: "c",
    cut: [900, 1300],
    delay: 0.3,
    fb: 0.45,
    clicks: 0.18,
  },
  {
    name: "Gate",
    bars: 16,
    layers: ["kick", "hat", "bass", "stab"],
    pat: "a",
    cut: [1100, 1700],
    delay: 0.4,
    fb: 0.5,
    clicks: 0,
  },
  {
    name: "Click",
    bars: 16,
    layers: ["kick", "hat", "openhat", "bass", "stab", "clicks"],
    pat: "a",
    cut: [1400, 2200],
    delay: 0.45,
    fb: 0.52,
    clicks: 0.28,
  },
  {
    name: "Drift",
    bars: 16,
    layers: ["kick", "hat", "openhat", "bass", "sub", "stab", "pad", "clicks"],
    pat: "b",
    cut: [1600, 2600],
    delay: 0.5,
    fb: 0.55,
    clicks: 0.25,
    sweep: true,
  },
  {
    name: "Break",
    bars: 12,
    layers: ["sub", "stab", "pad", "clicks"],
    pat: "c",
    cut: [1000, 3000],
    delay: 0.7,
    fb: 0.68,
    clicks: 0.3,
    sweep: true,
  },
  {
    name: "Main",
    bars: 32,
    layers: ["kick", "hat", "openhat", "bass", "sub", "stab", "pad", "clicks"],
    pat: "a",
    cut: [2000, 3200],
    delay: 0.45,
    fb: 0.55,
    clicks: 0.25,
  },
  {
    name: "Peak",
    bars: 16,
    layers: ["kick", "hat", "openhat", "bass", "sub", "stab", "pad", "clicks"],
    pat: "b",
    cut: [2600, 3800],
    delay: 0.5,
    fb: 0.58,
    clicks: 0.35,
  },
  {
    name: "Outro 1",
    bars: 8,
    layers: ["kick", "hat", "bass", "stab"],
    pat: "c",
    cut: [2000, 1000],
    delay: 0.55,
    fb: 0.62,
    clicks: 0,
  },
  {
    name: "Outro 2",
    bars: 8,
    layers: ["sub", "stab", "pad", "clicks"],
    pat: "c",
    cut: [1000, 600],
    delay: 0.8,
    fb: 0.74,
    clicks: 0.15,
  },
];

// ───────────────────────────── Motor ─────────────────────────────

export class DubTechnoPulse {
  /**
   * @param {object} [opts]
   * @param {BaseAudioContext} [opts.context]  Contexto propio (si no, se crea al llamar a start()).
   * @param {AudioNode} [opts.destination]     Nodo de salida (por defecto context.destination).
   * @param {number} [opts.bpm=132]  Ojo: cambiar el BPM cambia la duración total.
   * @param {number} [opts.seed=505]
   * @param {number} [opts.volume=0.8]
   * @param {(completed:boolean)=>void} [opts.onEnded]
   */
  constructor(opts = {}) {
    this.opts = { ...DEFAULTS, ...opts };
    this.ctx = opts.context || null;
    this.bpm = this.opts.bpm;
    this.beat = 60 / this.bpm;
    this.stepDur = this.beat / 4;
    this.barDur = this.beat * 4;

    let bar = 0;
    this.sections = SECTIONS.map((s) => {
      const sec = { ...s, layers: new Set(s.layers), startBar: bar };
      bar += s.bars;
      sec.endBar = bar;
      return sec;
    });
    this.totalBars = bar;
    this.totalSteps = this.totalBars * STEPS_PER_BAR;
    this.duration = this.totalBars * this.barDur;
    this.barToSection = [];
    this.sections.forEach((s, i) => {
      for (let b = 0; b < s.bars; b++) this.barToSection.push(i);
    });

    this.playing = false;
    this._timer = null;
    this._persistent = [];
  }

  /** Lista (solo lectura) de secciones con su inicio en segundos. */
  static get arrangement() {
    const beat = 60 / DEFAULTS.bpm;
    let bar = 0;
    return SECTIONS.map((s) => {
      const out = { name: s.name, bars: s.bars, startSeconds: bar * beat * 4 };
      bar += s.bars;
      return out;
    });
  }

  // ─────────── Control en tiempo real ───────────

  async start() {
    if (this.playing) return;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: "playback" });
    }
    if (this.ctx.state === "suspended") await this.ctx.resume();
    this._init(this.ctx.currentTime + 0.03);
    this.playing = true;
    this._timer = setInterval(() => this._tick(), this.opts.tickMs);
    this._tick();
  }

  pause() {
    if (this.playing && this.ctx.state === "running") this.ctx.suspend();
  }

  resume() {
    if (this.playing && this.ctx.state === "suspended") this.ctx.resume();
  }

  get paused() {
    return this.playing && this.ctx.state === "suspended";
  }

  stop() {
    this._end(false);
  }

  setVolume(v) {
    this.opts.volume = v;
    if (this.out && this.ctx) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  get position() {
    if (!this.ctx || !this.playing) return 0;
    return Math.max(0, Math.min(this.duration, this.ctx.currentTime - this.t0));
  }

  get currentSection() {
    return this.sectionAt(this.position);
  }

  get hasKick() {
    const bar = Math.min(this.totalBars - 1, Math.max(0, Math.floor(this.position / this.barDur)));
    return this.sections[this.barToSection[bar]].layers.has("kick");
  }

  sectionAt(seconds) {
    const bar = Math.min(this.totalBars - 1, Math.floor(seconds / this.barDur));
    return this.sections[this.barToSection[Math.max(0, bar)]].name;
  }

  // ─────────── Render offline ───────────

  static async renderToBuffer(opts = {}) {
    const o = { ...DEFAULTS, ...opts };
    const sr = opts.sampleRate || 44100;
    const probe = new DubTechnoPulse({ ...o, context: {} });
    const total = probe.duration + o.tailSeconds;
    const ctx = new OfflineAudioContext(2, Math.ceil(total * sr), sr);
    const eng = new DubTechnoPulse({ ...o, context: ctx });
    eng._init(0);
    for (let s = 0; s < eng.totalSteps; s++) eng._scheduleStep(s);
    return ctx.startRendering();
  }

  // ─────────── Scheduler interno ───────────

  _tick() {
    const now = this.ctx.currentTime;
    const horizon = now + this.opts.lookahead;
    while (this._next < this.totalSteps && this.t0 + this._next * this.stepDur < horizon) {
      this._scheduleStep(this._next++);
    }
    if (now >= this.t0 + this.duration + this.opts.tailSeconds) this._end(true);
  }

  _end(completed) {
    if (!this.playing) return;
    this.playing = false;
    clearInterval(this._timer);
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const out = this.out;
    const nodes = this._persistent;
    out.gain.cancelScheduledValues(t);
    out.gain.setValueAtTime(out.gain.value, t);
    out.gain.linearRampToValueAtTime(0, t + 0.05);
    if (ctx.state === "suspended") ctx.resume();
    setTimeout(() => {
      nodes.forEach((n) => {
        try {
          n.stop();
        } catch {
          /* ya parado */
        }
      });
      try {
        out.disconnect();
      } catch {
        /* noop */
      }
    }, 150);
    if (this.opts.onEnded) this.opts.onEnded(completed);
  }

  // ─────────── Grafo de audio ───────────

  _init(t0) {
    this.t0 = t0;
    this._next = 0;
    this.rng = mulberry32(this.opts.seed);
    this._persistent = [];
    this._buildGraph();
    this._setupSong();
  }

  _buildGraph() {
    const ctx = this.ctx;
    const g = (v = 1) => {
      const n = ctx.createGain();
      n.gain.value = v;
      return n;
    };
    const filt = (type, f, q) => {
      const n = ctx.createBiquadFilter();
      n.type = type;
      n.frequency.value = f;
      if (q != null) n.Q.value = q;
      return n;
    };

    // Ruido blanco compartido (2 s)
    const sr = ctx.sampleRate;
    this.noiseBuf = ctx.createBuffer(1, sr * 2, sr);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = this.rng() * 2 - 1;

    // Cadena de salida: mix → HP 30 Hz → recorte de nivel → compresor → volumen → analizador
    this.mix = g(1);
    const subCut = filt("highpass", 30, 0.7);
    const trim = g(0.8); // margen de nivel
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.knee.value = 16;
    this.comp.ratio.value = 3.5;
    this.comp.attack.value = 0.006;
    this.comp.release.value = 0.16;
    this.out = g(this.opts.volume);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.mix.connect(subCut);
    subCut.connect(trim);
    trim.connect(this.comp);
    this.comp.connect(this.out);
    this.out.connect(this.analyser);
    this.analyser.connect(this.opts.destination || ctx.destination);

    // Reverb tipo plate, brillante y corta
    this.reverbIn = g(1);
    const conv = ctx.createConvolver();
    conv.buffer = this._makeImpulse(1.8, 2.6);
    const reverbOut = g(0.4);
    this.reverbIn.connect(conv);
    conv.connect(reverbOut);
    reverbOut.connect(this.mix);

    // Delay estéreo corto: 3/16 (izq) y 1/16 (der), lazo con LP + HP
    this.delayIn = g(1);
    const delayOut = g(0.8);
    delayOut.connect(this.mix);
    const delayToRev = g(0.2);
    delayOut.connect(delayToRev);
    delayToRev.connect(this.reverbIn);
    this.delayFb = [];
    [
      [this.beat * 0.75, -0.6],
      [this.beat * 0.25, 0.6],
    ].forEach(([time, pan]) => {
      const d = ctx.createDelay(4);
      d.delayTime.value = time;
      const lp = filt("lowpass", 3200, 0.5);
      const hp = filt("highpass", 240, 0.7);
      const fb = g(0.5);
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      this.delayIn.connect(d);
      d.connect(lp);
      lp.connect(hp);
      hp.connect(fb);
      fb.connect(d);
      hp.connect(p);
      p.connect(delayOut);
      this.delayFb.push(fb);
    });

    // Kick con saturación ligera
    this.kickBus = g(1);
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    const norm = Math.tanh(1.6);
    for (let i = 0; i < 1024; i++) curve[i] = Math.tanh((i / 512 - 1) * 1.6) / norm;
    shaper.curve = curve;
    shaper.oversample = "2x";
    this.kickBus.connect(shaper);
    shaper.connect(this.mix);

    // Hi-hats
    this.drumBus = g(0.8);
    this.drumBus.connect(this.mix);
    const drumRev = g(0.1);
    this.drumBus.connect(drumRev);
    drumRev.connect(this.reverbIn);

    // Clics y cortes: cada uno con su panorama; envío al delay
    this.clickBus = g(1);
    this.clickBus.connect(this.mix);
    const clickDelay = g(0.4);
    this.clickBus.connect(clickDelay);
    clickDelay.connect(this.delayIn);

    // "Sidechain" falso
    this.duck = g(1);
    this.duck.connect(this.mix);

    // Bajo y sub
    this.bassBus = g(1);
    this.bassBus.connect(this.duck);

    // Acordes con phaser: 4 filtros allpass en serie con LFO compartido, mezclados con la señal seca
    this.stabBus = g(1);
    const dry = g(0.6);
    const wet = g(0.7);
    this.stabBus.connect(dry);
    dry.connect(this.duck);
    let node = this.stabBus;
    const stages = [];
    for (let i = 0; i < 4; i++) {
      const ap = filt("allpass", 700 + i * 400, 0.8);
      node.connect(ap);
      node = ap;
      stages.push(ap);
    }
    node.connect(wet);
    wet.connect(this.duck);
    const phaseLfo = ctx.createOscillator();
    phaseLfo.frequency.value = 0.17;
    const phaseAmt = g(600);
    phaseLfo.connect(phaseAmt);
    stages.forEach((ap) => phaseAmt.connect(ap.frequency));
    this._persistent.push(phaseLfo);
    this.stabDelaySend = g(0.4);
    this.stabBus.connect(this.stabDelaySend);
    this.stabDelaySend.connect(this.delayIn);
    const stabRev = g(0.2);
    this.stabBus.connect(stabRev);
    stabRev.connect(this.reverbIn);

    // Hiss de cinta constante
    const hissSrc = ctx.createBufferSource();
    hissSrc.buffer = this.noiseBuf;
    hissSrc.loop = true;
    const hissHP = filt("highpass", 5000, 0.7);
    const hissGain = g(0);
    hissSrc.connect(hissHP);
    hissHP.connect(hissGain);
    hissGain.connect(this.mix);
    this._persistent.push(hissSrc);

    const t0 = this.t0;
    [phaseLfo, hissSrc].forEach((n) => n.start(t0));
  }

  _makeImpulse(seconds, decay) {
    const ctx = this.ctx;
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        lp += (this.rng() * 2 - 1 - lp) * 0.5;
        d[i] = lp * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  /** Automatización por secciones (delay, feedback, barridos, fade final). */
  _setupSong() {
    const { t0, barDur } = this;
    this.sections.forEach((sec) => {
      const a = t0 + sec.startBar * barDur;
      const b = t0 + sec.endBar * barDur;
      this.stabDelaySend.gain.setTargetAtTime(sec.delay, a, 0.3);
      this.delayFb.forEach((fb) => fb.gain.setTargetAtTime(sec.fb, a, 0.3));
      if (sec.sweep) this._sweep(b - 4 * barDur, 4 * barDur);
    });
    const end = t0 + this.duration;
    this.out.gain.setValueAtTime(this.opts.volume, end);
    this.out.gain.linearRampToValueAtTime(0, end + this.opts.tailSeconds);
  }

  // ─────────── Programación de eventos ───────────

  _scheduleStep(s) {
    const bar = (s / STEPS_PER_BAR) | 0;
    const st = s % STEPS_PER_BAR;
    const t = this.t0 + s * this.stepDur;
    const sec = this.sections[this.barToSection[bar]];
    const L = sec.layers;
    const prog = PROGRESSION[bar % 4];
    const rng = this.rng;

    // Kick a negras
    if (L.has("kick") && st % 4 === 0) {
      this._kick(t, 0.95);
      this._duckAt(t);
    }

    // Hi-hat cerrado en semicorcheas impares
    if (L.has("hat") && st % 2 === 1) {
      this._hat(t, (st % 4 === 3 ? 0.18 : 0.1) * (0.85 + rng() * 0.3), 0.03);
    }

    // Hi-hat abierto en los contratiempos
    if (L.has("openhat") && st % 4 === 2) {
      this._hat(t, 0.14 * (0.85 + rng() * 0.3), 0.12);
    }

    // Bajo corto en contratiempos
    if (L.has("bass") && st % 4 === 2) {
      this._bass(t, prog.root, this.stepDur * 1.2, 0.55);
    }

    // Sub largo: una nota por compás
    if (L.has("sub") && st === 0) {
      this._bass(t, prog.root, this.barDur * 0.97, 0.45);
    }

    // Acordes con gate rítmico (3-3-2) y filtro que sigue la sección
    if (L.has("stab") && GATE[sec.pat].includes(st)) {
      const cut = sec.cut[0] + (sec.cut[1] - sec.cut[0]) * ((bar - sec.startBar) / sec.bars);
      this._stab(t, prog.chord, st === 0 ? 0.9 : st === 8 ? 0.75 : 0.6, this.stepDur * 0.8, cut);
    }

    // Pad que también pasa por el phaser
    if (L.has("pad") && st === 0) {
      this._pad(t, prog.chord, this.barDur + 1.2);
    }

    // Clics y cortes en pasos que no coinciden con el kick
    if (L.has("clicks") && st % 4 !== 0 && rng() < sec.clicks) {
      this._click(t);
    }
  }

  _duckAt(t) {
    const p = this.duck.gain;
    p.setValueAtTime(0.5, t);
    p.linearRampToValueAtTime(1, t + 0.15);
  }

  // ─────────── Voces ───────────

  _kick(t, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const e = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(52, t + 0.03);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.3);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.002);
    e.gain.exponentialRampToValueAtTime(vel * 0.5, t + 0.09);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
    o.connect(e);
    e.connect(this.kickBus);
    o.start(t);
    o.stop(t + 0.42);
    this._noise(t, 0.01, this.kickBus, { type: "bandpass", freq: 3500, q: 0.8, gain: 0.18 * vel });
  }

  _noise(
    t,
    dur,
    dest,
    { type = "highpass", freq = 7000, q = 0.7, gain = 0.3, attack = 0.001 } = {},
  ) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(gain, t + attack);
    e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(e);
    e.connect(dest);
    src.start(t, this.rng() * 1.5);
    src.stop(t + dur + 0.02);
    return e;
  }

  _hat(t, vel, dur) {
    this._noise(t, dur, this.drumBus, { type: "highpass", freq: 7500, q: 0.7, gain: vel });
  }

  /** Clic: ráfaga muy corta de ruido de banda estrecha, con frecuencia y panorama aleatorios. */
  _click(t) {
    const ctx = this.ctx;
    const pan = ctx.createStereoPanner();
    pan.pan.value = this.rng() * 1.6 - 0.8;
    pan.connect(this.clickBus);
    this._noise(t, 0.012, pan, {
      type: "bandpass",
      freq: 2000 + this.rng() * 7000,
      q: 4,
      gain: 0.12 + this.rng() * 0.08,
    });
  }

  /** Bajo / sub: seno + triángulo filtrado. */
  _bass(t, midi, dur, vel) {
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 240;
    lp.Q.value = 0.7;
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.008);
    e.gain.setValueAtTime(vel, t + dur);
    e.gain.linearRampToValueAtTime(0.0001, t + dur + 0.08);
    lp.connect(e);
    e.connect(this.bassBus);
    [
      ["sine", 1],
      ["triangle", 0.3],
    ].forEach(([type, gain]) => {
      const o = ctx.createOscillator();
      const og = ctx.createGain();
      o.type = type;
      o.frequency.value = midiToHz(midi);
      og.gain.value = gain;
      o.connect(og);
      og.connect(lp);
      o.start(t);
      o.stop(t + dur + 0.1);
    });
  }

  /** Acorde gateado: sierras con filtro que se cierra en cada golpe. */
  _stab(t, notes, vel, len, cut) {
    const ctx = this.ctx;
    const pre = ctx.createGain();
    pre.gain.value = 0.05;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.Q.value = 2;
    f.frequency.setValueAtTime(cut * 1.5, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(300, cut * 0.5), t + len);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.002);
    e.gain.setValueAtTime(vel, t + len * 0.6);
    e.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.05);
    pre.connect(f);
    f.connect(e);
    e.connect(this.stabBus);
    for (const n of notes) {
      for (const d of [-6, 6]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = midiToHz(n);
        o.detune.value = d;
        o.connect(pre);
        o.start(t);
        o.stop(t + len + 0.08);
      }
    }
  }

  _pad(t, notes, dur) {
    const ctx = this.ctx;
    const level = 0.018;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1500;
    lp.Q.value = 0.7;
    lp.connect(this.stabBus);
    for (const n of notes) {
      for (const d of [-9, 9]) {
        const o = ctx.createOscillator();
        const e = ctx.createGain();
        o.type = "sawtooth";
        o.frequency.value = midiToHz(n);
        o.detune.value = d;
        e.gain.setValueAtTime(0.0001, t);
        e.gain.linearRampToValueAtTime(level, t + 0.6);
        e.gain.setValueAtTime(level, t + dur - 0.9);
        e.gain.linearRampToValueAtTime(0.0001, t + dur);
        o.connect(e);
        e.connect(lp);
        o.start(t);
        o.stop(t + dur + 0.05);
      }
    }
  }

  /** Barrido de ruido ascendente, suave y con reverb (transición). */
  _sweep(t, dur) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 0.7;
    f.frequency.setValueAtTime(400, t);
    f.frequency.exponentialRampToValueAtTime(6000, t + dur);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(0.12, t + dur);
    e.gain.linearRampToValueAtTime(0.0001, t + dur + 0.05);
    src.connect(f);
    f.connect(e);
    e.connect(this.mix);
    e.connect(this.reverbIn);
    e.connect(this.delayIn);
    src.start(t);
    src.stop(t + dur + 0.1);
  }
}

// ───────────────────────────── Exportación WAV ─────────────────────────────

/** Convierte un AudioBuffer a un Blob WAV (PCM 16 bits). */
export function audioBufferToWav(buf) {
  const nCh = buf.numberOfChannels;
  const len = buf.length;
  const sr = buf.sampleRate;
  const bytes = 44 + len * nCh * 2;
  const ab = new ArrayBuffer(bytes);
  const v = new DataView(ab);
  const w = (o, s) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  w(0, "RIFF");
  v.setUint32(4, bytes - 8, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, nCh, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * nCh * 2, true);
  v.setUint16(32, nCh * 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, len * nCh * 2, true);
  const chans = [];
  for (let c = 0; c < nCh; c++) chans.push(buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < nCh; c++) {
      const x = Math.max(-1, Math.min(1, chans[c][i]));
      v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([ab], { type: "audio/wav" });
}
