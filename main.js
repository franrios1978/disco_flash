import { DiscoApp } from "./components/disco-app.js";
import { PlayerControls } from "./components/player-controls.js";
import { StrobeStage } from "./components/strobe-stage.js";
import catalog from "./tracks/catalog.json" with { type: "json" };

customElements.define("strobe-stage", StrobeStage);
customElements.define("player-controls", PlayerControls);
DiscoApp.catalog = catalog;
customElements.define("disco-app", DiscoApp);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register(new URL("./sw.js", import.meta.url)).catch(() => {});
}
