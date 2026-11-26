import { playerControlsStyles } from "../styles/player-controls.css.js";

const DIM_DELAY = 10000;

export class PlayerControls extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.status = "idle";
    this.dimTimer = 0;
    this.bound = false;
  }

  connectedCallback() {
    if (this.bound) return;
    this.bound = true;
    this.shadowRoot.adoptedStyleSheets = [playerControlsStyles];
    this.shadowRoot.setHTMLUnsafe(`
      <div class="panel">
        <div class="brand">
          <strong>Disco Flash</strong>
          <span id="now">—</span>
        </div>
        <div class="controls">
          <button id="toggle" type="button" aria-label="Reproducir tema">PLAY</button>
          <label for="track">Tema
            <select id="track"></select>
          </label>
          <label for="volume">Volumen
            <input id="volume" type="range" min="0" max="1" step="0.01" value="0.8">
          </label>
          <label for="strobe-toggle">Strobe
            <input id="strobe-toggle" type="checkbox" checked>
          </label>
          <label for="intensity">Intensidad
            <input id="intensity" type="range" min="0" max="1" step="0.01" value="1">
          </label>
        </div>
        <p class="error" role="alert" hidden></p>
      </div>
    `);

    const root = this.shadowRoot;
    root.querySelector("#toggle").addEventListener("click", () => this.emit("play-toggle"));
    root
      .querySelector("#track")
      .addEventListener("change", (event) => this.emit("track-select", event.target.value));
    root
      .querySelector("#volume")
      .addEventListener("input", (event) => this.emit("volume", Number(event.target.value)));
    root
      .querySelector("#strobe-toggle")
      .addEventListener("change", (event) => this.emit("strobe-toggle", event.target.checked));
    root
      .querySelector("#intensity")
      .addEventListener("input", (event) =>
        this.emit("strobe-intensity", Number(event.target.value)),
      );

    for (const type of ["pointerdown", "pointermove", "keydown", "focusin"]) {
      this.addEventListener(type, () => this.wake());
    }
  }

  setTracks(tracks = []) {
    const select = this.shadowRoot.querySelector("#track");
    const current = select.value;
    const options = tracks.map((track) => {
      const option = document.createElement("option");
      option.value = track.id;
      option.textContent = track.title;
      return option;
    });
    select.replaceChildren(...options);
    select.value = tracks.some((track) => track.id === current) ? current : (tracks[0]?.id ?? "");
  }

  setTrackInfo(track) {
    this.shadowRoot.querySelector("#now").textContent = track?.subtitle ?? "";
  }

  setStatus(status) {
    this.status = status;
    const toggle = this.shadowRoot.querySelector("#toggle");
    const playing = status === "playing";
    toggle.textContent = playing ? "PAUSE" : "PLAY";
    toggle.setAttribute("aria-label", playing ? "Pausar tema" : "Reproducir tema");
    toggle.disabled = status === "loading";
    this.setAttribute("aria-busy", status === "loading" ? "true" : "false");

    clearTimeout(this.dimTimer);
    this.shadowRoot.querySelector(".controls").classList.remove("dimmed");
    if (playing) this.armDim();
  }

  setError(message) {
    const error = this.shadowRoot.querySelector(".error");
    error.textContent = message ?? "";
    error.hidden = !message;
  }

  emit(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, detail }));
  }

  armDim() {
    clearTimeout(this.dimTimer);
    this.dimTimer = setTimeout(() => {
      this.shadowRoot.querySelector(".controls")?.classList.add("dimmed");
    }, DIM_DELAY);
  }

  wake() {
    this.shadowRoot.querySelector(".controls")?.classList.remove("dimmed");
    if (this.status === "playing") this.armDim();
  }
}
