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

const level = (value) => Math.max(0, Math.min(1, Number(value) || 0)).toFixed(3);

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
        </div>
      `);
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
    const motion = this.reduced.matches ? 0.75 : 1;

    this.updateEnergy();
    this.updateKick(
      now,
      beatDuration,
      this.track.hasKick !== false,
      Math.min(sinceBeat, beatDuration - sinceBeat) <= KICK_BEAT_WINDOW,
    );

    const beatFlash = Math.min(1, decay * (0.48 + accent * 0.52) * this.intensity * motion);
    const flash = this.kickStarted ? beatFlash : 0;
    const kick = this.kickPulse * this.intensity * motion;
    const waves = DUB_DELAYS.map((delay) => this.waveAt(beat, delay, beatDuration) * motion);
    this.setVisuals(flash, waves, accent, beat, motion, kick);
  }

  updateEnergy() {
    const analyser = this.track?.analyser;
    if (!analyser) {
      this.low *= 0.9;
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
    this.rawLow = lowTarget;
    const highTarget = Math.min(
      1,
      this.bandEnergy(Math.floor(bins * 0.38), Math.floor(bins * 0.82)) * 3.4,
    );
    this.low += (lowTarget - this.low) * 0.18;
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

    const threshold = Math.max(KICK_FLUX_FLOOR, this.kickBaseline * KICK_FLUX_RATIO);
    if (
      nearBeat &&
      this.rawLow > KICK_LOW_MIN &&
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

  setVisuals(flash, waves, accent = 0, beat = 0, motion = 1, kick = 0) {
    const style = this.style;
    const spin = (beat * 6 + accent * 16) * motion;
    const breathe = (this.low * 0.45 + this.groove * 0.55) * motion;
    const tunnelScale = 0.84 + accent * 0.24 * motion + breathe * 0.16;
    const coreScale = 0.5 + accent * 1.15 * motion + kick * 0.2 + breathe * 0.26;

    style.setProperty("--flash", level(flash));
    style.setProperty("--kick", level(kick));
    style.setProperty("--energy", level(this.low));
    style.setProperty("--high", level(this.high));
    style.setProperty("--accent", level(accent));
    style.setProperty("--twist", `${spin.toFixed(2)}deg`);
    style.setProperty("--mirror-twist", `${(-spin * 0.72).toFixed(2)}deg`);
    style.setProperty("--tunnel-scale", tunnelScale.toFixed(3));
    style.setProperty("--mirror-scale", (tunnelScale * 0.92).toFixed(3));
    style.setProperty("--core-scale", coreScale.toFixed(3));
    style.setProperty(
      "--kaleido-opacity",
      level((0.3 + accent * 0.45 + this.high * 0.12 + breathe * 0.22) * motion),
    );
    const hue =
      188 + (this.low * 58 + this.groove * 18 + accent * 26 + Math.sin(beat * 0.08) * 22) * motion;
    const saturation = 70 + this.high * 26 * motion;
    const lightness = 58 + accent * 18 * motion;
    style.setProperty("--kaleido-hue-a", hue.toFixed(1));
    style.setProperty("--kaleido-hue-b", ((hue + 132) % 360).toFixed(1));
    style.setProperty("--kaleido-hue-c", ((hue + 78) % 360).toFixed(1));
    style.setProperty("--kaleido-sat", `${saturation.toFixed(1)}%`);
    style.setProperty("--kaleido-light", `${lightness.toFixed(1)}%`);
    style.setProperty("--ring-scale", (0.84 + flash * 0.16 + accent * 0.34 * motion).toFixed(3));
    style.setProperty("--ring-opacity", level((flash * 0.42 + accent * 0.75) * motion));
    style.setProperty("--grid-size", `${(48 + this.low * 14 + breathe * 8).toFixed(1)}px`);
    style.setProperty("--tilt", `${(62 - this.low * 8 - breathe * 4).toFixed(1)}deg`);

    for (const [index, wave] of waves.entries()) {
      const suffix = ["a", "b", "c"][index];
      style.setProperty(`--wave-scale-${suffix}`, (0.5 + wave * 6.5).toFixed(2));
      style.setProperty(`--wave-opacity-${suffix}`, level(wave * 0.68 + breathe * 0.14));
    }
  }

  resetVisuals() {
    this.low = 0;
    this.high = 0;
    this.rawLow = 0;
    this.groove = 0;
    this.kickPulse = 0;
    this.kickActive = false;
    this.lastTime = Math.max(0, this.track?.position ?? 0);
    this.setVisuals(0, [0, 0, 0]);
  }

  handleVisibility() {
    if (document.hidden) this.stopLoop();
    else this.startLoop();
  }
}
