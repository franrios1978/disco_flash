/**
 * dub-techno-3.js — Tema Dub Techno 3 generado 100 % con Web Audio API (sin samples).
 *
 * Duración: 116 compases a 116 BPM = 240 s (4:00) + cola de delay/reverb de 10 s.
 * Tonalidad: La menor (Am9 · Fmaj7 · Dm9 · Em7).
 * Sonido: atmosférico y abisal, pads sostenidos, campanas lejanas, bajo rodante,
 * ecos dotted-eighth, sub drone y percusión escasa.
 *
 * USO BÁSICO (tiempo real):
 *   import { DubTechno3 } from './dub-techno-3.js';
 *   const track = new DubTechno3({ volume: 0.8, onEnded: (completed) => {} });
 *   await track.start();      // debe llamarse desde un gesto del usuario (click)
 *   track.pause(); track.resume();
 *   track.stop();
 *   track.position;           // segundos transcurridos
 *   track.currentSection;     // nombre de la sección actual ('Intro', 'Rising'...)
 *   track.analyser;           // AnalyserNode para visualizadores
 *   track.setVolume(0.5);
 *
 * USO CON TU PROPIO AudioContext / DESTINO (p. ej. dentro de una app mayor):
 *   new DubTechno3({ context: miCtx, destination: miNodoGain });
 *
 * EXPORTAR A WAV (render offline, más rápido que el tiempo real):
 *   const buffer = await DubTechno3.renderToBuffer();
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
  bpm: 116,
  seed: 1163,
  volume: 0.8,
  tailSeconds: 10, // cola tras el último compás (delay + reverb)
  lookahead: 0.6, // segundos que se programan por adelantado
  tickMs: 250, // frecuencia del scheduler
};

const STEPS_PER_BAR = 16; // semicorcheas

// Progresión de 4 compases
const PROGRESSION = [
  { root: 33, chord: [45, 48, 52, 55, 59] }, // Am9
  { root: 29, chord: [53, 57, 60, 64] }, // Fmaj7
  { root: 38, chord: [50, 53, 57, 60, 64] }, // Dm9
  { root: 40, chord: [52, 55, 59, 62] }, // Em7
];

// Arreglo: capas activas, apertura del filtro de acordes, envío al delay,
// feedback del delay y nivel de la textura de ruido por sección.
const SECTIONS = [
  {
    name: "Intro",
    bars: 8,
    layers: ["pad", "texture"],
    cutoff: [360, 620],
    delay: 0.45,
    fb: 0.6,
    tex: 0.14,
  },
  {
    name: "Rising",
    bars: 16,
    layers: ["kick", "chord", "pad", "texture"],
    cutoff: [520, 940],
    delay: 0.55,
    fb: 0.66,
    tex: 0.12,
  },
  {
    name: "Bell",
    bars: 16,
    layers: ["kick", "hat", "chord", "bass", "pad", "bell", "texture"],
    cutoff: [800, 1400],
    delay: 0.6,
    fb: 0.68,
    tex: 0.1,
  },
  {
    name: "Flow",
    bars: 18,
    layers: ["kick", "hat", "chord", "bass", "pad", "bell", "rim", "texture"],
    cutoff: [1050, 1900],
    delay: 0.66,
    fb: 0.7,
    tex: 0.09,
  },
  {
    name: "Suspended",
    bars: 16,
    layers: ["chord", "pad", "bell", "texture"],
    cutoff: [900, 2600],
    delay: 0.85,
    fb: 0.8,
    tex: 0.16,
  },
  {
    name: "Return",
    bars: 16,
    layers: ["kick", "hat", "chord", "bass", "pad", "bell", "rim", "texture"],
    cutoff: [1300, 2300],
    delay: 0.62,
    fb: 0.7,
    tex: 0.08,
  },
  {
    name: "Horizon",
    bars: 14,
    layers: ["kick", "hat", "openhat", "chord", "bass", "pad", "bell", "rim", "texture"],
    cutoff: [1700, 3000],
    delay: 0.68,
    fb: 0.74,
    tex: 0.08,
  },
  {
    name: "Fade",
    bars: 12,
    layers: ["chord", "pad", "bell", "texture"],
    cutoff: [1400, 420],
    delay: 0.9,
    fb: 0.82,
    tex: 0.15,
  },
];

// ───────────────────────────── Motor ─────────────────────────────

export class DubTechno3 {
  /**
   * @param {object} [opts]
   * @param {BaseAudioContext} [opts.context]  Contexto propio (si no, se crea al llamar a start()).
   * @param {AudioNode} [opts.destination]     Nodo de salida (por defecto context.destination).
   * @param {number} [opts.bpm=116]  Ojo: cambiar el BPM cambia la duración total.
   * @param {number} [opts.seed=1163]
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

  get firstKickAt() {
    const sec = this.sections.find((section) => section.layers.has("kick"));
    return sec ? sec.startBar * this.barDur : 0;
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
    const probe = new DubTechno3({ ...o, context: {} });
    const total = probe.duration + o.tailSeconds;
    const ctx = new OfflineAudioContext(2, Math.ceil(total * sr), sr);
    const eng = new DubTechno3({ ...o, context: ctx });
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

    // Cadena de salida: mix → compresor → volumen → analizador → destino
    this.mix = g(1);
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -16;
    this.comp.knee.value = 20;
    this.comp.ratio.value = 3;
    this.comp.attack.value = 0.01;
    this.comp.release.value = 0.25;
    this.out = g(this.opts.volume);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.mix.connect(this.comp);
    this.comp.connect(this.out);
    this.out.connect(this.analyser);
    this.analyser.connect(this.opts.destination || ctx.destination);

    // Reverb (IR sintética oscura)
    this.reverbIn = g(1);
    const predelay = ctx.createDelay(0.5);
    predelay.delayTime.value = 0.06;
    const conv = ctx.createConvolver();
    conv.buffer = this._makeImpulse(4.2, 2.4);
    const reverbOut = g(0.5);
    this.reverbIn.connect(predelay);
    predelay.connect(conv);
    conv.connect(reverbOut);
    reverbOut.connect(this.mix);

    // Delay dub estéreo: 3/16 (izq), 1/4 (der) y 1/2 (centro), con LP + HP en el lazo
    this.delayIn = g(1);
    const delayOut = g(0.85);
    delayOut.connect(this.mix);
    const delayToRev = g(0.35);
    delayOut.connect(delayToRev);
    delayToRev.connect(this.reverbIn);
    this.delayFb = [];
    [
      [this.beat * 0.75, -0.6],
      [this.beat * 1.25, 0.6],
      [this.beat * 2.25, 0],
    ].forEach(([time, pan]) => {
      const d = ctx.createDelay(4);
      d.delayTime.value = time;
      const lp = filt("lowpass", 2000, 0.5);
      const hp = filt("highpass", 140, 0.7);
      const fb = g(0.58);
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

    // Buses
    this.kickBus = g(1);
    this.kickBus.connect(this.mix);

    this.drumBus = g(0.8);
    this.drumBus.connect(this.mix);
    const drumRev = g(0.15);
    this.drumBus.connect(drumRev);
    drumRev.connect(this.reverbIn);

    this.percSend = g(0.5); // rim/perc → delay
    this.percSend.connect(this.delayIn);

    // "Sidechain" falso: bajo, pad, acordes (seco) y textura pasan por aquí
    this.duck = g(1);
    this.duck.connect(this.mix);

    // Bajo
    this.bassLP = filt("lowpass", 240, 0.7);
    this.bassLP.connect(this.duck);

    // Acordes: filtro lento automatizado + envíos a delay y reverb
    this.chordFilter = filt("lowpass", 620, 3.2);
    this.chordFilter.connect(this.duck);
    this.chordDelaySend = g(0.55);
    this.chordFilter.connect(this.chordDelaySend);
    this.chordDelaySend.connect(this.delayIn);
    const chordRev = g(0.4);
    this.chordFilter.connect(chordRev);
    chordRev.connect(this.reverbIn);

    // Pad con LFO lento sobre el filtro y la amplitud
    this.padFilter = filt("lowpass", 700, 0.9);
    const padOut = g(0.9);
    this.padFilter.connect(padOut);
    padOut.connect(this.duck);
    const padRev = g(0.5);
    padOut.connect(padRev);
    padRev.connect(this.reverbIn);
    const padLfo = ctx.createOscillator();
    padLfo.frequency.value = 0.03;
    const padLfoAmt = g(520);
    padLfo.connect(padLfoAmt);
    padLfoAmt.connect(this.padFilter.frequency);
    const padAmpLfo = ctx.createOscillator();
    padAmpLfo.frequency.value = 0.045;
    const padAmpLfoAmt = g(0.1);
    padAmpLfo.connect(padAmpLfoAmt);
    padAmpLfoAmt.connect(padOut.gain);

    // Textura: ruido en bucle filtrado con barrido lento
    const texSrc = ctx.createBufferSource();
    texSrc.buffer = this.noiseBuf;
    texSrc.loop = true;
    const texBP = filt("bandpass", 900, 0.8);
    this.texGain = g(0);
    texSrc.connect(texBP);
    texBP.connect(this.texGain);
    this.texGain.connect(this.duck);
    const texRev = g(0.7);
    this.texGain.connect(texRev);
    texRev.connect(this.reverbIn);
    const texLfo = ctx.createOscillator();
    texLfo.frequency.value = 0.025;
    const texLfoAmt = g(700);
    texLfo.connect(texLfoAmt);
    texLfoAmt.connect(texBP.frequency);

    const drone = ctx.createOscillator();
    drone.type = "sine";
    drone.frequency.value = midiToHz(33);
    const droneGain = g(0.018);
    const droneFilter = filt("lowpass", 130, 0.8);
    drone.connect(droneGain);
    droneGain.connect(droneFilter);
    droneFilter.connect(this.duck);
    const droneLfo = ctx.createOscillator();
    droneLfo.frequency.value = 0.02;
    const droneLfoAmt = g(0.009);
    droneLfo.connect(droneLfoAmt);
    droneLfoAmt.connect(droneGain.gain);

    const t0 = this.t0;
    [padLfo, padAmpLfo, texSrc, texLfo, drone, droneLfo].forEach((n) => {
      n.start(t0);
      this._persistent.push(n);
    });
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
        lp += (this.rng() * 2 - 1 - lp) * 0.3; // oscurece la cola
        d[i] = lp * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  /** Automatización por secciones (filtro, delay, textura, fade final). */
  _setupSong() {
    const { t0, barDur } = this;
    const cf = this.chordFilter.frequency;
    this.sections.forEach((sec) => {
      const a = t0 + sec.startBar * barDur;
      const b = t0 + sec.endBar * barDur;
      cf.setValueAtTime(sec.cutoff[0], a);
      cf.exponentialRampToValueAtTime(sec.cutoff[1], b);
      this.chordDelaySend.gain.setTargetAtTime(sec.delay, a, 0.3);
      this.delayFb.forEach((fb) => fb.gain.setTargetAtTime(sec.fb, a, 0.3));
      this.texGain.gain.setTargetAtTime(0, a, 0.5);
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

    // Kick suave a negras
    if (L.has("kick") && st % 4 === 0) {
      this._kick(t, 0.78);
      this._duckAt(t);
    }

    // Hat cerrado en los contratiempos, con un acento suave
    if (L.has("hat") && (st % 4 === 2 || st === 11)) {
      this._hat(t, 0.1 + rng() * 0.03, st === 11 ? 0.06 : 0.03);
    }

    // Hat abierto ocasional
    if (L.has("openhat") && st % 8 === 6) {
      this._hat(t, 0.13 + rng() * 0.03, 0.18);
    }

    // Bajo rodante, con variación al final del bloque de cuatro compases
    if (L.has("bass")) {
      const pattern =
        bar % 4 === 3
          ? [
              [2, 2],
              [5, 1],
              [8, 2],
              [11, 1],
              [14, 2],
            ]
          : [
              [2, 2],
              [6, 1],
              [10, 2],
              [14, 1],
            ];
      for (const [pst, len] of pattern) {
        if (st === pst) this._bass(t, prog.root, len * this.stepDur * 0.85, 0.44 + rng() * 0.08);
      }
    }

    // Acordes contados con eco de negra con puntillo
    if (L.has("chord")) {
      if (st === 0) {
        this._stab(t, prog.chord, 0.7, 0.44);
        this._stab(t + this.beat * 0.75, prog.chord, 0.28, 0.32);
      }
      if (st === 6) this._stab(t, prog.chord, 0.46, 0.34);
      if (st === 12) this._stab(t, prog.chord, 0.5, 0.36);
      if (bar % 4 === 3 && st === 14) this._stab(t, prog.chord, 0.34, 0.28);
    }

    // Campanas lejanas que caen en el delay
    if (L.has("bell") && (st === 6 || (st === 13 && bar % 2 === 1))) {
      const note = prog.chord[(bar >> 1) % prog.chord.length] + 24;
      this._bell(t, note, 0.11 + rng() * 0.05);
    }

    // Pad sostenido, una nota por compás con solape largo
    if (L.has("pad") && st === 0) {
      this._pad(t, prog.chord, this.barDur + 3);
    }

    // Rim y percusión esporádicos
    if (L.has("rim") && st === 14 && bar % 2 === 1) {
      this._rim(t, 0.38 + rng() * 0.1);
    }
    if (L.has("perc") && st === 7 && bar % 4 === 3) {
      this._perc(t, 220, 0.24);
    }
  }

  _duckAt(t) {
    const p = this.duck.gain;
    p.setValueAtTime(0.28, t);
    p.linearRampToValueAtTime(1, t + 0.38);
  }

  // ─────────── Voces ───────────

  _kick(t, vel) {
    const ctx = this.ctx;
    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = "sine";
    body.frequency.setValueAtTime(120, t);
    body.frequency.exponentialRampToValueAtTime(48, t + 0.055);
    body.frequency.exponentialRampToValueAtTime(38, t + 0.42);
    bodyGain.gain.setValueAtTime(0.0001, t);
    bodyGain.gain.linearRampToValueAtTime(vel * 1.15, t + 0.004);
    bodyGain.gain.exponentialRampToValueAtTime(vel * 0.55, t + 0.1);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.62);
    body.connect(bodyGain);
    bodyGain.connect(this.kickBus);
    body.start(t);
    body.stop(t + 0.66);

    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = "sine";
    sub.frequency.setValueAtTime(72, t);
    sub.frequency.exponentialRampToValueAtTime(42, t + 0.09);
    subGain.gain.setValueAtTime(0.0001, t);
    subGain.gain.linearRampToValueAtTime(vel * 0.45, t + 0.006);
    subGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    sub.connect(subGain);
    subGain.connect(this.kickBus);
    sub.start(t);
    sub.stop(t + 0.32);

    this._noise(t, 0.018, this.kickBus, {
      type: "bandpass",
      freq: 3200,
      q: 1.1,
      gain: 0.18 * vel,
      attack: 0.001,
    });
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
    this._noise(t, dur, this.drumBus, { type: "highpass", freq: 8000, q: 0.7, gain: vel });
  }

  _rim(t, vel) {
    const ctx = this.ctx;
    const e = this._noise(t, 0.05, this.drumBus, { type: "bandpass", freq: 2500, q: 6, gain: vel });
    e.connect(this.percSend);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(900, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel * 0.4, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    o.connect(g);
    g.connect(this.drumBus);
    g.connect(this.percSend);
    o.start(t);
    o.stop(t + 0.08);
  }

  _perc(t, freq, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(freq * 1.5, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.08);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g);
    g.connect(this.drumBus);
    g.connect(this.percSend);
    o.start(t);
    o.stop(t + 0.25);
  }

  _bell(t, midi, vel) {
    const ctx = this.ctx;
    const base = midiToHz(midi);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.002);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 5000;
    lp.Q.value = 0.6;
    [1, 2.76].forEach((ratio, i) => {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = base * ratio;
      const g = ctx.createGain();
      g.gain.value = i === 0 ? 1 : 0.32;
      o.connect(g);
      g.connect(e);
      o.start(t);
      o.stop(t + 0.6);
    });
    e.connect(lp);
    lp.connect(this.drumBus);
    lp.connect(this.percSend);
  }

  _bass(t, midi, dur, vel) {
    const ctx = this.ctx;
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.012);
    e.gain.setValueAtTime(vel, t + dur);
    e.gain.linearRampToValueAtTime(0.0001, t + dur + 0.1);
    e.connect(this.bassLP);
    ["triangle", "sine"].forEach((type) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = midiToHz(midi);
      o.connect(e);
      o.start(t);
      o.stop(t + dur + 0.15);
    });
  }

  _stab(t, notes, vel, len) {
    const ctx = this.ctx;
    const pre = ctx.createGain();
    pre.gain.value = 0.055;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.Q.value = 1.8;
    f.frequency.setValueAtTime(2200, t);
    f.frequency.exponentialRampToValueAtTime(380, t + len + 0.8);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.02);
    e.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.4);
    pre.connect(f);
    f.connect(e);
    e.connect(this.chordFilter);
    for (const n of notes) {
      for (const d of [-9, 9]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = midiToHz(n);
        o.detune.value = d;
        o.connect(pre);
        o.start(t);
        o.stop(t + len + 0.5);
      }
    }
  }

  _pad(t, notes, dur) {
    const ctx = this.ctx;
    const level = 0.02;
    for (const n of notes) {
      for (const d of [-12, 0, 12]) {
        const o = ctx.createOscillator();
        const e = ctx.createGain();
        o.type = "sawtooth";
        o.frequency.value = midiToHz(n);
        o.detune.value = d;
        e.gain.setValueAtTime(0.0001, t);
        e.gain.linearRampToValueAtTime(level, t + 1.8);
        e.gain.setValueAtTime(level, t + dur - 2.5);
        e.gain.linearRampToValueAtTime(0.0001, t + dur);
        o.connect(e);
        e.connect(this.padFilter);
        o.start(t);
        o.stop(t + dur + 0.1);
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
