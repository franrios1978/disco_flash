/**
 * dub-techno-steel.js — Dub Techno "Steel": frío, metálico e hipnótico, generado con Web Audio API.
 *
 * Duración: 126 compases a 126 BPM = 240 s (4:00) + cola de delay/reverb de 8 s.
 * Tonalidad: Do menor (Cm7 · Cm7 · Abmaj7 · Gm7).
 * Carácter: kick seco y contundente, stabs de acorde con filtro muy resonante, pings metálicos,
 *           rim y toms con delays de feedback alto (5/16 y 3/16, ritmo cruzado), bajo pulsante en
 *           contratiempos y vapor de ruido que "respira". Minimalista y rítmico.
 *
 * USO BÁSICO (tiempo real) — misma API que el resto de temas:
 *   import { DubTechnoSteel } from './dub-techno-steel.js';
 *   const track = new DubTechnoSteel({ volume: 0.8, onEnded: (completed) => {} });
 *   await track.start();      // debe llamarse desde un gesto del usuario (click)
 *   track.pause(); track.resume();
 *   track.stop();
 *   track.position;           // segundos transcurridos
 *   track.currentSection;     // nombre de la sección actual ('Intro', 'Pulse'...)
 *   track.analyser;           // AnalyserNode para visualizadores
 *   track.setVolume(0.5);
 *
 * USO CON TU PROPIO AudioContext / DESTINO:
 *   new DubTechnoSteel({ context: miCtx, destination: miNodoGain });
 *
 * EXPORTAR A WAV (render offline, más rápido que el tiempo real):
 *   const buffer = await DubTechnoSteel.renderToBuffer();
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
  bpm: 126,
  seed: 33,
  volume: 0.8,
  swing: 0.04, // retraso mínimo de las semicorcheas impares (fracción de semicorchea)
  tailSeconds: 8, // cola tras el último compás (delay + reverb)
  lookahead: 0.6, // segundos que se programan por adelantado
  tickMs: 250, // frecuencia del scheduler
};

const STEPS_PER_BAR = 16; // semicorcheas

// Progresión de 4 compases. `root` es la nota del bajo; `chord`, el voicing de stabs y pings.
const PROGRESSION = [
  { root: 36, chord: [51, 55, 58, 60] }, // Cm7
  { root: 36, chord: [51, 55, 58, 60] }, // Cm7
  { root: 32, chord: [56, 60, 63, 67] }, // Abmaj7
  { root: 31, chord: [50, 55, 58, 62] }, // Gm7
];

// Arreglo. layers: capas activas; cut: apertura base del filtro del stab (inicio→fin de la sección);
// delay/fb: envío y feedback del delay; tex: nivel del vapor de ruido.
const SECTIONS = [
  {
    name: "Intro",
    bars: 8,
    layers: ["kick", "tick", "texture"],
    cut: [900, 1200],
    delay: 0.3,
    fb: 0.5,
    tex: 0.08,
  },
  {
    name: "Pulse",
    bars: 8,
    layers: ["kick", "tick", "bass", "texture"],
    cut: [1000, 1400],
    delay: 0.35,
    fb: 0.55,
    tex: 0.08,
  },
  {
    name: "Chord",
    bars: 16,
    layers: ["kick", "hat", "bass", "stab", "texture"],
    cut: [1200, 1800],
    delay: 0.45,
    fb: 0.62,
    tex: 0.07,
  },
  {
    name: "Steel",
    bars: 16,
    layers: ["kick", "hat", "rim", "ping", "bass", "stab", "texture"],
    cut: [1500, 2400],
    delay: 0.5,
    fb: 0.66,
    tex: 0.06,
  },
  {
    name: "Echo",
    bars: 16,
    layers: ["rim", "ping", "stab", "texture"],
    cut: [1800, 3200],
    delay: 0.85,
    fb: 0.8,
    tex: 0.12,
  },
  {
    name: "Machine",
    bars: 24,
    layers: ["kick", "hat", "rim", "ping", "tom", "bass", "stab", "texture"],
    cut: [2000, 3000],
    delay: 0.5,
    fb: 0.68,
    tex: 0.05,
  },
  {
    name: "Rust",
    bars: 16,
    layers: ["kick", "hat", "rim", "tom", "bass", "stab", "texture"],
    cut: [1600, 900],
    delay: 0.55,
    fb: 0.7,
    tex: 0.06,
  },
  {
    name: "Outro 1",
    bars: 12,
    layers: ["kick", "hat", "bass", "stab"],
    cut: [1200, 800],
    delay: 0.6,
    fb: 0.72,
    tex: 0.06,
  },
  {
    name: "Outro 2",
    bars: 10,
    layers: ["stab", "ping", "texture"],
    cut: [900, 500],
    delay: 0.9,
    fb: 0.82,
    tex: 0.1,
  },
];

// ───────────────────────────── Motor ─────────────────────────────

export class DubTechnoSteel {
  /**
   * @param {object} [opts]
   * @param {BaseAudioContext} [opts.context]  Contexto propio (si no, se crea al llamar a start()).
   * @param {AudioNode} [opts.destination]     Nodo de salida (por defecto context.destination).
   * @param {number} [opts.bpm=126]  Ojo: cambiar el BPM cambia la duración total.
   * @param {number} [opts.seed=33]
   * @param {number} [opts.volume=0.8]
   * @param {number} [opts.swing=0.04]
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
    const probe = new DubTechnoSteel({ ...o, context: {} });
    const total = probe.duration + o.tailSeconds;
    const ctx = new OfflineAudioContext(2, Math.ceil(total * sr), sr);
    const eng = new DubTechnoSteel({ ...o, context: ctx });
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
    this.comp.threshold.value = -14;
    this.comp.knee.value = 16;
    this.comp.ratio.value = 3.5;
    this.comp.attack.value = 0.005;
    this.comp.release.value = 0.18;
    this.out = g(this.opts.volume);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.mix.connect(subCut);
    subCut.connect(this.comp);
    this.comp.connect(this.out);
    this.out.connect(this.analyser);
    this.analyser.connect(this.opts.destination || ctx.destination);

    // Reverb media y fría
    this.reverbIn = g(1);
    const conv = ctx.createConvolver();
    conv.buffer = this._makeImpulse(2.8, 2.4);
    const reverbOut = g(0.4);
    this.reverbIn.connect(conv);
    conv.connect(reverbOut);
    reverbOut.connect(this.mix);

    // Delay cruzado: 3/16 (izq) y 5/16 (der), feedback alto con LP + HP en el lazo
    this.delayIn = g(1);
    const delayOut = g(0.85);
    delayOut.connect(this.mix);
    const delayToRev = g(0.2);
    delayOut.connect(delayToRev);
    delayToRev.connect(this.reverbIn);
    this.delayFb = [];
    [
      [this.beat * 0.75, -0.8],
      [this.beat * 1.25, 0.8],
    ].forEach(([time, pan]) => {
      const d = ctx.createDelay(4);
      d.delayTime.value = time;
      const lp = filt("lowpass", 2800, 0.5);
      const hp = filt("highpass", 220, 0.7);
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

    // Kick seco con saturación
    this.kickBus = g(1);
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    const norm = Math.tanh(2);
    for (let i = 0; i < 1024; i++) curve[i] = Math.tanh((i / 512 - 1) * 2) / norm;
    shaper.curve = curve;
    shaper.oversample = "2x";
    this.kickBus.connect(shaper);
    shaper.connect(this.mix);

    // Percusión seca; rim, toms y pings van muy cargados al delay
    this.drumBus = g(0.85);
    this.drumBus.connect(this.mix);
    const drumRev = g(0.15);
    this.drumBus.connect(drumRev);
    drumRev.connect(this.reverbIn);
    this.percSend = g(0.55);
    this.percSend.connect(this.delayIn);

    // "Sidechain" falso
    this.duck = g(1);
    this.duck.connect(this.mix);

    // Bajo
    this.bassBus = g(1);
    this.bassBus.connect(this.duck);

    // Stabs resonantes
    this.stabBus = g(1);
    this.stabBus.connect(this.duck);
    this.stabDelaySend = g(0.4);
    this.stabBus.connect(this.stabDelaySend);
    this.stabDelaySend.connect(this.delayIn);
    const stabRev = g(0.2);
    this.stabBus.connect(stabRev);
    stabRev.connect(this.reverbIn);

    // Pings metálicos
    this.pingBus = g(1);
    this.pingBus.connect(this.mix);
    const pingDelay = g(0.6);
    this.pingBus.connect(pingDelay);
    pingDelay.connect(this.delayIn);
    const pingRev = g(0.4);
    this.pingBus.connect(pingRev);
    pingRev.connect(this.reverbIn);

    // Vapor de ruido que "respira": HP + compuerta con LFO lento
    const texSrc = ctx.createBufferSource();
    texSrc.buffer = this.noiseBuf;
    texSrc.loop = true;
    const texHP = filt("highpass", 4500, 0.7);
    const texGate = g(0.5);
    this.texGain = g(0);
    texSrc.connect(texHP);
    texHP.connect(texGate);
    texGate.connect(this.texGain);
    this.texGain.connect(this.duck);
    const texRev = g(0.3);
    this.texGain.connect(texRev);
    texRev.connect(this.reverbIn);
    const texLfo = lfo(0.23, 0.5, texGate.gain);

    const t0 = this.t0;
    [texSrc, texLfo].forEach((n) => n.start(t0));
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
        lp += (this.rng() * 2 - 1 - lp) * 0.4;
        d[i] = lp * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  /** Automatización por secciones (delay, feedback, vapor, fade final). */
  _setupSong() {
    const { t0, barDur } = this;
    this.sections.forEach((sec) => {
      const a = t0 + sec.startBar * barDur;
      this.stabDelaySend.gain.setTargetAtTime(sec.delay, a, 0.3);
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
    const ts = st % 2 === 1 ? t + this.opts.swing * this.stepDur : t;
    const sec = this.sections[this.barToSection[bar]];
    const L = sec.layers;
    const prog = PROGRESSION[bar % 4];
    const rng = this.rng;

    // Kick seco a negras
    if (L.has("kick") && st % 4 === 0) {
      this._kick(t, 0.95);
      this._duckAt(t);
    }

    // Ticks de la intro: un golpe suave en los contratiempos
    if (L.has("tick") && st % 4 === 2) {
      this._hat(t, 0.09, 0.025);
    }

    // Hi-hat: contratiempo marcado y semicorcheas suaves entre medias
    if (L.has("hat")) {
      if (st % 4 === 2) this._hat(t, 0.2 * (0.85 + rng() * 0.3), 0.035);
      else if (st % 2 === 1) this._hat(ts, 0.08 * (0.8 + rng() * 0.4), 0.025);
    }

    // Rim con eco cruzado
    if (L.has("rim") && (st === 7 || (st === 14 && bar % 2 === 1))) {
      this._rim(t, 0.4 + rng() * 0.08);
    }

    // Ping metálico sobre una nota del acorde
    if (L.has("ping") && bar % 2 === 0 && (st === 5 || st === 13)) {
      this._ping(
        ts,
        prog.chord[((bar / 2 + (st === 13 ? 2 : 0)) % prog.chord.length) | 0] + 24,
        0.5,
      );
    }

    // Toms graves
    if (L.has("tom")) {
      if (bar % 2 === 1 && st === 9) this._tom(ts, 110, 0.45);
      if (bar % 4 === 3 && st === 15) this._tom(ts, 98, 0.4);
    }

    // Bajo pulsante en contratiempos
    if (L.has("bass")) {
      if (st % 4 === 2) this._bass(t, prog.root, this.stepDur * 1.3, 0.6);
      else if (bar % 4 === 3 && st === 15) this._bass(ts, prog.root + 12, this.stepDur * 0.8, 0.45);
    }

    // Stabs resonantes: la apertura del filtro sigue la sección
    if (L.has("stab")) {
      const steps = [2, 5, 11];
      if (bar % 4 === 3) steps.push(14);
      if (steps.includes(st)) {
        const cut = sec.cut[0] + (sec.cut[1] - sec.cut[0]) * ((bar - sec.startBar) / sec.bars);
        this._stab(ts, prog.chord, st === 2 ? 0.9 : 0.65, 0.14, cut);
      }
    }
  }

  _duckAt(t) {
    const p = this.duck.gain;
    p.setValueAtTime(0.55, t);
    p.linearRampToValueAtTime(1, t + 0.16);
  }

  // ─────────── Voces ───────────

  _kick(t, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const e = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(52, t + 0.04);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.3);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.002);
    e.gain.exponentialRampToValueAtTime(vel * 0.5, t + 0.09);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    o.connect(e);
    e.connect(this.kickBus);
    o.start(t);
    o.stop(t + 0.43);
    this._noise(t, 0.01, this.kickBus, { type: "bandpass", freq: 3200, q: 0.8, gain: 0.22 * vel });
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
    this._noise(t, dur, this.drumBus, { type: "highpass", freq: 9500, q: 0.7, gain: vel });
  }

  _rim(t, vel) {
    const ctx = this.ctx;
    const e = this._noise(t, 0.045, this.drumBus, {
      type: "bandpass",
      freq: 2800,
      q: 8,
      gain: vel,
    });
    e.connect(this.percSend);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.value = 1100;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel * 0.35, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    o.connect(g);
    g.connect(this.drumBus);
    g.connect(this.percSend);
    o.start(t);
    o.stop(t + 0.08);
  }

  _tom(t, freq, vel) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(freq * 1.5, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.06);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g);
    g.connect(this.drumBus);
    g.connect(this.percSend);
    o.start(t);
    o.stop(t + 0.28);
  }

  /** Ping metálico: seno agudo con un parcial inarmónico y decaimiento corto. */
  _ping(t, midi, vel) {
    const ctx = this.ctx;
    const f = midiToHz(midi);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel * 0.14, t + 0.002);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    e.connect(this.pingBus);
    [
      [1, 1],
      [2.76, 0.4],
    ].forEach(([ratio, gain]) => {
      const o = ctx.createOscillator();
      const og = ctx.createGain();
      o.type = "sine";
      o.frequency.value = f * ratio;
      og.gain.value = gain;
      o.connect(og);
      og.connect(e);
      o.start(t);
      o.stop(t + 0.22);
    });
  }

  /** Bajo pulsante: seno + triángulo con filtro, ataque y corte limpios. */
  _bass(t, midi, dur, vel) {
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 220;
    lp.Q.value = 1;
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.005);
    e.gain.setValueAtTime(vel, t + dur);
    e.gain.linearRampToValueAtTime(0.0001, t + dur + 0.06);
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

  /** Stab: acorde de sierras por un filtro muy resonante cuyo barrido "canta" en cada golpe. */
  _stab(t, notes, vel, len, cut) {
    const ctx = this.ctx;
    const pre = ctx.createGain();
    pre.gain.value = 0.035;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.Q.value = 9;
    f.frequency.setValueAtTime(cut * 1.8, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(250, cut * 0.18), t + len);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(vel, t + 0.002);
    e.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.1);
    pre.connect(f);
    f.connect(e);
    e.connect(this.stabBus);
    for (const n of notes) {
      for (const d of [-5, 5]) {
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
