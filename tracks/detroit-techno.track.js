import { DetroitTechno } from "./detroit-techno.js";

export const metadata = {
  id: "detroit-techno",
  title: "Detroit Techno",
  subtitle: "128 BPM · La menor · 4:00",
  bpm: 128,
};

export function createTrack({ context, destination, volume = 0.8, onEnded } = {}) {
  return new DetroitTechno({ context, destination, volume, onEnded });
}
