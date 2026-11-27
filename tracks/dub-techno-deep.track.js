import { DubTechnoDeep } from "./dub-techno-deep.js";

export const metadata = {
  id: "dub-techno-deep",
  title: "Dub Techno Deep",
  subtitle: "110 BPM · Fa menor · 4:00",
  bpm: 110,
};

export function createTrack({ context, destination, volume = 0.8, onEnded } = {}) {
  return new DubTechnoDeep({ context, destination, volume, onEnded });
}
