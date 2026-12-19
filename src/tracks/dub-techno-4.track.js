import { DubTechno4 } from "./dub-techno-4.js";

export const metadata = {
  id: "dub-techno-4",
  title: "Dub Techno 4",
  subtitle: "112 BPM · Sol menor · 4:00",
  bpm: 112,
};

export function createTrack({ context, destination, volume = 0.8, onEnded } = {}) {
  return new DubTechno4({ context, destination, volume, onEnded });
}
