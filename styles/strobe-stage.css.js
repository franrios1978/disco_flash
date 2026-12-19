import { createSheet } from "./sheet.js";

export const strobeStageStyles = createSheet(`
  :host {
    display: block;
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    --flash: 0;
    --kick: 0;
    --energy: 0;
    --high: 0;
    --accent: 0;
    --twist: 0deg;
    --mirror-twist: 0deg;
    --tunnel-scale: 1;
    --mirror-scale: 0.92;
    --core-scale: 0.55;
    --kaleido-opacity: 0.34;
    --kaleido-hue-a: 188;
    --kaleido-hue-b: 320;
    --kaleido-hue-c: 266;
    --kaleido-sat: 70%;
    --kaleido-light: 58%;
    --tunnel-hue-a: var(--kaleido-hue-a);
    --tunnel-hue-b: var(--kaleido-hue-b);
    --ring-scale: 0.86;
    --ring-opacity: 0;
    --grid-size: 48px;
    --tilt: 62deg;
    --wave-scale-a: 0.5;
    --wave-scale-b: 0.5;
    --wave-scale-c: 0.5;
    --wave-opacity-a: 0;
    --wave-opacity-b: 0;
    --wave-opacity-c: 0;
    background: #04050a;
  }

  .stage {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background:
      radial-gradient(circle at 50% 105%, rgba(92, 46, 255, 0.28), transparent 58%),
      radial-gradient(circle at 10% 20%, rgba(0, 209, 255, 0.14), transparent 46%),
      #04050a;
  }

  .grid {
    position: absolute;
    inset: 38% -30% -30%;
    background-image:
      linear-gradient(rgba(133, 112, 255, 0.32) 1px, transparent 1px),
      linear-gradient(90deg, rgba(133, 112, 255, 0.32) 1px, transparent 1px);
    background-size: var(--grid-size) var(--grid-size);
    transform: perspective(520px) rotateX(var(--tilt));
    transform-origin: center top;
    opacity: calc(0.18 + var(--flash) * 0.42 + var(--energy) * 0.22);
    mask-image: linear-gradient(to bottom, transparent, #000 38%, transparent 92%);
  }

  .orb {
    position: absolute;
    width: 72vmax;
    height: 72vmax;
    left: 50%;
    top: 45%;
    border-radius: 50%;
    background: radial-gradient(circle, rgba(160, 132, 255, 0.72), rgba(57, 28, 124, 0.24) 48%, transparent 72%);
    filter: blur(24px);
    transform: translate(-50%, -50%) scale(calc(0.9 + var(--flash) * 0.2 + var(--energy) * 0.18));
    opacity: calc(0.34 + var(--flash) * 0.68 + var(--energy) * 0.22);
  }

  .waves {
    position: absolute;
    inset: 0;
    overflow: hidden;
    mix-blend-mode: screen;
  }

  .wave {
    position: absolute;
    left: 50%;
    top: 45%;
    width: min(26vmin, 260px);
    aspect-ratio: 1;
    border: 2px solid rgba(174, 231, 255, 0.85);
    border-radius: 50%;
    box-shadow:
      0 0 34px rgba(166, 126, 255, 0.8),
      inset 0 0 26px rgba(166, 126, 255, 0.4);
  }

  .wave-a {
    transform: translate(-50%, -50%) scale(var(--wave-scale-a));
    opacity: var(--wave-opacity-a);
  }

  .wave-b {
    transform: translate(-50%, -50%) scale(var(--wave-scale-b));
    opacity: var(--wave-opacity-b);
    border-color: rgba(154, 120, 255, 0.82);
  }

  .wave-c {
    transform: translate(-50%, -50%) scale(var(--wave-scale-c));
    opacity: var(--wave-opacity-c);
    border-color: rgba(255, 112, 205, 0.76);
  }

  .burst {
    position: absolute;
    inset: 0;
    background: linear-gradient(
      115deg,
      rgba(214, 239, 255, 0.98),
      rgba(154, 120, 255, 0.94) 52%,
      rgba(255, 112, 205, 0.86)
    );
    mix-blend-mode: screen;
    opacity: calc(var(--flash) * 0.92);
  }

  .flash {
    position: absolute;
    inset: 0;
    background: radial-gradient(
      circle at 50% 45%,
      rgba(236, 249, 255, 1) 0%,
      rgba(166, 126, 255, 0.96) 42%,
      rgba(66, 36, 145, 0.88) 100%
    );
    background-blend-mode: screen;
    mix-blend-mode: screen;
    opacity: var(--kick);
  }

  .kaleido {
    position: absolute;
    inset: 0;
    overflow: hidden;
    mix-blend-mode: screen;
    opacity: var(--kaleido-opacity);
    transform: translateZ(0);
  }

  .tunnel {
    position: absolute;
    left: 50%;
    top: 45%;
    width: 110vmax;
    height: 110vmax;
    background:
      repeating-conic-gradient(
        from 0deg at 50% 50%,
        hsl(var(--tunnel-hue-a) var(--kaleido-sat) 58% / 0.36) 0deg 4deg,
        transparent 4deg 9deg,
        hsl(var(--tunnel-hue-b) var(--kaleido-sat) var(--kaleido-light) / 0.32) 9deg 13deg,
        transparent 13deg 18deg
      ),
      repeating-radial-gradient(
        circle at 50% 50%,
        hsl(var(--kaleido-hue-c) 38% 86% / 0.52) 0 1%,
        transparent 1% 4%,
        hsl(var(--tunnel-hue-a) var(--kaleido-sat) 52% / 0.42) 4% 5%,
        transparent 5% 9%
      );
    mask-image: radial-gradient(circle at 50% 50%, transparent 0 3%, #000 10%, #000 46%, transparent 72%);
    transform-origin: center center;
  }

  .tunnel-a {
    transform: translate(-50%, -50%) rotate(var(--twist)) scale(var(--tunnel-scale));
  }

  .tunnel-b {
    --tunnel-hue-a: var(--kaleido-hue-b);
    --tunnel-hue-b: var(--kaleido-hue-a);
    transform: translate(-50%, -50%) scaleX(-1) rotate(var(--mirror-twist)) scale(var(--mirror-scale));
    opacity: 0.72;
  }

  .core {
    position: absolute;
    left: 50%;
    top: 45%;
    width: min(22vmin, 220px);
    aspect-ratio: 1;
    border-radius: 50%;
    background: radial-gradient(
      circle,
      hsl(var(--kaleido-hue-c) 40% 96% / 0.98) 0%,
      hsl(var(--kaleido-hue-a) var(--kaleido-sat) 68% / 0.82) 28%,
      hsl(var(--kaleido-hue-c) 70% 34% / 0.32) 52%,
      transparent 72%
    );
    box-shadow:
      0 0 90px hsl(var(--kaleido-hue-a) var(--kaleido-sat) 64% / 0.75),
      inset 0 0 30px hsl(var(--kaleido-hue-c) 40% 96% / 0.4);
    transform: translate(-50%, -50%) scale(var(--core-scale));
    opacity: calc(0.2 + var(--kick) * 0.8);
  }

  .ring {
    position: absolute;
    left: 50%;
    top: 45%;
    width: min(62vmin, 560px);
    aspect-ratio: 1;
    border: 2px solid rgba(205, 185, 255, 0.85);
    border-radius: 50%;
    transform: translate(-50%, -50%) scale(var(--ring-scale));
    opacity: var(--ring-opacity);
  }

  .vignette {
    position: absolute;
    inset: 0;
    background: linear-gradient(to bottom, rgba(4, 5, 10, 0.12), transparent 24%, rgba(4, 5, 10, 0.52));
    box-shadow: inset 0 0 16vmax 5vmax rgba(0, 0, 0, 0.66);
  }

  .fx {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    mix-blend-mode: screen;
    opacity: calc(0.35 + var(--energy) * 0.35 + var(--accent) * 0.2);
  }
`);
