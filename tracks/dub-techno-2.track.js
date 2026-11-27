import { DubTechno2 } from "./dub-techno-2.js";

export const metadata = {
  id: "dub-techno-2",
  title: "Dub Techno 2",
  subtitle: "118 BPM · Do menor · 4:00",
  bpm: 118,
};

export function createTrack({ context, destination, volume = 0.8, onEnded } = {}) {
  return new DubTechno2({ context, destination, volume, onEnded });
}
