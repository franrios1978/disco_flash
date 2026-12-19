import { strobeStageStyles } from "../styles/strobe-stage.css.js";

const FLASH_DECAY = 0.18;
const WAVE_DECAY = 0.26;
const DUB_DELAYS = [0, 0.75, 1.5];
const BEATS_PER_BAR = 4;
const BAR_DECAY = 0.34;
const KICK_FLUX_FLOOR = 0.02;
const KICK_FLUX_RATIO = 2.2;
const KICK_BASELINE_RATE = 0.05;
const KICK_REFRACTORY_BEATS = 0.8;
const KICK_TIMEOUT_BARS = 0.45;
const KICK_LOW_MIN = 0.28;
const KICK_BEAT_WINDOW = 0.08;
const MAX_FLASH_HZ = 10;

const level = (value) => Math.max(0, Math.min(1, Number(value) || 0)).toFixed(3);
const SECTION_GAIN = {
  Intro: 0.55,
  Build: 0.75,
  Groove: 0.9,
  Deep: 0.85,
  Breakdown: 0.45,
  Main: 1,
  Peak: 1,
  "Outro 1": 0.65,
  "Outro 2": 0.45,
};

export class StrobeStage extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.track = null;
    this.active = false;
    this.enabled = true;
    this.intensity = 1;
    this.frame = 0;
    this.bound = false;
    this.frequencyData = null;
    this.lowSpectrum = null;
    this.low = 0;
    this.mid = 0;
    this.high = 0;
    this.rawLow = 0;
    this.groove = 0;
    this.kickFlux = 0;
    this.kickBaseline = 0;
    this.kickPulse = 0;
    this.kickActive = false;
    this.kickStarted = false;
    this.lastKick = -Infinity;
    this.lastTime = 0;
    this.hues = [188, 320, 266];
    this.kickGate = { low: KICK_LOW_MIN, flux: KICK_FLUX_FLOOR, ratio: KICK_FLUX_RATIO };
    this.firstKickAt = 0;
    this.fuseProgress = 0;
    this.section = "";
    this.sectionGain = 1;
    this.smoothedSection = 1;
    this.reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.onVisibility = () => this.handleVisibility();
    this.onReducedChange = () => this.render();
  }

  connectedCallback() {
    if (!this.bound) {
      this.bound = true;
      this.shadowRoot.adoptedStyleSheets = [strobeStageStyles];
      this.shadowRoot.setHTMLUnsafe(`
        <div class="stage" aria-hidden="true">
          <div class="grid"></div>
          <div class="orb"></div>
          <div class="vignette"></div>
          <div class="waves">
            <div class="wave wave-a"></div>
            <div class="wave wave-b"></div>
            <div class="wave wave-c"></div>
          </div>
          <div class="kaleido">
            <div class="tunnel tunnel-a"></div>
            <div class="tunnel tunnel-b"></div>
            <div class="core"></div>
          </div>
          <div class="ring"></div>
          <div class="burst"></div>
          <div class="flash"></div>
          <canvas class="fx" aria-hidden="true"></canvas>
        </div>
      `);
      this.canvas = this.shadowRoot.querySelector(".fx");
      this.ctx2d = this.canvas?.getContext("2d") ?? null;
    }
    document.addEventListener("visibilitychange", this.onVisibility);
    this.reduced.addEventListener?.("change", this.onReducedChange);
  }

  disconnectedCallback() {
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.reduced.removeEventListener?.("change", this.onReducedChange);
    this.stopLoop();
  }

  setTrack(track) {
    this.track = track;
    this.frequencyData = null;
    this.lowSpectrum = null;
    this.low = 0;
    this.mid = 0;
    this.high = 0;
    this.rawLow = 0;
    this.groove = 0;
    this.kickFlux = 0;
    this.kickBaseline = 0;
    this.kickPulse = 0;
    this.kickActive = false;
    this.kickStarted = false;
    this.lastKick = -Infinity;
    this.lastTime = 0;
    this.section = "";
    this.sectionGain = 1;
    this.smoothedSection = 1;
    const hues = track?.hues;
    this.hues = Array.isArray(hues) && hues.length >= 3 ? hues.slice(0, 3) : [188, 320, 266];
    const gate = track?.kickGate;
    this.kickGate = {
      low: Number.isFinite(gate?.low) ? gate.low : KICK_LOW_MIN,
      flux: Number.isFinite(gate?.flux) ? gate.flux : KICK_FLUX_FLOOR,
      ratio: Number.isFinite(gate?.ratio) ? gate.ratio : KICK_FLUX_RATIO,
    };
    const firstKickAt = Number(track?.firstKickAt);
    this.firstKickAt = Number.isFinite(firstKickAt) && firstKickAt > 0 ? firstKickAt : 0;
    this.fuseProgress = this.firstKickAt > 0 ? 0 : 1;
    this.kickStarted = this.firstKickAt <= 0;
    this.clearFx();
    if (!track) this.resetVisuals();
  }

  setActive(active) {
    this.active = Boolean(active);
    if (this.active) this.startLoop();
    else this.stopLoop();
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (this.enabled) this.startLoop();
    else this.stopLoop();
  }

  setIntensity(value) {
    const next = Number(value);
    this.intensity = Number.isFinite(next) ? Math.max(0, Math.min(1, next)) : 0;
  }

  startLoop() {
    if (this.frame || !this.active || !this.enabled || !this.track || document.hidden) return;
    this.frame = requestAnimationFrame(() => this.tick());
  }

  stopLoop() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.resetVisuals();
  }

  tick() {
    this.frame = 0;
    if (!this.active || !this.enabled || !this.track || document.hidden) return;
    this.render();
    this.startLoop();
  }

  render() {
    if (!this.track || !this.enabled || document.hidden) {
      this.resetVisuals();
      return;
    }

    const bpm = Number(this.track.bpm) || 120;
    const beatDuration = 60 / bpm;
    const now = Math.max(0, this.track.position);
    const beat = now / beatDuration;
    const beatPhase = beat - Math.floor(beat);
    const sinceBeat = beatPhase * beatDuration;
    const decay = Math.exp(-sinceBeat / FLASH_DECAY) ** 0.65;
    const sinceBar = (beat % BEATS_PER_BAR) * beatDuration;
    const accent = Math.exp(-sinceBar / BAR_DECAY) ** 1.35;
    const motion = this.reduced.matches ? 0.55 : 1;
    const section = this.track.currentSection || "";
    this.section = section;
    this.sectionGain = SECTION_GAIN[section] ?? 0.85;
    this.smoothedSection += (this.sectionGain - this.smoothedSection) * 0.04;
    const sectionGain = this.smoothedSection;

    this.updateEnergy();
    this.fuseProgress = this.firstKickAt > 0 ? Math.max(0, Math.min(1, now / this.firstKickAt)) : 1;
    if (!this.kickStarted && this.firstKickAt > 0 && now >= this.firstKickAt - 0.02) {
      this.kickStarted = true;
      this.kickPulse = Math.max(this.kickPulse, 0.85);
    }
    this.updateKick(
      now,
      beatDuration,
      this.track.hasKick !== false,
      Math.min(sinceBeat, beatDuration - sinceBeat) <= KICK_BEAT_WINDOW,
    );

    const flashRate = bpm / 60;
    const flashSafe = this.reduced.matches || flashRate > MAX_FLASH_HZ ? 0.45 : 1;
    const beatFlash = Math.min(
      1,
      decay * (0.42 + accent * 0.5) * this.intensity * motion * sectionGain * flashSafe,
    );
    const flash = this.kickStarted ? beatFlash : 0;
    const kick = Math.min(
      0.8,
      this.kickPulse * this.intensity * motion * (0.65 + sectionGain * 0.35),
    );
    const waves = DUB_DELAYS.map(
      (delay) => this.waveAt(beat, delay, beatDuration) * motion * (0.55 + sectionGain * 0.45),
    );
    this.setVisuals(flash, waves, accent, beat, motion, kick, sectionGain);
    this.drawFx(beat, accent, motion, kick, sectionGain);
  }

  updateEnergy() {
    const analyser = this.track?.analyser;
    if (!analyser) {
      this.low *= 0.9;
      this.mid *= 0.9;
      this.high *= 0.9;
      this.rawLow = 0;
      this.groove *= 0.9;
      this.kickFlux = 0;
      return;
    }

    if (!this.frequencyData || this.frequencyData.length !== analyser.frequencyBinCount) {
      this.frequencyData = new Uint8Array(analyser.frequencyBinCount);
      this.lowSpectrum = null;
    }
    analyser.getByteFrequencyData(this.frequencyData);

    const data = this.frequencyData;
    const bins = data.length;
    const lowEnd = Math.max(2, Math.floor(bins * 0.03));
    if (!this.lowSpectrum || this.lowSpectrum.length !== lowEnd) {
      this.lowSpectrum = new Uint8Array(lowEnd);
      this.lowSpectrum.set(data.subarray(0, lowEnd));
    }

    let flux = 0;
    for (let i = 1; i < lowEnd; i += 1) {
      const rise = data[i] - this.lowSpectrum[i];
      if (rise > 0) flux += rise;
      this.lowSpectrum[i] = data[i];
    }
    this.kickFlux = flux / ((lowEnd - 1) * 255);

    const lowTarget = Math.min(1, this.bandEnergy(1, lowEnd) * 2.6);
    const midTarget = Math.min(1, this.bandEnergy(lowEnd, Math.floor(bins * 0.22)) * 2.4);
    this.rawLow = lowTarget;
    const highTarget = Math.min(
      1,
      this.bandEnergy(Math.floor(bins * 0.38), Math.floor(bins * 0.82)) * 3.4,
    );
    this.low += (lowTarget - this.low) * 0.18;
    this.mid += (midTarget - this.mid) * 0.16;
    this.high += (highTarget - this.high) * 0.18;
    this.groove += (Math.min(1, highTarget * 1.15) - this.groove) * 0.1;
  }

  updateKick(now, beatDuration, kickLayer, nearBeat) {
    const dt = Math.max(0, now - this.lastTime);
    this.lastTime = now;
    this.kickPulse *= Math.exp(-dt / FLASH_DECAY);
    this.kickBaseline += (this.kickFlux - this.kickBaseline) * KICK_BASELINE_RATE;

    if (!kickLayer) {
      this.kickPulse = 0;
      this.kickActive = false;
      this.lastKick = -Infinity;
      return;
    }

    const threshold = Math.max(this.kickGate.flux, this.kickBaseline * this.kickGate.ratio);
    if (
      nearBeat &&
      this.rawLow > this.kickGate.low &&
      this.kickFlux > threshold &&
      now - this.lastKick > beatDuration * KICK_REFRACTORY_BEATS
    ) {
      this.lastKick = now;
      this.kickPulse = 1;
      this.kickStarted = true;
    }
    this.kickActive = now - this.lastKick <= beatDuration * BEATS_PER_BAR * KICK_TIMEOUT_BARS;
    if (!this.kickActive) this.kickPulse = 0;
  }

  bandEnergy(from, to) {
    const data = this.frequencyData;
    if (!data || to <= from) return 0;
    let sum = 0;
    let count = 0;
    const end = Math.min(to, data.length);
    for (let i = Math.max(0, from); i < end; i += 1) {
      sum += data[i];
      count += 1;
    }
    return count ? sum / count / 255 : 0;
  }

  waveAt(beat, delay, beatDuration) {
    const local = beat - delay;
    const phase = local - Math.floor(local);
    return Math.exp(-(phase * beatDuration) / WAVE_DECAY);
  }

  setVisuals(flash, waves, accent = 0, beat = 0, motion = 1, kick = 0, sectionGain = 1) {
    const style = this.style;
    const live = this.kickStarted;
    const pulse = live ? accent : 0;
    const energy = live ? this.low : 0;
    const groove = live ? this.groove : 0;
    const high = live ? this.high : 0;
    const mid = live ? this.mid : 0;
    const spinBase = beat * (4 + sectionGain * 5) * motion;
    const spin = spinBase + pulse * 18 * motion;
    const breathe = (energy * 0.45 + mid * 0.2 + groove * 0.5) * motion * sectionGain;
    const tunnelScale = 0.82 + pulse * 0.26 * motion + breathe * 0.18;
    const coreScale = 0.48 + pulse * 1.1 * motion + kick * 0.18 + breathe * 0.28;

    style.setProperty("--flash", level(flash));
    style.setProperty("--kick", level(kick));
    style.setProperty("--energy", level(energy));
    style.setProperty("--high", level(high));
    style.setProperty("--accent", level(pulse));
    style.setProperty("--twist", `${spin.toFixed(2)}deg`);
    style.setProperty("--mirror-twist", `${(-spin * 0.72).toFixed(2)}deg`);
    style.setProperty("--tunnel-scale", tunnelScale.toFixed(3));
    style.setProperty("--mirror-scale", (tunnelScale * 0.92).toFixed(3));
    style.setProperty("--core-scale", coreScale.toFixed(3));
    style.setProperty(
      "--kaleido-opacity",
      level((0.22 + pulse * 0.38 + high * 0.14 + breathe * 0.28) * motion * sectionGain),
    );
    const [hA, hB, hC] = this.hues;
    const fuse = this.fuseProgress;
    const preDrift = live ? 0 : fuse * 32;
    const drift =
      (energy * 28 + mid * 18 + pulse * 24 + Math.sin(beat * 0.08) * 18) * motion + preDrift;
    const saturation = (live ? 62 + high * 28 * motion + sectionGain * 8 : 24 + fuse * 26).toFixed(
      1,
    );
    const lightness = (live ? 52 + pulse * 16 * motion + sectionGain * 6 : 22 + fuse * 14).toFixed(
      1,
    );
    style.setProperty("--kaleido-hue-a", ((hA + drift) % 360).toFixed(1));
    style.setProperty("--kaleido-hue-b", ((hB + drift * 0.6 + 120) % 360).toFixed(1));
    style.setProperty("--kaleido-hue-c", ((hC + drift * 0.3 + 60) % 360).toFixed(1));
    style.setProperty("--kaleido-sat", `${saturation}%`);
    style.setProperty("--kaleido-light", `${lightness}%`);
    const ringScale = live ? 0.84 + flash * 0.14 + pulse * 0.34 * motion : 1.35 - fuse * 0.45;
    style.setProperty("--ring-scale", ringScale.toFixed(3));
    style.setProperty(
      "--ring-opacity",
      level(live ? (flash * 0.3 + pulse * 0.72) * motion * sectionGain : 0.18 + fuse * 0.45),
    );
    style.setProperty("--grid-size", `${(46 + energy * 16 + breathe * 10).toFixed(1)}px`);
    style.setProperty("--tilt", `${(63 - energy * 9 - breathe * 5).toFixed(1)}deg`);

    for (const [index, wave] of waves.entries()) {
      const suffix = ["a", "b", "c"][index];
      const value = live ? wave : 0;
      style.setProperty(`--wave-scale-${suffix}`, (0.5 + value * 6.2).toFixed(2));
      style.setProperty(
        `--wave-opacity-${suffix}`,
        level((value * 0.62 + breathe * 0.12) * sectionGain),
      );
    }
  }

  drawFx(beat, accent, motion, kick, sectionGain) {
    const ctx = this.ctx2d;
    const canvas = this.canvas;
    if (!ctx || !canvas) return;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const w = Math.floor(canvas.clientWidth * dpr);
    const h = Math.floor(canvas.clientHeight * dpr);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.globalCompositeOperation = "source-over";
    const fade = this.kickStarted ? 0.16 + (1 - sectionGain) * 0.08 : 0.2;
    ctx.fillStyle = `rgba(4, 5, 10, ${fade})`;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "lighter";

    const cx = w * 0.5;
    const cy = h * 0.46;
    const base = Math.min(w, h) * (0.08 + accent * 0.05 + this.mid * 0.06);
    const rays = this.reduced.matches ? 10 : 18;
    const hue = (this.hues[0] + beat * 10) % 360;

    if (!this.kickStarted) {
      const spin = beat * 0.7 * motion;
      const fuse = this.fuseProgress;
      const outer = Math.min(w, h) * 0.52;
      const inner = base * 0.18;
      const turns = 4.2;
      const steps = 320;
      const head = 0.06 + fuse * 0.94;

      for (let i = 1; i <= steps; i += 1) {
        const t = i / steps;
        if (t > head) break;
        const p = (i - 1) / steps;
        const a0 = spin + p * Math.PI * 2 * turns;
        const a1 = spin + t * Math.PI * 2 * turns;
        const r0 = outer - p * (outer - inner);
        const r1 = outer - t * (outer - inner);
        const glow = 0.04 + t * (0.18 + fuse * 0.55);
        ctx.strokeStyle = `hsla(${(hue + t * 120) % 360} 90% ${34 + t * 40}% / ${glow})`;
        ctx.lineWidth = 1 + t * (2.8 + fuse * 2.2);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0);
        ctx.lineTo(cx + Math.cos(a1) * r1, cy + Math.sin(a1) * r1);
        ctx.stroke();
      }

      const ha = spin + head * Math.PI * 2 * turns;
      const hr = outer - head * (outer - inner);
      const hx = cx + Math.cos(ha) * hr;
      const hy = cy + Math.sin(ha) * hr;
      const core = ctx.createRadialGradient(hx, hy, 0, hx, hy, base * (0.5 + fuse * 0.7));
      core.addColorStop(0, `hsla(${(hue + head * 120) % 360} 100% 78% / ${0.35 + fuse * 0.45})`);
      core.addColorStop(1, "hsla(0 0% 0% / 0)");
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(hx, hy, base * (0.5 + fuse * 0.7), 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((beat * 0.12 * motion * Math.PI) / 2);
    for (let i = 0; i < rays; i += 1) {
      const a = (i / rays) * Math.PI * 2;
      const len = base * (1.4 + this.high * 2.2 + kick * 0.6);
      const x = Math.cos(a) * base * 0.6;
      const y = Math.sin(a) * base * 0.6;
      ctx.strokeStyle = `hsla(${(hue + i * 7) % 360} 85% 68% / ${0.03 + accent * 0.08 + this.high * 0.05})`;
      ctx.lineWidth = 1 + this.high * 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(Math.cos(a) * (base * 0.6 + len), Math.sin(a) * (base * 0.6 + len));
      ctx.stroke();
    }
    ctx.restore();

    ctx.strokeStyle = `hsla(${this.hues[1]} 80% 70% / ${0.04 + kick * 0.12})`;
    ctx.lineWidth = 1.5 + kick * 2;
    ctx.beginPath();
    ctx.arc(cx, cy, base * (1.1 + kick * 0.9), 0, Math.PI * 2);
    ctx.stroke();
  }

  clearFx() {
    const ctx = this.ctx2d;
    const canvas = this.canvas;
    if (!ctx || !canvas) return;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  resetVisuals() {
    this.low = 0;
    this.mid = 0;
    this.high = 0;
    this.rawLow = 0;
    this.groove = 0;
    this.kickPulse = 0;
    this.kickActive = false;
    this.lastTime = Math.max(0, this.track?.position ?? 0);
    this.clearFx();
    this.setVisuals(0, [0, 0, 0], 0, 0, 1, 0, this.smoothedSection || 1);
  }

  handleVisibility() {
    if (document.hidden) this.stopLoop();
    else this.startLoop();
  }
}
