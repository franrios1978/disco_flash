import { discoAppStyles } from "../styles/disco-app.css.js";

const DEFAULT_VOLUME = 0.8;
const DEFAULT_INTENSITY = 1;

export class DiscoApp extends HTMLElement {
  static catalog = [];

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.status = "idle";
    this.volume = DEFAULT_VOLUME;
    this.intensity = DEFAULT_INTENSITY;
    this.strobeEnabled = true;
    this.context = null;
    this.track = null;
    this.metadata = null;
    this.currentId = null;
    this.switching = false;
    this.ready = false;
    this.modules = new Map();
    this.onFullscreenChange = () => this.syncFullscreen();
    this.onFullscreenError = () =>
      this.controls?.setError("No se pudo activar la pantalla completa");
  }

  connectedCallback() {
    if (this.ready) return;
    this.ready = true;
    this.shadowRoot.adoptedStyleSheets = [discoAppStyles];
    this.shadowRoot.setHTMLUnsafe(`
      <main>
        <strobe-stage></strobe-stage>
        <div class="mark" aria-hidden="true">
          <strong>Disco Flash</strong>
          <span>Web Audio / live set</span>
        </div>
        <player-controls></player-controls>
      </main>
    `);

    this.stage = this.shadowRoot.querySelector("strobe-stage");
    this.controls = this.shadowRoot.querySelector("player-controls");
    this.stage.setIntensity(this.intensity);
    this.stage.setEnabled(this.strobeEnabled);
    this.controls.setTracks(DiscoApp.catalog);

    const first = DiscoApp.catalog[0] ?? null;
    this.currentId = first?.id ?? null;
    this.metadata = first;
    this.controls.setTrackInfo(first);
    this.setStatus("idle");
    this.bindEvents();
    document.addEventListener("fullscreenchange", this.onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", this.onFullscreenChange);
    document.addEventListener("fullscreenerror", this.onFullscreenError);
    this.syncFullscreen();

    for (const entry of DiscoApp.catalog) this.loadModule(entry).catch(() => {});
    if (!first) this.controls.setError("No hay temas disponibles");
  }

  bindEvents() {
    this.controls.addEventListener("play-toggle", () => this.togglePlayback());
    this.controls.addEventListener("track-prev", () => this.stepTrack(-1));
    this.controls.addEventListener("track-next", () => this.stepTrack(1));
    this.controls.addEventListener("track-select", (event) => this.selectTrack(event.detail));
    this.controls.addEventListener("volume", (event) => this.setVolume(event.detail));
    this.controls.addEventListener("strobe-toggle", (event) => this.setStrobeEnabled(event.detail));
    this.controls.addEventListener("strobe-intensity", (event) =>
      this.setStrobeIntensity(event.detail),
    );
    this.controls.addEventListener("fullscreen-toggle", () => this.toggleFullscreen());
  }

  async togglePlayback() {
    if (this.status === "loading") return;
    this.controls.setError("");

    try {
      if (this.status === "playing") {
        this.track?.pause();
        this.setStatus("paused");
        return;
      }

      if (this.status === "paused" && this.track?.playing) {
        await this.ensureContext();
        this.track.resume();
        this.setStatus("playing");
        this.stage.setActive(true);
        return;
      }

      this.setStatus("loading");
      await this.ensureContext();
      if (!this.currentId) throw new Error("No hay temas disponibles");
      if (!this.track) await this.loadCurrentTrack();
      await this.track.start();
      this.setStatus("playing");
      this.stage.setActive(true);
    } catch (error) {
      this.setStatus("idle");
      this.controls.setError(this.errorMessage(error));
    }
  }

  async selectTrack(id) {
    if (!id || id === this.currentId || this.status === "loading") return;
    const continuePlayback = this.status === "playing";
    this.switching = true;
    this.controls.setError("");

    try {
      this.track?.stop();
      this.track = null;
      this.stage.setTrack(null);
      this.currentId = id;
      this.metadata = DiscoApp.catalog.find((track) => track.id === id) ?? null;
      this.controls.setTrackInfo(this.metadata);
      this.setStatus("idle");
      if (continuePlayback) await this.togglePlayback();
    } catch (error) {
      this.controls.setError(this.errorMessage(error));
    } finally {
      this.switching = false;
    }
  }

  setVolume(value) {
    const level = Number(value);
    this.volume = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
    this.track?.setVolume(this.volume);
  }

  setStrobeEnabled(enabled) {
    this.strobeEnabled = Boolean(enabled);
    this.stage.setEnabled(this.strobeEnabled);
  }

  setStrobeIntensity(value) {
    this.intensity = Number(value);
    this.stage.setIntensity(this.intensity);
  }

  async ensureContext() {
    if (!this.context) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error("Web Audio API no disponible");
      this.context = new AudioContextClass({ latencyHint: "playback" });
    }
    if (this.context.state === "suspended") await this.context.resume();
    return this.context;
  }

  loadModule(entry) {
    if (!this.modules.has(entry.id)) {
      const moduleUrl = new URL(entry.module, new URL("../", import.meta.url));
      this.modules.set(entry.id, import(moduleUrl.href));
    }
    return this.modules.get(entry.id);
  }

  async loadCurrentTrack() {
    const entry = DiscoApp.catalog.find((track) => track.id === this.currentId);
    if (!entry) throw new Error("Tema no encontrado");
    if (!entry.module) throw new Error("El tema no define un módulo");

    const module = await this.loadModule(entry);
    if (typeof module.createTrack !== "function")
      throw new Error("El tema no expone createTrack()");

    this.metadata = { ...entry, ...module.metadata };
    this.track = module.createTrack({
      context: this.context,
      destination: this.context.destination,
      volume: this.volume,
      onEnded: (completed) => this.handleEnded(completed),
    });
    Object.assign(this.track, { hues: this.metadata.hues, kickGate: this.metadata.kickGate });
    this.stage.setTrack(this.track);
    this.controls.setTrackInfo(this.metadata);
  }

  handleEnded(completed = false) {
    if (this.switching) return;

    if (!completed) {
      this.endPlayback();
      return;
    }

    const nextId = this.nextTrackId();
    if (!nextId) {
      this.endPlayback();
      return;
    }

    if (nextId === this.currentId) this.restartCurrent();
    else this.selectTrack(nextId);
  }

  adjacentTrackId(offset) {
    const catalog = DiscoApp.catalog;
    if (!catalog.length) return null;
    const index = catalog.findIndex((track) => track.id === this.currentId);
    if (index < 0) return catalog[0].id;
    return catalog[(index + offset + catalog.length) % catalog.length].id;
  }

  nextTrackId() {
    return this.adjacentTrackId(1);
  }

  async stepTrack(offset) {
    if (this.switching || this.status === "loading") return;
    const id = this.adjacentTrackId(offset);
    if (!id) return;
    if (id === this.currentId) await this.restartCurrent();
    else await this.selectTrack(id);
  }

  async restartCurrent() {
    if (this.switching || this.status === "loading") return;
    this.switching = true;
    this.controls.setError("");

    try {
      this.track = null;
      this.stage.setTrack(null);
      this.setStatus("idle");
      await this.togglePlayback();
    } finally {
      this.switching = false;
    }
  }

  endPlayback() {
    this.track = null;
    this.stage.setTrack(null);
    this.setStatus("ended");
  }

  setStatus(status) {
    this.status = status;
    this.controls?.setStatus(status);
    if (status !== "playing") this.stage?.setActive(false);
  }

  async toggleFullscreen() {
    const root = document.documentElement;
    const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    try {
      if (active) {
        if (!exit) throw new Error("Sin soporte");
        await exit.call(document);
      } else {
        if (!request) {
          this.controls.setError("Este navegador no permite pantalla completa");
          return;
        }
        await request.call(root, { navigationUI: "hide" });
      }
      this.controls.setError("");
    } catch {
      this.controls.setError("No se pudo cambiar la pantalla completa");
    }
  }

  syncFullscreen() {
    const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    this.controls?.setFullscreen(active);
  }

  errorMessage(error) {
    if (error instanceof Error && error.message) return error.message;
    return "No se pudo completar la acción";
  }
}
