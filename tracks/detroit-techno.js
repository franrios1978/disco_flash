/**
 * detroit-techno.js — Tema Detroit Techno generado 100 % con Web Audio API (sin samples).
 *
 * Duración: 128 compases a 128 BPM = 240 s (4:00) + cola de delay/reverb de 6 s.
 * Tonalidad: La menor (Am7 · Fmaj7 · Cmaj7 · G6).
 * Sonido: kick/clap/hats al estilo Roland TR-909, bajo analógico con filtro resonante,
 *         strings con chorus (tipo "Strings of Life"), stabs de acordes, arpegio y lead melódico.
 *
 * USO BÁSICO (tiempo real) — misma API que dub-techno.js:
 *   import { DetroitTechno } from './detroit-techno.js';
 *   const track = new DetroitTechno({ volume: 0.8, onEnded: (completed) => {} });
 *   await track.start();      // debe llamarse desde un gesto del usuario (click)
 *   track.pause(); track.resume();
 *   track.stop();
 *   track.position;           // segundos transcurridos
 *   track.currentSection;     // nombre de la sección actual ('Intro', 'Groove'...)
 *   track.analyser;           // AnalyserNode para visualizadores
 *   track.setVolume(0.5);
 *
 * USO CON TU PROPIO AudioContext / DESTINO (p. ej. dentro de una app mayor):
 *   new DetroitTechno({ context: miCtx, destination: miNodoGain });
 *
 * EXPORTAR A WAV (render offline, más rápido que el tiempo real):
 *   const buffer = await DetroitTechno.renderToBuffer();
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
  bpm: 128,
  seed: 909,
  volume: 0.8,
  swing: 0.12, // retraso de las semicorcheas impares (fracción de semicorchea)
  tailSeconds: 6, // cola tras el último compás (delay + reverb)
  lookahead: 0.6, // segundos que se programan por adelantado
  tickMs: 250, // frecuencia del scheduler
};

const STEPS_PER_BAR = 16; // semicorcheas

// Progresión de 4 compases. `root` es la nota del bajo; `chord`, el voicing de strings/stabs/arpegio.
const PROGRESSION = [
  { root: 33, chord: [57, 60, 64, 67] }, // Am7
  { root: 29, chord: [57, 60, 64, 65] }, // Fmaj7
  { root: 36, chord: [55, 59, 60, 64] }, // Cmaj7
  { root: 31, chord: [55, 59, 62, 64] }, // G6
];

// Orden del arpegio (índice dentro del acorde) para las 16 semicorcheas del compás
const ARP_PATTERN = [0, 2, 1, 3, 2, 0, 3, 1, 2, 3, 1, 2, 0, 3, 2, 1];

// Melodía principal: [paso, nota MIDI, duración en pasos] por cada compás de la progresión
const LEAD = [
  [
    [0, 76, 3],
    [4, 72, 2],
    [6, 76, 2],
    [8, 79, 4],
    [12, 76, 2],
  ],
  [
    [0, 77, 3],
    [4, 72, 2],
    [6, 77, 2],
    [8, 81, 4],
    [12, 79, 2],
  ],
  [
    [0, 76, 3],
    [4, 72, 2],
    [6, 76, 2],
    [8, 79, 3],
    [12, 83, 3],
  ],
  [
    [0, 74, 3],
    [4, 71, 2],
    [6, 74, 2],
    [8, 76, 4],
    [12, 74, 4],
  ],
];

// Frecuencias del oscilador metálico del hi-hat abierto (estilo caja de ritmos)
const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];

// Arreglo. layers: capas activas; cutoff: apertura del filtro del arpegio (inicio→fin);
// delay/fb: envío y feedback del delay; tex: nivel de la textura; riser: barrido de ruido
// en los 2 últimos compases; fill: redoble de claps en el último compás; crash: platillo al entrar;
// leadAlways: el lead suena siempre (si no, 4 compases sí / 4 no).
const SECTIONS = [
  {
    name: "Intro",
    bars: 8,
    layers: ["kick", "hat", "texture"],
    cutoff: [700, 1000],
    delay: 0.15,
    fb: 0.35,
    tex: 0.07,
  },
  {
    name: "Build",
    bars: 8,
    layers: ["kick", "clap", "hat", "openhat", "bass", "texture"],
    cutoff: [800, 1500],
    delay: 0.2,
    fb: 0.38,
    tex: 0.06,
    riser: true,
  },
  {
    name: "Groove",
    bars: 16,
    layers: ["kick", "clap", "hat", "openhat", "perc", "bass", "stab"],
    cutoff: [1200, 2200],
    delay: 0.25,
    fb: 0.4,
    tex: 0.05,
  },
  {
    name: "Melody",
    bars: 16,
    layers: ["kick", "clap", "hat", "openhat", "perc", "bass", "strings", "arp"],
    cutoff: [1500, 3000],
    delay: 0.3,
    fb: 0.42,
    tex: 0.05,
    fill: true,
  },
  {
    name: "Breakdown",
    bars: 16,
    layers: ["strings", "arp", "lead", "texture"],
    cutoff: [900, 3500],
    delay: 0.5,
    fb: 0.55,
    tex: 0.1,
    riser: true,
    fill: true,
    leadAlways: true,
  },
  {
    name: "Main",
    bars: 32,
    layers: ["kick", "clap", "hat", "openhat", "perc", "bass", "stab", "strings", "arp", "lead"],
    cutoff: [2200, 3800],
    delay: 0.3,
    fb: 0.45,
    tex: 0.04,
    crash: true,
    fill: true,
  },
  {
    name: "Peak",
    bars: 16,
    layers: ["kick", "clap", "hat", "openhat", "perc", "bass", "stab", "strings", "arp", "lead"],
    cutoff: [3000, 4500],
    delay: 0.35,
    fb: 0.48,
    tex: 0.04,
    crash: true,
    leadAlways: true,
  },
  {
    name: "Outro 1",
    bars: 8,
    layers: ["kick", "hat", "bass", "strings", "arp"],
    cutoff: [3000, 1200],
    delay: 0.4,
    fb: 0.52,
    tex: 0.06,
  },
  {
    name: "Outro 2",
    bars: 8,
    layers: ["strings", "arp", "texture"],
    cutoff: [1500, 600],
    delay: 0.6,
    fb: 0.62,
    tex: 0.1,
  },
];

// ───────────────────────────── Motor ─────────────────────────────

export class DetroitTechno {
  /**
   * @param {object} [opts]
   * @param {BaseAudioContext} [opts.context]  Contexto propio (si no, se crea al llamar a start()).
   * @param {AudioNode} [opts.destination]     Nodo de salida (por defecto context.destination).
   * @param {number} [opts.bpm=128]  Ojo: cambiar el BPM cambia la duración total.
   * @param {number} [opts.seed=909]
   * @param {number} [opts.volume=0.8]
   * @param {number} [opts.swing=0.12]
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
    const probe = new DetroitTechno({ ...o, context: {} });
    const total = probe.duration + o.tailSeconds;
    const ctx = new OfflineAudioContext(2, Math.ceil(total * sr), sr);
    const eng = new DetroitTechno({ ...o, context: ctx });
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

    // Cadena de salida: mix → HP 28 Hz → compresor → volumen → analizador → destino
    this.mix = g(1);
    const subCut = filt("highpass", 28, 0.7);
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.knee.value = 18;
    this.comp.ratio.value = 3;
    this.comp.attack.value = 0.008;
    this.comp.release.value = 0.2;
    this.out = g(this.opts.volume);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.mix.connect(subCut);
    subCut.connect(this.comp);
    this.comp.connect(this.out);
    this.out.connect(this.analyser);
    this.analyser.connect(this.opts.destination || ctx.destination);

    // Reverb (IR sintética, más brillante que la del dub)
    this.reverbIn = g(1);
    const conv = ctx.createConvolver();
    conv.buffer = this._makeImpulse(2.4, 2.6);
    const reverbOut = g(0.4);
    this.reverbIn.connect(conv);
    conv.connect(reverbOut);
    reverbOut.connect(this.mix);

    // Delay estéreo: 3/16 (izq) y 1/8 (der), con LP + HP en el lazo de feedback
    this.delayIn = g(1);
    const delayOut = g(0.85);
    delayOut.connect(this.mix);
    const delayToRev = g(0.2);
    delayOut.connect(delayToRev);
    delayToRev.connect(this.reverbIn);
    this.delayFb = [];
    [
      [this.beat * 0.75, -0.5],
      [this.beat * 0.5, 0.5],
    ].forEach(([time, pan]) => {
      const d = ctx.createDelay(4);
      d.delayTime.value = time;
      const lp = filt("lowpass", 3200, 0.5);
      const hp = filt("highpass", 200, 0.7);
      const fb = g(0.4);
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

    // Kick: bus con saturación suave (el "punch" de la 909)
    this.kickBus = g(1);
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    const norm = Math.tanh(2.2);
    for (let i = 0; i < 1024; i++) curve[i] = Math.tanh((i / 512 - 1) * 2.2) / norm;
    shaper.curve = curve;
    shaper.oversample = "2x";
    this.kickBus.connect(shaper);
    shaper.connect(this.mix);

    // Resto de percusión
    this.drumBus = g(0.8);
    this.drumBus.connect(this.mix);
    const drumRev = g(0.12);
    this.drumBus.connect(drumRev);
    drumRev.connect(this.reverbIn);
    this.clapRev = g(0.35);
    this.clapRev.connect(this.reverbIn);
    this.percSend = g(0.4);
    this.percSend.connect(this.delayIn);

    // "Sidechain" falso: bajo, stabs, strings y arpegio pasan por aquí
    this.duck = g(1);
    this.duck.connect(this.mix);

    // Bajo (cada nota lleva su propio filtro con envolvente)
    this.bassBus = g(1);
    this.bassBus.connect(this.duck);

    // Stabs de acorde
    this.stabBus = g(0.9);
    this.stabBus.connect(this.duck);
    this.stabDelaySend = g(0.2);
    this.stabBus.connect(this.stabDelaySend);
    this.stabDelaySend.connect(this.delayIn);
    const stabRev = g(0.15);
    this.stabBus.connect(stabRev);
    stabRev.connect(this.reverbIn);

    // Strings: filtro con LFO lento + chorus
    this.stringsFilter = filt("lowpass", 2400, 0.6);
    const strDry = g(0.6);
    const chorus = ctx.createDelay(0.05);
    chorus.delayTime.value = 0.018;
    const strWet = g(0.5);
    this.stringsFilter.connect(strDry);
    strDry.connect(this.duck);
    this.stringsFilter.connect(chorus);
    chorus.connect(strWet);
    strWet.connect(this.duck);
    const strRev = g(0.35);
    this.stringsFilter.connect(strRev);
    strRev.connect(this.reverbIn);
    const strLfo = lfo(0.09, 500, this.stringsFilter.frequency);
    const chLfo = lfo(0.35, 0.004, chorus.delayTime);

    // Arpegio: filtro automatizado por sección + envíos
    this.arpFilter = filt("lowpass", 1500, 4);
    const arpOut = g(0.7);
    this.arpFilter.connect(arpOut);
    arpOut.connect(this.duck);
    this.arpDelaySend = g(0.3);
    this.arpFilter.connect(this.arpDelaySend);
    this.arpDelaySend.connect(this.delayIn);
    const arpRev = g(0.2);
    this.arpFilter.connect(arpRev);
    arpRev.connect(this.reverbIn);

    // Lead (sin ducking, siempre por encima)
    this.leadFilter = filt("lowpass", 3200, 1.2);
    const leadOut = g(0.9);
    this.leadFilter.connect(leadOut);
    leadOut.connect(this.mix);
    this.leadDelaySend = g(0.35);
    this.leadFilter.connect(this.leadDelaySend);
    this.leadDelaySend.connect(this.delayIn);
    const leadRev = g(0.3);
    this.leadFilter.connect(leadRev);
    leadRev.connect(this.reverbIn);

    // Textura: ruido en bucle filtrado con barrido lento
    const texSrc = ctx.createBufferSource();
    texSrc.buffer = this.noiseBuf;
    texSrc.loop = true;
    const texBP = filt("bandpass", 1600, 0.7);
    this.texGain = g(0);
    texSrc.connect(texBP);
    texBP.connect(this.texGain);
    this.texGain.connect(this.duck);
    const texRev = g(0.5);
    this.texGain.connect(texRev);
    texRev.connect(this.reverbIn);
    const texLfo = lfo(0.04, 700, texBP.frequency);

    const t0 = this.t0;
    [strLfo, chLfo, texSrc, texLfo].forEach((n) => n.start(t0));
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
        lp += (this.rng() * 2 - 1 - lp) * 0.5;
        d[i] = lp * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  /** Automatización por secciones (filtros, delay, textura, risers, fade final). */
  _setupSong() {
    const { t0, barDur } = this;
    this.sections.forEach((sec) => {
      const a = t0 + sec.startBar * barDur;
      const b = t0 + sec.endBar * barDur;
      this.arpFilter.frequency.setValueAtTime(sec.cutoff[0], a);
      this.arpFilter.frequency.exponentialRampToValueAtTime(sec.cutoff[1], b);
      this.arpDelaySend.gain.setTargetAtTime(sec.delay, a, 0.3);
      this.stabDelaySend.gain.setTargetAtTime(sec.delay * 0.6, a, 0.3);
      this.leadDelaySend.gain.setTargetAtTime(sec.delay * 1.1, a, 0.3);
      this.delayFb.forEach((fb) => fb.gain.setTargetAtTime(sec.fb, a, 0.3));
      this.texGain.gain.setTargetAtTime(0, a, 0.5);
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

    // Redoble de claps en el último compás de la sección
    if (sec.fill && bar === sec.endBar - 1 && st >= 8) {
      this._clap(t, 0.2 + (st - 8) * 0.06);
    }

    // Hi-hat cerrado: semicorcheas impares con swing
    if (L.has("hat") && st % 2 === 1) {
      const accent = st === 3 || st === 11 ? 1.35 : 1;
      this._hat(ts, 0.14 * accent * (0.8 + rng() * 0.4), 0.04);
    }

    // Hi-hat abierto en los contratiempos
    if (L.has("openhat") && st % 4 === 2) {
      this._openHat(t, 0.17 * (0.85 + rng() * 0.3));
    }

    // Congas / percusión sincopada
    if (L.has("perc")) {
      const hits = { 3: 392, 6: 294, 11: 330, 14: 262 };
      if (hits[st] && (bar % 2 === 0 || st === 6 || st === 14)) {
        this._conga(ts, hits[st], 0.26 + rng() * 0.08);
      }
    }

    // Bajo analógico en contratiempos, con salto de octava ocasional
    if (L.has("bass") && st % 4 === 2) {
      const up = bar % 2 === 1 && st === 14 ? 12 : 0;
      this._bass(t, prog.root + up, this.stepDur * 1.6, 0.6 + rng() * 0.08);
    }

    // Stabs de acorde sincopados
    if (L.has("stab")) {
      const steps = bar % 2 ? [0, 3, 6, 10, 13] : [0, 3, 6, 10, 12];
      if (steps.includes(st)) this._stab(t, prog.chord, st === 0 ? 0.8 : 0.6, 0.16);
    }

    // Strings: un acorde por compás con solape
    if (L.has("strings") && st === 0) {
      this._strings(t, prog.chord, this.barDur + 1.0);
    }

    // Arpegio en semicorcheas
    if (L.has("arp")) {
      const note = prog.chord[ARP_PATTERN[st]] + 12 + (st % 8 === 7 ? 12 : 0);
      this._arp(ts, note, st % 4 === 0 ? 0.9 : 0.5, this.stepDur * 0.9);
    }

    // Lead melódico
    if (L.has("lead")) {
      const phrase = (bar - sec.startBar) % 8;
      if (sec.leadAlways || phrase < 4) {
        for (const [pst, midi, len] of LEAD[bar % 4]) {
          if (pst === st) this._lead(t, midi, len * this.stepDur * 0.95);
        }
      }
    }
  }

  _duckAt(t) {
    const p = this.duck.gain;
    p.setValueAtTime(0.45, t);
    p.linearRampToValueAtTime(1, t + 0.2);
  }

  // ─────────── Voces ───────────

  _kick(t, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const e = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(165, t);
    o.frequency.exponentialRampToValueAtTime(58, t + 0.04);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.35);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.002);
    e.gain.exponentialRampToValueAtTime(vel * 0.55, t + 0.1);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.48);
    o.connect(e);
    e.connect(this.kickBus);
    o.start(t);
    o.stop(t + 0.52);
    this._noise(t, 0.01, this.kickBus, { type: "bandpass", freq: 3500, q: 0.8, gain: 0.14 * vel });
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

  /** Clap tipo 909: tres ráfagas rápidas de ruido + cola. */
  _clap(t, vel) {
    const opts = { type: "bandpass", freq: 1200, q: 1.3 };
    [0, 0.011, 0.022].forEach((dt) => {
      this._noise(t + dt, 0.012, this.drumBus, { ...opts, gain: vel * 0.9 });
    });
    const tail = this._noise(t + 0.033, 0.2, this.drumBus, { ...opts, gain: vel });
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
    const dur = 0.22;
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

  _crash(t) {
    const e = this._noise(t, 1.8, this.mix, {
      type: "highpass",
      freq: 5000,
      q: 0.7,
      gain: 0.2,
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

  _conga(t, freq, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(freq * 1.4, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.05);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    o.connect(g);
    g.connect(this.drumBus);
    g.connect(this.percSend);
    o.start(t);
    o.stop(t + 0.23);
  }

  /** Bajo: diente de sierra con filtro resonante que se cierra + sub senoidal. */
  _bass(t, midi, dur, vel) {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.Q.value = 6;
    f.frequency.setValueAtTime(1600, t);
    f.frequency.exponentialRampToValueAtTime(260, t + 0.14);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.006);
    e.gain.setValueAtTime(vel, t + dur);
    e.gain.linearRampToValueAtTime(0.0001, t + dur + 0.08);
    f.connect(e);
    e.connect(this.bassBus);
    const saw = ctx.createOscillator();
    saw.type = "sawtooth";
    saw.frequency.value = midiToHz(midi);
    const sawG = ctx.createGain();
    sawG.gain.value = 0.55;
    saw.connect(sawG);
    sawG.connect(f);
    const sub = ctx.createOscillator();
    sub.type = "sine";
    sub.frequency.value = midiToHz(midi);
    const subG = ctx.createGain();
    subG.gain.value = 0.6;
    sub.connect(subG);
    subG.connect(e);
    [saw, sub].forEach((o) => {
      o.start(t);
      o.stop(t + dur + 0.12);
    });
  }

  _stab(t, notes, vel, len) {
    const ctx = this.ctx;
    const pre = ctx.createGain();
    pre.gain.value = 0.06;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.Q.value = 2;
    f.frequency.setValueAtTime(4200, t);
    f.frequency.exponentialRampToValueAtTime(900, t + len);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.004);
    e.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.1);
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
        o.stop(t + len + 0.12);
      }
    }
  }

  /** Strings estilo "Strings of Life": sierras desafinadas con ataque lento. */
  _strings(t, notes, dur) {
    const ctx = this.ctx;
    for (const n of notes) {
      for (const [oct, det, level] of [
        [0, -11, 0.02],
        [0, 0, 0.02],
        [0, 11, 0.02],
        [12, 0, 0.01],
      ]) {
        const o = ctx.createOscillator();
        const e = ctx.createGain();
        o.type = "sawtooth";
        o.frequency.value = midiToHz(n + oct);
        o.detune.value = det;
        e.gain.setValueAtTime(0.0001, t);
        e.gain.linearRampToValueAtTime(level, t + 0.45);
        e.gain.setValueAtTime(level, t + dur - 0.9);
        e.gain.linearRampToValueAtTime(0.0001, t + dur);
        o.connect(e);
        e.connect(this.stringsFilter);
        o.start(t);
        o.stop(t + dur + 0.05);
      }
    }
  }

  _arp(t, midi, vel, len) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const e = ctx.createGain();
    o.type = "square";
    o.frequency.value = midiToHz(midi);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(0.1 * vel, t + 0.002);
    e.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(e);
    e.connect(this.arpFilter);
    o.start(t);
    o.stop(t + len + 0.02);
  }

  /** Lead: sierra + cuadrada ligeramente desafinadas, con vibrato. */
  _lead(t, midi, dur) {
    const ctx = this.ctx;
    const e = ctx.createGain();
    const level = 0.1;
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(level, t + 0.02);
    e.gain.setValueAtTime(level, t + dur);
    e.gain.linearRampToValueAtTime(0.0001, t + dur + 0.14);
    e.connect(this.leadFilter);
    const vib = ctx.createOscillator();
    vib.frequency.value = 5.3;
    const vibAmt = ctx.createGain();
    vibAmt.gain.value = 9; // cents
    vib.connect(vibAmt);
    vib.start(t);
    vib.stop(t + dur + 0.16);
    [
      ["sawtooth", 0, 1],
      ["square", 8, 0.5],
    ].forEach(([type, det, gain]) => {
      const o = ctx.createOscillator();
      const og = ctx.createGain();
      o.type = type;
      o.frequency.value = midiToHz(midi);
      o.detune.value = det;
      og.gain.value = gain;
      vibAmt.connect(o.detune);
      o.connect(og);
      og.connect(e);
      o.start(t);
      o.stop(t + dur + 0.16);
    });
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
