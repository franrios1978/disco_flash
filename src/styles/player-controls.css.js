import { createSheet } from "./sheet.js";

export const playerControlsStyles = createSheet(`
  :host {
    position: fixed;
    display: block;
    pointer-events: none;
  }

  .panel {
    pointer-events: auto;
    width: min(1100px, calc(100% - 24px));
    margin: 0 auto max(16px, env(safe-area-inset-bottom, 0px));
    padding: 12px 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    border: 1px solid rgba(145, 132, 255, 0.26);
    border-radius: 18px;
    background: linear-gradient(130deg, rgba(17, 18, 38, 0.82), rgba(8, 9, 20, 0.72));
    box-shadow: 0 18px 60px rgba(0, 0, 0, 0.5), inset 0 1px rgba(255, 255, 255, 0.06);
    backdrop-filter: blur(18px);
    transition:
      background 0.45s ease,
      border-color 0.45s ease,
      box-shadow 0.45s ease,
      backdrop-filter 0.45s ease;
  }

  .brand {
    display: grid;
    gap: 3px;
    min-width: 142px;
  }

  .brand strong {
    font-size: 0.76rem;
    letter-spacing: 0.24em;
    text-transform: uppercase;
  }

  .brand span {
    font-size: 0.72rem;
    color: rgba(190, 199, 228, 0.72);
  }

  .controls {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 10px;
    flex-wrap: wrap;
  }

  .brand,
  .controls > label,
  .error {
    transition: opacity 0.45s ease;
  }

  .transport {
    display: flex;
    align-items: center;
    gap: 6px;
    transition: opacity 0.45s ease;
  }

  .panel.dimmed {
    border-color: transparent;
    background: transparent;
    box-shadow: none;
    backdrop-filter: none;
  }

  .panel.dimmed .brand,
  .panel.dimmed .controls > label,
  .panel.dimmed .error {
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
  }

  .panel.dimmed .transport {
    opacity: 0.3;
  }

  .transport button {
    min-width: 64px;
    padding: 0 10px;
  }

  button {
    min-width: 84px;
    min-height: 44px;
    padding: 0 14px;
    border: 1px solid rgba(151, 132, 255, 0.46);
    border-radius: 12px;
    background: rgba(111, 92, 255, 0.18);
    color: #f0f2ff;
    cursor: pointer;
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.12em;
  }

  button:hover:not(:disabled) {
    background: rgba(138, 107, 255, 0.34);
  }

  button:disabled {
    cursor: wait;
    opacity: 0.5;
  }

  button:focus-visible,
  select:focus-visible,
  input:focus-visible {
    outline: 2px solid rgba(150, 222, 255, 0.9);
    outline-offset: 2px;
  }

  label {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 0.68rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: rgba(190, 199, 228, 0.72);
  }

  select {
    min-height: 44px;
    padding: 0 10px;
    border: 1px solid rgba(145, 132, 255, 0.3);
    border-radius: 12px;
    background: rgba(10, 11, 25, 0.92);
    color: #f0f2ff;
  }

  input[type="range"] {
    width: 112px;
    accent-color: #8a6bff;
  }

  input[type="checkbox"] {
    width: 18px;
    height: 18px;
    accent-color: #8a6bff;
  }

  .error {
    flex-basis: 100%;
    margin: 0;
    color: #ff9db7;
    font-size: 0.74rem;
  }

  .cast-hint {
    flex-basis: 100%;
    display: grid;
    gap: 6px;
    padding: 10px 12px;
    border: 1px solid rgba(145, 132, 255, 0.3);
    border-radius: 12px;
    background: rgba(6, 8, 18, 0.88);
    color: rgba(220, 226, 245, 0.86);
    font-size: 0.72rem;
    line-height: 1.45;
  }

  .cast-hint[hidden] {
    display: none;
  }

  .cast-hint strong {
    font-size: 0.74rem;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }

  .cast-hint ol {
    margin: 0;
    padding-left: 1.2em;
  }

  .cast-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 4px;
  }

  .cast-hint button {
    min-width: 0;
    min-height: 36px;
    padding: 0 12px;
  }

  @media (max-width: 880px) {
    .panel {
      align-items: flex-start;
      flex-direction: column;
    }

    .controls {
      justify-content: flex-start;
    }
  }

  @media (max-width: 520px) {
    .panel {
      width: calc(100% - 16px);
      padding: 10px;
      border-radius: 15px;
    }

    .brand {
      min-width: 0;
    }

    .controls {
      gap: 8px;
    }

    input[type="range"] {
      width: 92px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .panel,
    .brand,
    .controls > label,
    .transport,
    .error {
      transition: none;
    }
  }
`);
