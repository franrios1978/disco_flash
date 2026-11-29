import { playerControlsStyles } from "../styles/player-controls.css.js";

const DIM_DELAY = 10000;

export class PlayerControls extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.status = "idle";
    this.dimTimer = 0;
    this.fullscreen = false;
    this.bound = false;
    this.onWake = () => this.wake();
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
          <div class="transport">
            <button id="prev" type="button" aria-label="Tema anterior">PREV</button>
            <button id="toggle" type="button" aria-label="Reproducir tema">PLAY</button>
            <button id="next" type="button" aria-label="Tema siguiente">NEXT</button>
            <button id="tv" type="button" aria-label="Ver en la TV" aria-pressed="false">TV</button>
          </div>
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
        <div class="cast-hint" id="cast-hint" hidden>
          <strong>Ver en la Smart TV</strong>
          <ol>
            <li>Pulsa Pantalla completa.</li>
            <li>En Chrome abre el menú ⋮ → Transmitir → Transmitir pantalla y elige tu Chromecast.</li>
            <li>Gira el móvil horizontal para que la TV ocupe toda la pantalla.</li>
          </ol>
          <div class="cast-actions">
            <button id="cast-full" type="button">PANTALLA COMPLETA</button>
            <button id="cast-close" type="button">ENTENDIDO</button>
          </div>
        </div>
      </div>
    `);

    const root = this.shadowRoot;
    root.querySelector("#toggle").addEventListener("click", () => this.emit("play-toggle"));
    root.querySelector("#prev").addEventListener("click", () => this.emit("track-prev"));
    root.querySelector("#next").addEventListener("click", () => this.emit("track-next"));
    root.querySelector("#tv").addEventListener("click", () => {
      if (this.fullscreen) this.emit("fullscreen-toggle");
      else this.openCastHint();
    });
    root.querySelector("#cast-full").addEventListener("click", () => {
      this.closeCastHint();
      this.emit("fullscreen-toggle");
    });
    root.querySelector("#cast-close").addEventListener("click", () => this.closeCastHint());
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

    for (const type of ["pointerdown", "pointermove", "keydown", "touchstart", "focusin"]) {
      window.addEventListener(type, this.onWake);
    }
  }

  disconnectedCallback() {
    for (const type of ["pointerdown", "pointermove", "keydown", "touchstart", "focusin"]) {
      window.removeEventListener(type, this.onWake);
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
    const select = this.shadowRoot.querySelector("#track");
    if (track?.id) select.value = track.id;
  }

  setStatus(status) {
    this.status = status;
    const toggle = this.shadowRoot.querySelector("#toggle");
    const playing = status === "playing";
    toggle.textContent = playing ? "PAUSE" : "PLAY";
    toggle.setAttribute("aria-label", playing ? "Pausar tema" : "Reproducir tema");
    for (const button of this.shadowRoot.querySelectorAll(".transport button")) {
      button.disabled = status === "loading";
    }
    this.setAttribute("aria-busy", status === "loading" ? "true" : "false");

    clearTimeout(this.dimTimer);
    this.shadowRoot.querySelector(".panel").classList.remove("dimmed");
    if (playing) this.armDim();
  }

  setError(message) {
    const error = this.shadowRoot.querySelector(".error");
    error.textContent = message ?? "";
    error.hidden = !message;
  }

  openCastHint() {
    const hint = this.shadowRoot.querySelector("#cast-hint");
    hint.hidden = false;
    clearTimeout(this.dimTimer);
    this.shadowRoot.querySelector(".panel").classList.remove("dimmed");
  }

  closeCastHint() {
    this.shadowRoot.querySelector("#cast-hint").hidden = true;
    if (this.status === "playing") this.armDim();
  }

  setFullscreen(active) {
    this.fullscreen = Boolean(active);
    const button = this.shadowRoot.querySelector("#tv");
    button.textContent = this.fullscreen ? "SALIR" : "TV";
    button.setAttribute(
      "aria-label",
      this.fullscreen ? "Salir de pantalla completa" : "Ver en la TV",
    );
    button.setAttribute("aria-pressed", String(this.fullscreen));
  }

  emit(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, detail }));
  }

  armDim() {
    const hint = this.shadowRoot.querySelector("#cast-hint");
    if (hint && !hint.hidden) return;
    clearTimeout(this.dimTimer);
    this.dimTimer = setTimeout(() => {
      this.shadowRoot.querySelector(".panel")?.classList.add("dimmed");
    }, DIM_DELAY);
  }

  wake() {
    this.shadowRoot.querySelector(".panel")?.classList.remove("dimmed");
    if (this.status === "playing") this.armDim();
  }
}
