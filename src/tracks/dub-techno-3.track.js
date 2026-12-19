import { DubTechno3 } from "./dub-techno-3.js";

export const metadata = {
  id: "dub-techno-3",
  title: "Dub Techno 3",
  subtitle: "116 BPM · La menor · 4:00",
  bpm: 116,
};

export function createTrack({ context, destination, volume = 0.8, onEnded } = {}) {
  return new DubTechno3({ context, destination, volume, onEnded });
}
