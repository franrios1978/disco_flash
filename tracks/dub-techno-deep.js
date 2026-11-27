/**
 * dub-techno-deep.js — Dub Techno "Deep": profundo, cálido y oceánico, generado con Web Audio API.
 *
 * Duración: 110 compases a 110 BPM = 240 s (4:00) + cola de delay/reverb de 10 s.
 * Tonalidad: Fa menor (Fm9 · Dbmaj7 · Abmaj7 · Cm7).
 * Carácter: kick suave y amortiguado, escobillas de ruido, sub-bajo largo, pads con ataque lento y
 *           "tape wobble", campanas FM con eco largo, crujido de vinilo y olas de ruido. Muy espacioso.
 *
 * USO BÁSICO (tiempo real) — misma API que el resto de temas:
 *   import { DubTechnoDeep } from './dub-techno-deep.js';
 *   const track = new DubTechnoDeep({ volume: 0.8, onEnded: (completed) => {} });
 *   await track.start();      // debe llamarse desde un gesto del usuario (click)
 *   track.pause(); track.resume();
 *   track.stop();
 *   track.position;           // segundos transcurridos
 *   track.currentSection;     // nombre de la sección actual ('Intro', 'Drift'...)
 *   track.analyser;           // AnalyserNode para visualizadores
 *   track.setVolume(0.5);
 *
 * USO CON TU PROPIO AudioContext / DESTINO:
 *   new DubTechnoDeep({ context: miCtx, destination: miNodoGain });
 *
 * EXPORTAR A WAV (render offline, más rápido que el tiempo real):
 *   const buffer = await DubTechnoDeep.renderToBuffer();
 *   const blob = audioBufferToWav(buffer);
 *
 * Es determinista: misma `seed` => mismo resultado.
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
  bpm: 110,
  seed: 21,
  volume: 0.8,
  tailSeconds: 10, // cola tras el último compás (delay + reverb)
  lookahead: 0.6, // segundos que se programan por adelantado
  tickMs: 250, // frecuencia del scheduler
};

const STEPS_PER_BAR = 16; // semicorcheas

// Progresión de 4 compases. `root` es la nota del sub-bajo; `chord`, el voicing de pad y stab.
const PROGRESSION = [
  { root: 41, chord: [53, 56, 60, 63, 67] }, // Fm9
  { root: 37, chord: [49, 53, 56, 60] }, // Dbmaj7
  { root: 32, chord: [51, 56, 60, 67] }, // Abmaj7
  { root: 36, chord: [48, 55, 58, 63] }, // Cm7
];

// Melodía de campanas: [paso, nota MIDI] por cada compás de la progresión
const BELL = [
  [
    [0, 72],
    [10, 75],
  ],
  [
    [6, 77],
    [12, 72],
  ],
  [
    [0, 80],
    [8, 75],
  ],
  [
    [4, 79],
    [12, 72],
  ],
];

// Arreglo. layers: capas activas; padCut: apertura del filtro del pad (inicio→fin de la sección);
// delay/fb: envío y feedback del delay; wash: nivel de las olas de ruido;
// padGain: multiplicador del nivel del pad (más alto donde no hay ritmo).
const SECTIONS = [
  {
    name: "Intro",
    bars: 12,
    padGain: 2.5,
    layers: ["pad", "crackle", "wash"],
    padCut: [500, 800],
    delay: 0.4,
    fb: 0.55,
    wash: 0.12,
  },
  {
    name: "Drift",
    bars: 12,
    padGain: 1.5,
    layers: ["kick", "bass", "pad", "crackle", "wash"],
    padCut: [700, 1100],
    delay: 0.45,
    fb: 0.58,
    wash: 0.1,
  },
  {
    name: "Flow",
    bars: 20,
    layers: ["kick", "shaker", "tick", "bass", "pad", "stab", "crackle"],
    padCut: [900, 1400],
    delay: 0.5,
    fb: 0.6,
    wash: 0.06,
  },
  {
    name: "Deep",
    bars: 24,
    layers: ["kick", "shaker", "tick", "bass", "pulse", "pad", "stab", "bell", "crackle"],
    padCut: [1100, 1800],
    delay: 0.55,
    fb: 0.64,
    wash: 0.05,
  },
  {
    name: "Tide",
    bars: 12,
    padGain: 2.2,
    layers: ["pad", "stab", "bell", "crackle", "wash"],
    padCut: [600, 2200],
    delay: 0.8,
    fb: 0.74,
    wash: 0.14,
  },
  {
    name: "Return",
    bars: 20,
    layers: ["kick", "shaker", "tick", "bass", "pulse", "pad", "stab", "bell", "crackle"],
    padCut: [1300, 2000],
    delay: 0.55,
    fb: 0.64,
    wash: 0.05,
  },
  {
    name: "Outro",
    bars: 10,
    padGain: 1.3,
    layers: ["kick", "bass", "pad", "crackle", "wash"],
    padCut: [1200, 500],
    delay: 0.7,
    fb: 0.7,
    wash: 0.12,
  },
];

// ───────────────────────────── Motor ─────────────────────────────

export class DubTechnoDeep {
  /**
   * @param {object} [opts]
   * @param {BaseAudioContext} [opts.context]  Contexto propio (si no, se crea al llamar a start()).
   * @param {AudioNode} [opts.destination]     Nodo de salida (por defecto context.destination).
   * @param {number} [opts.bpm=110]  Ojo: cambiar el BPM cambia la duración total.
   * @param {number} [opts.seed=21]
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
    const probe = new DubTechnoDeep({ ...o, context: {} });
    const total = probe.duration + o.tailSeconds;
    const ctx = new OfflineAudioContext(2, Math.ceil(total * sr), sr);
    const eng = new DubTechnoDeep({ ...o, context: ctx });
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
    const loopSrc = (buf) => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      this._persistent.push(s);
      return s;
    };

    // Ruido blanco compartido (2 s)
    const sr = ctx.sampleRate;
    this.noiseBuf = ctx.createBuffer(1, sr * 2, sr);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = this.rng() * 2 - 1;

    // Crujido de vinilo (4 s en bucle): clics dispersos + hiss mínimo
    const crackleBuf = ctx.createBuffer(1, sr * 4, sr);
    const cd = crackleBuf.getChannelData(0);
    for (let i = 0; i < cd.length; i++) {
      cd[i] = (this.rng() < 0.0007 ? this.rng() * 2 - 1 : 0) + (this.rng() * 2 - 1) * 0.004;
    }

    // Cadena de salida: mix → HP 25 Hz → LP 9,5 kHz (calidez) → compresor suave → volumen → analizador
    this.mix = g(1);
    const subCut = filt("highpass", 25, 0.7);
    const warm = filt("lowpass", 9500, 0.5);
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -18;
    this.comp.knee.value = 20;
    this.comp.ratio.value = 2.5;
    this.comp.attack.value = 0.02;
    this.comp.release.value = 0.3;
    this.out = g(this.opts.volume);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    const trim = g(0.65); // margen de nivel: evita que las secciones densas saturen
    this.mix.connect(subCut);
    subCut.connect(warm);
    warm.connect(trim);
    trim.connect(this.comp);
    this.comp.connect(this.out);
    this.out.connect(this.analyser);
    this.analyser.connect(this.opts.destination || ctx.destination);

    // Reverb larga y oscura
    this.reverbIn = g(1);
    const conv = ctx.createConvolver();
    conv.buffer = this._makeImpulse(5, 2.2, 0.22);
    const reverbOut = g(0.5);
    this.reverbIn.connect(conv);
    conv.connect(reverbOut);
    reverbOut.connect(this.mix);

    // Delay dub estéreo: negra con puntillo (izq) y negra (der), lazo con LP + HP
    this.delayIn = g(1);
    const delayOut = g(0.9);
    delayOut.connect(this.mix);
    const delayToRev = g(0.3);
    delayOut.connect(delayToRev);
    delayToRev.connect(this.reverbIn);
    this.delayFb = [];
    [
      [this.beat * 1.5, -0.7],
      [this.beat, 0.7],
    ].forEach(([time, pan]) => {
      const d = ctx.createDelay(4);
      d.delayTime.value = time;
      const lp = filt("lowpass", 1800, 0.5);
      const hp = filt("highpass", 160, 0.7);
      const fb = g(0.6);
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

    // Kick amortiguado: LP a 170 Hz
    this.kickBus = g(1);
    const kickLP = filt("lowpass", 170, 0.5);
    this.kickBus.connect(kickLP);
    kickLP.connect(this.mix);

    // Percusión suave (escobillas y ticks) con bastante reverb
    this.drumBus = g(0.8);
    this.drumBus.connect(this.mix);
    const drumRev = g(0.25);
    this.drumBus.connect(drumRev);
    drumRev.connect(this.reverbIn);

    // "Sidechain" suave
    this.duck = g(1);
    this.duck.connect(this.mix);

    // Bajo
    this.bassBus = g(1);
    this.bassBus.connect(this.duck);

    // Tape wobble: LFO lento sobre el detune de pads y stabs
    const wob = ctx.createOscillator();
    wob.frequency.value = 0.45;
    this.wobble = g(7); // cents
    wob.connect(this.wobble);
    this._persistent.push(wob);

    // Pad
    this.padFilter = filt("lowpass", 800, 0.7);
    this.padOut = g(0.9);
    const padOut = this.padOut;
    this.padFilter.connect(padOut);
    padOut.connect(this.duck);
    const padRev = g(0.4);
    padOut.connect(padRev);
    padRev.connect(this.reverbIn);
    const padLfo = lfo(0.05, 250, this.padFilter.frequency);

    // Stab de acorde (dub chord)
    this.stabBus = g(1);
    this.stabBus.connect(this.duck);
    this.stabDelaySend = g(0.5);
    this.stabBus.connect(this.stabDelaySend);
    this.stabDelaySend.connect(this.delayIn);
    const stabRev = g(0.3);
    this.stabBus.connect(stabRev);
    stabRev.connect(this.reverbIn);

    // Campanas
    this.bellBus = g(1);
    this.bellBus.connect(this.mix);
    this.bellDelaySend = g(0.5);
    this.bellBus.connect(this.bellDelaySend);
    this.bellDelaySend.connect(this.delayIn);
    const bellRev = g(0.5);
    this.bellBus.connect(bellRev);
    bellRev.connect(this.reverbIn);

    // Crujido de vinilo
    const crackleSrc = loopSrc(crackleBuf);
    const crackleHP = filt("highpass", 1800, 0.7);
    this.crackleGain = g(0);
    crackleSrc.connect(crackleHP);
    crackleHP.connect(this.crackleGain);
    this.crackleGain.connect(this.mix);

    // Olas: ruido filtrado con barrido muy lento
    const washSrc = loopSrc(this.noiseBuf);
    const washBP = filt("bandpass", 900, 0.6);
    this.washGain = g(0);
    washSrc.connect(washBP);
    washBP.connect(this.washGain);
    this.washGain.connect(this.duck);
    const washRev = g(0.6);
    this.washGain.connect(washRev);
    washRev.connect(this.reverbIn);
    const washLfo = lfo(0.03, 500, washBP.frequency);

    const t0 = this.t0;
    [wob, padLfo, washLfo, washSrc, crackleSrc].forEach((n) => n.start(t0));
  }

  _makeImpulse(seconds, decay, smooth) {
    const ctx = this.ctx;
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        lp += (this.rng() * 2 - 1 - lp) * smooth; // cuanto menor, más oscura la cola
        d[i] = lp * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  /** Automatización por secciones (filtro del pad, delay, olas, crujido, fade final). */
  _setupSong() {
    const { t0, barDur } = this;
    this.sections.forEach((sec) => {
      const a = t0 + sec.startBar * barDur;
      const b = t0 + sec.endBar * barDur;
      this.padFilter.frequency.setValueAtTime(sec.padCut[0], a);
      this.padFilter.frequency.exponentialRampToValueAtTime(sec.padCut[1], b);
      this.stabDelaySend.gain.setTargetAtTime(sec.delay, a, 0.4);
      this.bellDelaySend.gain.setTargetAtTime(sec.delay * 0.9, a, 0.4);
      this.delayFb.forEach((fb) => fb.gain.setTargetAtTime(sec.fb, a, 0.4));
      this.washGain.gain.setTargetAtTime(0, a, 0.8);
      this.crackleGain.gain.setTargetAtTime(0, a, 0.8);
      this.padOut.gain.setTargetAtTime(0.9 * (sec.padGain || 1), a, 1.0);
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
      this._kick(t, 0.85);
      this._duckAt(t);
    }

    // Escobillas en los contratiempos + fantasma ocasional
    if (L.has("shaker")) {
      if (st % 4 === 2) this._shaker(t, 0.1 * (0.8 + rng() * 0.4));
      else if (st === 15 && bar % 2 === 1) this._shaker(t, 0.05);
    }

    // Ticks sueltos y desiguales
    if (L.has("tick") && st % 2 === 1 && rng() > 0.45) {
      this._hatTick(t, 0.05 + rng() * 0.04);
    }

    // Sub-bajo largo: una nota por compás
    if (L.has("bass") && st === 0) {
      this._bass(t, prog.root, this.barDur * 0.97, 0.55);
    }

    // Pulso de sub en contratiempos
    if (L.has("pulse") && st % 4 === 2) {
      this._pulse(t, prog.root + (st === 14 ? 12 : 0), this.stepDur * 1.4, 0.35);
    }

    // Pad: un acorde por compás con solape largo
    if (L.has("pad") && st === 0) {
      this._pad(t, prog.chord, this.barDur + 2.5);
    }

    // Stab de acorde con eco largo
    if (L.has("stab")) {
      const steps = bar % 2 === 0 ? [10] : [3, 10];
      if (bar % 4 === 3) steps.push(14);
      if (steps.includes(st)) this._stab(t, prog.chord, 0.8, 0.3);
    }

    // Campanas FM dispersas
    if (L.has("bell")) {
      for (const [bst, midi] of BELL[bar % 4]) {
        if (bst === st && rng() < 0.85) this._bell(t, midi, 0.8);
      }
    }
  }

  _duckAt(t) {
    const p = this.duck.gain;
    p.setValueAtTime(0.65, t);
    p.linearRampToValueAtTime(1, t + 0.3);
  }

  // ─────────── Voces ───────────

  _kick(t, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const e = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.08);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.004);
    e.gain.exponentialRampToValueAtTime(vel * 0.5, t + 0.15);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
    o.connect(e);
    e.connect(this.kickBus);
    o.start(t);
    o.stop(t + 0.6);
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

  /** Escobilla: ruido de banda media con ataque suave. */
  _shaker(t, vel) {
    this._noise(t, 0.09, this.drumBus, {
      type: "bandpass",
      freq: 6500,
      q: 0.4,
      gain: vel,
      attack: 0.012,
    });
  }

  _hatTick(t, vel) {
    this._noise(t, 0.02, this.drumBus, { type: "highpass", freq: 9500, q: 0.7, gain: vel });
  }

  /** Sub-bajo largo: seno + triángulo filtrado, ataque suave. */
  _bass(t, midi, dur, vel) {
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 200;
    lp.Q.value = 0.5;
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.06);
    e.gain.setValueAtTime(vel, t + dur - 0.3);
    e.gain.linearRampToValueAtTime(0.0001, t + dur);
    lp.connect(e);
    e.connect(this.bassBus);
    [
      ["sine", 1],
      ["triangle", 0.25],
    ].forEach(([type, gain]) => {
      const o = ctx.createOscillator();
      const og = ctx.createGain();
      o.type = type;
      o.frequency.value = midiToHz(midi);
      og.gain.value = gain;
      o.connect(og);
      og.connect(lp);
      o.start(t);
      o.stop(t + dur + 0.05);
    });
  }

  _pulse(t, midi, dur, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const e = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 160;
    o.type = "sine";
    o.frequency.value = midiToHz(midi);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.01);
    e.gain.setValueAtTime(vel, t + dur);
    e.gain.linearRampToValueAtTime(0.0001, t + dur + 0.08);
    o.connect(lp);
    lp.connect(e);
    e.connect(this.bassBus);
    o.start(t);
    o.stop(t + dur + 0.1);
  }

  /** Pad: sierras desafinadas con ataque lento y tape wobble. */
  _pad(t, notes, dur) {
    const ctx = this.ctx;
    const level = 0.022;
    for (const n of notes) {
      for (const d of [-10, 10]) {
        const o = ctx.createOscillator();
        const e = ctx.createGain();
        o.type = "sawtooth";
        o.frequency.value = midiToHz(n);
        o.detune.value = d;
        this.wobble.connect(o.detune);
        e.gain.setValueAtTime(0.0001, t);
        e.gain.linearRampToValueAtTime(level, t + 1.0);
        e.gain.setValueAtTime(level, t + dur - 2.0);
        e.gain.linearRampToValueAtTime(0.0001, t + dur);
        o.connect(e);
        e.connect(this.padFilter);
        o.start(t);
        o.stop(t + dur + 0.05);
      }
    }
  }

  _stab(t, notes, vel, len) {
    const ctx = this.ctx;
    const pre = ctx.createGain();
    pre.gain.value = 0.06;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.Q.value = 3;
    f.frequency.setValueAtTime(1400, t);
    f.frequency.exponentialRampToValueAtTime(300, t + len);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.008);
    e.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.15);
    pre.connect(f);
    f.connect(e);
    e.connect(this.stabBus);
    for (const n of notes) {
      for (const d of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = midiToHz(n);
        o.detune.value = d;
        this.wobble.connect(o.detune);
        o.connect(pre);
        o.start(t);
        o.stop(t + len + 0.2);
      }
    }
  }

  /** Campana FM: portadora senoidal modulada por un parcial inarmónico que decae. */
  _bell(t, midi, vel) {
    const ctx = this.ctx;
    const f = midiToHz(midi);
    const c = ctx.createOscillator();
    const m = ctx.createOscillator();
    const mg = ctx.createGain();
    const e = ctx.createGain();
    c.type = "sine";
    c.frequency.value = f;
    m.type = "sine";
    m.frequency.value = f * 3.5;
    mg.gain.setValueAtTime(f * 1.6, t);
    mg.gain.exponentialRampToValueAtTime(f * 0.05, t + 1.2);
    m.connect(mg);
    mg.connect(c.frequency);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel * 0.22, t + 0.003);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 2.6);
    c.connect(e);
    e.connect(this.bellBus);
    c.start(t);
    m.start(t);
    c.stop(t + 2.7);
    m.stop(t + 2.7);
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
