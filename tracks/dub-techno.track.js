import { DubTechno } from "./dub-techno.js";

export const metadata = {
  id: "dub-techno",
  title: "Dub Techno 3",
  subtitle: "120 BPM · Re menor · 4:00",
  bpm: 120,
};

export function createTrack({ context, destination, volume = 0.8, onEnded } = {}) {
  return new DubTechno({ context, destination, volume, onEnded });
}
