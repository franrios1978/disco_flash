/**
 * hardgroove-techno.js — Tema Hardgroove generado 100 % con Web Audio API (sin samples).
 *
 * Duración: 140 compases a 140 BPM = 240 s (4:00) + cola de delay/reverb de 5 s.
 * Tonalidad: Re menor (Dm · Dm · Bb · C), armonía mínima: manda el groove.
 * Sonido: kick duro y saturado, claps y snares, hi-hats con swing fuerte, congas, toms y rim
 *         sincopados, bajo rodante en semicorcheas, riff ácido monofónico y un pad oscuro de apoyo.
 *
 * USO BÁSICO (tiempo real) — misma API que dub-techno.js y detroit-techno.js:
 *   import { HardgrooveTechno } from './hardgroove-techno.js';
 *   const track = new HardgrooveTechno({ volume: 0.8, onEnded: (completed) => {} });
 *   await track.start();      // debe llamarse desde un gesto del usuario (click)
 *   track.pause(); track.resume();
 *   track.stop();
 *   track.position;           // segundos transcurridos
 *   track.currentSection;     // nombre de la sección actual ('Intro', 'Groove'...)
 *   track.analyser;           // AnalyserNode para visualizadores
 *   track.setVolume(0.5);
 *
 * USO CON TU PROPIO AudioContext / DESTINO (p. ej. dentro de una app mayor):
 *   new HardgrooveTechno({ context: miCtx, destination: miNodoGain });
 *
 * EXPORTAR A WAV (render offline, más rápido que el tiempo real):
 *   const buffer = await HardgrooveTechno.renderToBuffer();
 *   const blob = audioBufferToWav(buffer);
 *
 * Es determinista: misma `seed` => mismo resultado (las variaciones "humanas" usan un PRNG).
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
  bpm: 140,
  seed: 1999,
  volume: 0.8,
  swing: 0.18, // retraso de las semicorcheas impares (fracción de semicorchea): el "groove"
  tailSeconds: 5, // cola tras el último compás (delay + reverb)
  lookahead: 0.6, // segundos que se programan por adelantado
  tickMs: 250, // frecuencia del scheduler
};

const STEPS_PER_BAR = 16; // semicorcheas

// Progresión de 4 compases. `root` es la nota del bajo; `chord`, el voicing del pad.
const PROGRESSION = [
  { root: 38, chord: [50, 53, 57] }, // Dm
  { root: 38, chord: [50, 53, 57] }, // Dm
  { root: 34, chord: [46, 50, 53] }, // Bb
  { root: 36, chord: [48, 52, 55] }, // C
];

// Riff monofónico: [paso, semitonos sobre la tónica del compás, duración en pasos]
const RIFF = [
  [
    [0, 0, 1],
    [3, 0, 1],
    [6, 3, 1],
    [10, 0, 1],
    [12, 7, 1],
    [14, 5, 1],
  ],
  [
    [0, 0, 1],
    [3, 0, 1],
    [6, 3, 1],
    [10, 0, 1],
    [12, 10, 1],
    [15, 7, 1],
  ],
  [
    [0, 0, 1],
    [3, 0, 1],
    [6, 7, 1],
    [10, 0, 1],
    [12, 4, 1],
    [14, 7, 1],
  ],
  [
    [0, 0, 1],
    [3, 0, 1],
    [6, 7, 1],
    [10, 0, 1],
    [12, 4, 1],
    [15, 7, 1],
  ],
];

// Congas: [alta, baja] por paso, según compás par/impar
const CONGA_EVEN = { 3: 430, 6: 300, 10: 430, 13: 300 };
const CONGA_ODD = { 3: 430, 7: 300, 9: 430, 14: 300 };

// Toms: afinación por paso
const TOMS = { 9: 175, 11: 147, 13: 123, 15: 110 };

// Frecuencias del oscilador metálico del hi-hat abierto
const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];

// Arreglo. layers: capas activas; cutoff: apertura del filtro del riff (inicio→fin de la sección);
// delay/fb: envío y feedback del delay; tex: nivel de la textura; riser: barrido de ruido
// en los 2 últimos compases; fill: redoble de snare en el último compás; crash: platillo al entrar.
const SECTIONS = [
  {
    name: "Intro",
    bars: 8,
    layers: ["kick", "hat", "texture"],
    cutoff: [900, 1200],
    delay: 0.1,
    fb: 0.3,
    tex: 0.07,
  },
  {
    name: "Build",
    bars: 8,
    layers: ["kick", "hat", "openhat", "perc", "bass", "texture"],
    cutoff: [1000, 1500],
    delay: 0.15,
    fb: 0.32,
    tex: 0.06,
    riser: true,
  },
  {
    name: "Groove",
    bars: 16,
    layers: ["kick", "clap", "hat", "openhat", "perc", "rim", "bass"],
    cutoff: [1200, 1800],
    delay: 0.18,
    fb: 0.34,
    tex: 0.04,
    fill: true,
  },
  {
    name: "Riff",
    bars: 16,
    layers: ["kick", "clap", "hat", "openhat", "perc", "rim", "tom", "bass", "riff"],
    cutoff: [1400, 2200],
    delay: 0.25,
    fb: 0.38,
    tex: 0.04,
    crash: true,
  },
  {
    name: "Break",
    bars: 8,
    layers: ["perc", "rim", "riff", "pad", "texture"],
    cutoff: [1000, 2800],
    delay: 0.45,
    fb: 0.5,
    tex: 0.1,
    riser: true,
    fill: true,
  },
  {
    name: "Main",
    bars: 24,
    layers: ["kick", "clap", "hat", "openhat", "perc", "rim", "tom", "rollbass", "riff"],
    cutoff: [1800, 2600],
    delay: 0.25,
    fb: 0.38,
    tex: 0.03,
    crash: true,
    fill: true,
  },
  {
    name: "Switch",
    bars: 16,
    layers: ["kick", "clap", "snare", "hat", "openhat", "perc", "tom", "bass", "riff", "pad"],
    cutoff: [2000, 3000],
    delay: 0.3,
    fb: 0.42,
    tex: 0.03,
    riser: true,
  },
  {
    name: "Peak",
    bars: 24,
    layers: [
      "kick",
      "clap",
      "snare",
      "hat",
      "openhat",
      "perc",
      "rim",
      "tom",
      "rollbass",
      "riff",
      "pad",
    ],
    cutoff: [2400, 3600],
    delay: 0.3,
    fb: 0.42,
    tex: 0.03,
    crash: true,
    fill: true,
  },
  {
    name: "Outro 1",
    bars: 12,
    layers: ["kick", "hat", "openhat", "perc", "bass", "texture"],
    cutoff: [1500, 900],
    delay: 0.3,
    fb: 0.45,
    tex: 0.06,
  },
  {
    name: "Outro 2",
    bars: 8,
    layers: ["perc", "rim", "pad", "texture"],
    cutoff: [900, 500],
    delay: 0.5,
    fb: 0.58,
    tex: 0.1,
  },
];

// ───────────────────────────── Motor ─────────────────────────────

export class HardgrooveTechno {
  /**
   * @param {object} [opts]
   * @param {BaseAudioContext} [opts.context]  Contexto propio (si no, se crea al llamar a start()).
   * @param {AudioNode} [opts.destination]     Nodo de salida (por defecto context.destination).
   * @param {number} [opts.bpm=140]  Ojo: cambiar el BPM cambia la duración total.
   * @param {number} [opts.seed=1999]
   * @param {number} [opts.volume=0.8]
   * @param {number} [opts.swing=0.18]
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
    const probe = new HardgrooveTechno({ ...o, context: {} });
    const total = probe.duration + o.tailSeconds;
    const ctx = new OfflineAudioContext(2, Math.ceil(total * sr), sr);
    const eng = new HardgrooveTechno({ ...o, context: ctx });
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
    const lfo = (freq, amount, target) => {
      const o = ctx.createOscillator();
      o.frequency.value = freq;
      const a = g(amount);
      o.connect(a);
      a.connect(target);
      this._persistent.push(o);
      return o;
    };

    // Ruido blanco compartido (2 s)
    const sr = ctx.sampleRate;
    this.noiseBuf = ctx.createBuffer(1, sr * 2, sr);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = this.rng() * 2 - 1;

    // Cadena de salida: mix → HP 30 Hz → compresor → volumen → analizador → destino
    this.mix = g(1);
    const subCut = filt("highpass", 30, 0.7);
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -13;
    this.comp.knee.value = 14;
    this.comp.ratio.value = 4;
    this.comp.attack.value = 0.006;
    this.comp.release.value = 0.15;
    this.out = g(this.opts.volume);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.mix.connect(subCut);
    subCut.connect(this.comp);
    this.comp.connect(this.out);
    this.out.connect(this.analyser);
    this.analyser.connect(this.opts.destination || ctx.destination);

    // Reverb corta y seca (sala pequeña)
    this.reverbIn = g(1);
    const conv = ctx.createConvolver();
    conv.buffer = this._makeImpulse(1.2, 2.8);
    const reverbOut = g(0.35);
    this.reverbIn.connect(conv);
    conv.connect(reverbOut);
    reverbOut.connect(this.mix);

    // Delay estéreo: 3/16 (izq) y 1/8 (der), con LP + HP en el lazo de feedback
    this.delayIn = g(1);
    const delayOut = g(0.8);
    delayOut.connect(this.mix);
    this.delayFb = [];
    [
      [this.beat * 0.75, -0.5],
      [this.beat * 0.5, 0.5],
    ].forEach(([time, pan]) => {
      const d = ctx.createDelay(4);
      d.delayTime.value = time;
      const lp = filt("lowpass", 3500, 0.5);
      const hp = filt("highpass", 250, 0.7);
      const fb = g(0.35);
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

    // Kick: bus con saturación fuerte (kick duro)
    this.kickBus = g(1);
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    const norm = Math.tanh(3.2);
    for (let i = 0; i < 1024; i++) curve[i] = Math.tanh((i / 512 - 1) * 3.2) / norm;
    shaper.curve = curve;
    shaper.oversample = "2x";
    this.kickBus.connect(shaper);
    shaper.connect(this.mix);

    // Resto de percusión
    this.drumBus = g(0.85);
    this.drumBus.connect(this.mix);
    const drumRev = g(0.08);
    this.drumBus.connect(drumRev);
    drumRev.connect(this.reverbIn);
    this.clapRev = g(0.3);
    this.clapRev.connect(this.reverbIn);
    this.percSend = g(0.3);
    this.percSend.connect(this.delayIn);

    // "Sidechain" falso: bajo, riff, pad y textura pasan por aquí
    this.duck = g(1);
    this.duck.connect(this.mix);

    // Bajo (cada nota lleva su propio filtro con envolvente)
    this.bassBus = g(1);
    this.bassBus.connect(this.duck);

    // Riff (cada nota lleva su propio filtro ácido)
    this.riffBus = g(1);
    this.riffBus.connect(this.duck);
    this.riffDelaySend = g(0.2);
    this.riffBus.connect(this.riffDelaySend);
    this.riffDelaySend.connect(this.delayIn);
    const riffRev = g(0.12);
    this.riffBus.connect(riffRev);
    riffRev.connect(this.reverbIn);

    // Pad oscuro con LFO lento sobre el filtro
    this.padFilter = filt("lowpass", 1200, 0.8);
    const padOut = g(0.8);
    this.padFilter.connect(padOut);
    padOut.connect(this.duck);
    const padRev = g(0.3);
    padOut.connect(padRev);
    padRev.connect(this.reverbIn);
    const padLfo = lfo(0.06, 400, this.padFilter.frequency);

    // Textura: ruido en bucle filtrado con barrido lento
    const texSrc = ctx.createBufferSource();
    texSrc.buffer = this.noiseBuf;
    texSrc.loop = true;
    const texBP = filt("bandpass", 1800, 0.7);
    this.texGain = g(0);
    texSrc.connect(texBP);
    texBP.connect(this.texGain);
    this.texGain.connect(this.duck);
    const texRev = g(0.4);
    this.texGain.connect(texRev);
    texRev.connect(this.reverbIn);
    const texLfo = lfo(0.05, 800, texBP.frequency);

    const t0 = this.t0;
    [padLfo, texSrc, texLfo].forEach((n) => n.start(t0));
    this._persistent.push(texSrc);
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
        lp += (this.rng() * 2 - 1 - lp) * 0.55;
        d[i] = lp * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  /** Automatización por secciones (delay, textura, risers, fade final). */
  _setupSong() {
    const { t0, barDur } = this;
    this.sections.forEach((sec) => {
      const a = t0 + sec.startBar * barDur;
      const b = t0 + sec.endBar * barDur;
      this.riffDelaySend.gain.setTargetAtTime(sec.delay, a, 0.2);
      this.delayFb.forEach((fb) => fb.gain.setTargetAtTime(sec.fb, a, 0.2));
      this.texGain.gain.setTargetAtTime(0, a, 0.4);
      if (sec.riser) this._riser(b - 2 * barDur, 2 * barDur);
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
    const ts = st % 2 === 1 ? t + this.opts.swing * this.stepDur : t; // tiempo con swing
    const sec = this.sections[this.barToSection[bar]];
    const L = sec.layers;
    const prog = PROGRESSION[bar % 4];
    const rng = this.rng;
    const inFill = sec.fill && bar === sec.endBar - 1;

    // Platillo al entrar en la sección
    if (sec.crash && bar === sec.startBar && st === 0) this._crash(t);

    // Kick a negras
    if (L.has("kick") && st % 4 === 0) {
      this._kick(t, 0.95);
      this._duckAt(t);
    }

    // Clap en 2 y 4
    if (L.has("clap") && (st === 4 || st === 12)) {
      this._clap(t, 0.5 + rng() * 0.06);
    }

    // Snares fantasma sincopados
    if (L.has("snare") && bar % 2 === 1 && (st === 7 || st === 10 || st === 15)) {
      this._snare(ts, 0.16 + rng() * 0.06);
    }

    // Redoble de snare en el último compás de la sección
    if (inFill && st >= 8) {
      this._snare(ts, 0.2 + (st - 8) * 0.07);
    }

    // Hi-hat cerrado: semicorcheas continuas con acentos y swing
    if (L.has("hat") && !(inFill && st >= 8)) {
      if (st % 4 === 3) this._hat(ts, 0.2 * (0.85 + rng() * 0.3), 0.035);
      else if (st % 4 === 1) this._hat(ts, 0.12 * (0.85 + rng() * 0.3), 0.03);
      else if (st % 4 === 0) this._hat(ts, 0.06, 0.02);
    }

    // Hi-hat abierto en los contratiempos
    if (L.has("openhat") && st % 4 === 2) {
      this._openHat(t, 0.17 * (0.85 + rng() * 0.3));
    }

    // Congas sincopadas (patrón distinto en compases pares e impares)
    if (L.has("perc")) {
      const f = (bar % 2 === 0 ? CONGA_EVEN : CONGA_ODD)[st];
      if (f) this._conga(ts, f, 0.26 + rng() * 0.08);
    }

    // Rim
    if (
      L.has("rim") &&
      ((bar % 2 === 0 && (st === 5 || st === 11)) || (bar % 4 === 3 && st === 15))
    ) {
      this._rim(ts, 0.35 + rng() * 0.1);
    }

    // Toms descendentes
    if (L.has("tom") && TOMS[st]) {
      const ok = st === 15 ? bar % 4 === 3 : bar % 2 === 1;
      if (ok) this._tom(ts, TOMS[st], 0.4 + rng() * 0.08);
    }

    // Bajo rodante en semicorcheas (todo menos las negras) o bajo en contratiempos
    if (L.has("rollbass") && st % 4 !== 0) {
      const oct = st % 4 === 3 ? 12 : 0;
      this._bass(ts, prog.root + oct, this.stepDur * 0.8, 0.5 + rng() * 0.08);
    } else if (L.has("bass") && st % 4 === 2) {
      const up = bar % 2 === 1 && st === 14 ? 12 : 0;
      this._bass(t, prog.root + up, this.stepDur * 1.6, 0.6 + rng() * 0.08);
    }

    // Riff ácido: la apertura del filtro sigue la sección
    if (L.has("riff")) {
      const cut =
        sec.cutoff[0] + (sec.cutoff[1] - sec.cutoff[0]) * ((bar - sec.startBar) / sec.bars);
      for (const [pst, semis, len] of RIFF[bar % 4]) {
        if (pst === st)
          this._riff(ts, prog.root + 24 + semis, len * this.stepDur * 0.9, st === 0 ? 1 : 0.8, cut);
      }
    }

    // Pad: un acorde por compás con solape
    if (L.has("pad") && st === 0) {
      this._pad(t, prog.chord, this.barDur + 0.8);
    }
  }

  _duckAt(t) {
    const p = this.duck.gain;
    p.setValueAtTime(0.5, t);
    p.linearRampToValueAtTime(1, t + 0.14);
  }

  // ─────────── Voces ───────────

  _kick(t, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const e = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(190, t);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.025);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.22);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.001);
    e.gain.exponentialRampToValueAtTime(vel * 0.6, t + 0.07);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(e);
    e.connect(this.kickBus);
    o.start(t);
    o.stop(t + 0.33);
    this._noise(t, 0.008, this.kickBus, { type: "bandpass", freq: 4000, q: 0.8, gain: 0.2 * vel });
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

  /** Clap tipo 909: tres ráfagas rápidas de ruido + cola corta. */
  _clap(t, vel) {
    const opts = { type: "bandpass", freq: 1300, q: 1.4 };
    [0, 0.01, 0.02].forEach((dt) => {
      this._noise(t + dt, 0.011, this.drumBus, { ...opts, gain: vel * 0.9 });
    });
    const tail = this._noise(t + 0.03, 0.14, this.drumBus, { ...opts, gain: vel });
    tail.connect(this.clapRev);
  }

  /** Snare: cuerpo tonal + ruido. */
  _snare(t, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "triangle";
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(165, t + 0.05);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel * 0.55, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
    o.connect(g);
    g.connect(this.drumBus);
    o.start(t);
    o.stop(t + 0.13);
    const tail = this._noise(t, 0.15, this.drumBus, {
      type: "highpass",
      freq: 1800,
      q: 0.7,
      gain: vel * 0.8,
    });
    tail.connect(this.clapRev);
  }

  _hat(t, vel, dur) {
    this._noise(t, dur, this.drumBus, { type: "highpass", freq: 8500, q: 0.7, gain: vel });
  }

  /** Hi-hat abierto metálico: seis osciladores cuadrados inarmónicos. */
  _openHat(t, vel) {
    const ctx = this.ctx;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 10000;
    bp.Q.value = 0.6;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 7000;
    const e = ctx.createGain();
    const dur = 0.16;
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel * 0.5, t + 0.002);
    e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    bp.connect(hp);
    hp.connect(e);
    e.connect(this.drumBus);
    for (const f of METAL) {
      const o = ctx.createOscillator();
      o.type = "square";
      o.frequency.value = f * 2;
      o.connect(bp);
      o.start(t);
      o.stop(t + dur + 0.02);
    }
  }

  _rim(t, vel) {
    const ctx = this.ctx;
    const e = this._noise(t, 0.04, this.drumBus, { type: "bandpass", freq: 2600, q: 6, gain: vel });
    e.connect(this.percSend);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.value = 1700;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel * 0.35, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(g);
    g.connect(this.drumBus);
    o.start(t);
    o.stop(t + 0.07);
  }

  _conga(t, freq, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(freq * 1.4, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.05);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g);
    g.connect(this.drumBus);
    g.connect(this.percSend);
    o.start(t);
    o.stop(t + 0.19);
  }

  _tom(t, freq, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(freq * 1.7, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.07);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    o.connect(g);
    g.connect(this.drumBus);
    g.connect(this.percSend);
    o.start(t);
    o.stop(t + 0.31);
    this._noise(t, 0.012, this.drumBus, { type: "bandpass", freq: 2500, q: 1, gain: vel * 0.25 });
  }

  _crash(t) {
    const e = this._noise(t, 1.4, this.mix, {
      type: "highpass",
      freq: 5000,
      q: 0.7,
      gain: 0.18,
      attack: 0.003,
    });
    e.connect(this.reverbIn);
  }

  /** Barrido de ruido ascendente (transición). */
  _riser(t, dur) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(9000, t + dur);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(0.2, t + dur);
    e.gain.linearRampToValueAtTime(0.0001, t + dur + 0.04);
    src.connect(f);
    f.connect(e);
    e.connect(this.mix);
    e.connect(this.reverbIn);
    src.start(t);
    src.stop(t + dur + 0.1);
  }

  /** Bajo: diente de sierra con filtro resonante que se cierra + sub senoidal. */
  _bass(t, midi, dur, vel) {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.Q.value = 5;
    f.frequency.setValueAtTime(1300, t);
    f.frequency.exponentialRampToValueAtTime(240, t + 0.1);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.004);
    e.gain.setValueAtTime(vel, t + dur);
    e.gain.linearRampToValueAtTime(0.0001, t + dur + 0.05);
    f.connect(e);
    e.connect(this.bassBus);
    const saw = ctx.createOscillator();
    saw.type = "sawtooth";
    saw.frequency.value = midiToHz(midi);
    const sawG = ctx.createGain();
    sawG.gain.value = 0.5;
    saw.connect(sawG);
    sawG.connect(f);
    const sub = ctx.createOscillator();
    sub.type = "sine";
    sub.frequency.value = midiToHz(midi);
    const subG = ctx.createGain();
    subG.gain.value = 0.65;
    sub.connect(subG);
    subG.connect(e);
    [saw, sub].forEach((o) => {
      o.start(t);
      o.stop(t + dur + 0.08);
    });
  }

  /** Riff ácido: sierra + cuadrada, filtro resonante que se cierra en cada nota. */
  _riff(t, midi, dur, vel, cut) {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.Q.value = 7;
    f.frequency.setValueAtTime(cut * 1.6, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(300, cut * 0.25), t + dur + 0.06);
    const e = ctx.createGain();
    const level = vel * 0.16;
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(level, t + 0.004);
    e.gain.setValueAtTime(level, t + dur);
    e.gain.linearRampToValueAtTime(0.0001, t + dur + 0.05);
    f.connect(e);
    e.connect(this.riffBus);
    [
      ["sawtooth", 0, 1],
      ["square", 7, 0.5],
    ].forEach(([type, det, gain]) => {
      const o = ctx.createOscillator();
      const og = ctx.createGain();
      o.type = type;
      o.frequency.value = midiToHz(midi);
      o.detune.value = det;
      og.gain.value = gain;
      o.connect(og);
      og.connect(f);
      o.start(t);
      o.stop(t + dur + 0.1);
    });
  }

  /** Pad oscuro: sierras desafinadas con ataque lento. */
  _pad(t, notes, dur) {
    const ctx = this.ctx;
    const level = 0.018;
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
        e.connect(this.padFilter);
        o.start(t);
        o.stop(t + dur + 0.05);
      }
    }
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
