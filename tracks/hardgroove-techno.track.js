import { HardgrooveTechno } from "./hardgroove-techno.js";

export const metadata = {
  id: "hardgroove-techno",
  title: "Hardgroove Techno",
  subtitle: "140 BPM · Re menor · 4:00",
  bpm: 140,
};

export function createTrack({ context, destination, volume = 0.8, onEnded } = {}) {
  return new HardgrooveTechno({ context, destination, volume, onEnded });
}
