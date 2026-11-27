import { DubTechnoSteel } from "./dub-techno-steel.js";

export const metadata = {
  id: "dub-techno-steel",
  title: "Dub Techno Steel",
  subtitle: "126 BPM · Do menor · 4:00",
  bpm: 126,
};

export function createTrack({ context, destination, volume = 0.8, onEnded } = {}) {
  return new DubTechnoSteel({ context, destination, volume, onEnded });
}
