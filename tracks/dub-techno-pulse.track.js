import { DubTechnoPulse } from "./dub-techno-pulse.js";

export const metadata = {
  id: "dub-techno-pulse",
  title: "Dub Techno Pulse",
  subtitle: "132 BPM · Mi menor · 4:00",
  bpm: 132,
};

export function createTrack({ context, destination, volume = 0.8, onEnded } = {}) {
  return new DubTechnoPulse({ context, destination, volume, onEnded });
}
