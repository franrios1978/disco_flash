import { createSheet } from "./sheet.js";

export const discoAppStyles = createSheet(`
  :host {
    display: block;
    width: 100%;
    height: 100dvh;
    min-height: 100dvh;
    overflow: hidden;
    background: #04050a;
  }

  main {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 100dvh;
    overflow: hidden;
    isolation: isolate;
  }

  strobe-stage {
    position: fixed;
    inset: 0;
    z-index: 0;
  }

  player-controls {
    position: fixed;
    inset-inline: 0;
    bottom: 0;
    z-index: 2;
  }

  .mark {
    position: fixed;
    top: max(22px, env(safe-area-inset-top, 0px));
    left: max(22px, env(safe-area-inset-left, 0px));
    z-index: 1;
    display: grid;
    gap: 6px;
    pointer-events: none;
    text-transform: uppercase;
    letter-spacing: 0.28em;
    font-size: 0.68rem;
    color: rgba(223, 231, 255, 0.66);
  }

  .mark strong {
    font-size: 0.78rem;
    color: rgba(240, 244, 255, 0.9);
  }

  .mark span {
    font-size: 0.62rem;
    letter-spacing: 0.2em;
    color: rgba(177, 190, 224, 0.56);
  }

  @media (max-width: 640px) {
    .mark {
      top: max(14px, env(safe-area-inset-top, 0px));
      left: max(14px, env(safe-area-inset-left, 0px));
    }
  }
`);
