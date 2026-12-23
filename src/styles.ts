const STYLE_ID = 'ge-automotive-liquid-glass-css';

const CSS = `
.fa-root {
  --fa-bg: #e7effb;
  --fa-mesh-1: rgba(14, 116, 255, 0.34);
  --fa-mesh-2: rgba(0, 212, 255, 0.32);
  --fa-mesh-3: rgba(16, 185, 129, 0.22);
  --fa-mesh-4: rgba(124, 59, 237, 0.18);
  --fa-glass-bg: linear-gradient(145deg, rgba(255, 255, 255, 0.44) 0%, rgba(255, 255, 255, 0.16) 52%, rgba(255, 255, 255, 0.28) 100%);
  --fa-glass-strong-bg: linear-gradient(145deg, rgba(255, 255, 255, 0.54) 0%, rgba(255, 255, 255, 0.22) 55%, rgba(255, 255, 255, 0.36) 100%);
  --fa-glass-subtle: rgba(255, 255, 255, 0.24);
  --fa-border: rgba(255, 255, 255, 0.62);
  --fa-border-outer: rgba(15, 23, 42, 0.08);
  --fa-specular-top: rgba(255, 255, 255, 0.92);
  --fa-specular-edge: rgba(255, 255, 255, 0.50);
  --fa-specular-bottom: rgba(255, 255, 255, 0.28);
  --fa-shadow:
    0 14px 38px -14px rgba(15, 35, 80, 0.18),
    0 2px 10px -2px rgba(15, 23, 42, 0.06),
    0 1.5px 0 var(--fa-specular-top) inset,
    0 -1px 0 var(--fa-specular-bottom) inset,
    1px 0 0 var(--fa-specular-edge) inset;
  --fa-shadow-dock:
    0 22px 48px -12px rgba(15, 35, 80, 0.26),
    0 4px 14px -4px rgba(15, 23, 42, 0.08),
    0 1.5px 0 rgba(255, 255, 255, 0.96) inset,
    0 -1px 0 rgba(255, 255, 255, 0.35) inset,
    1px 0 0 rgba(255, 255, 255, 0.55) inset;
  --fa-blur: blur(18px) saturate(210%) brightness(1.06);
  --fa-blur-dock: blur(22px) saturate(230%) brightness(1.08);
  --fa-text: #0b1324;
  --fa-text-muted: #3f4f68;
  --fa-text-soft: #5f708a;
  --fa-accent: #0a66ff;
  --fa-accent-soft: rgba(10, 102, 255, 0.16);
  --fa-success: #047857;
  --fa-success-soft: rgba(16, 185, 129, 0.18);
  --fa-warn: #b45309;
  --fa-warn-soft: rgba(245, 158, 11, 0.18);
  --fa-danger: #be123c;
  --fa-danger-soft: rgba(225, 29, 72, 0.14);
  --fa-input-bg: rgba(255, 255, 255, 0.32);

  position: relative;
  min-height: 100%;
  min-height: 100vh;
  color: var(--fa-text);
  background-color: var(--fa-bg);
  background-image:
    radial-gradient(620px circle at 10% 8%, var(--fa-mesh-1) 0%, transparent 62%),
    radial-gradient(560px circle at 90% 14%, var(--fa-mesh-2) 0%, transparent 58%),
    radial-gradient(640px circle at 78% 82%, var(--fa-mesh-3) 0%, transparent 60%),
    radial-gradient(520px circle at 18% 88%, var(--fa-mesh-4) 0%, transparent 58%);
  background-attachment: fixed;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
  padding-bottom: calc(96px + var(--ge-safe-bottom, env(safe-area-inset-bottom, 0px)));
}

.fa-root[data-theme="dark"] {
  --fa-bg: #050914;
  --fa-mesh-1: rgba(14, 116, 255, 0.34);
  --fa-mesh-2: rgba(0, 212, 255, 0.24);
  --fa-mesh-3: rgba(16, 185, 129, 0.20);
  --fa-mesh-4: rgba(124, 59, 237, 0.26);
  --fa-glass-bg: linear-gradient(145deg, rgba(255, 255, 255, 0.14) 0%, rgba(255, 255, 255, 0.04) 52%, rgba(255, 255, 255, 0.09) 100%);
  --fa-glass-strong-bg: linear-gradient(145deg, rgba(255, 255, 255, 0.19) 0%, rgba(255, 255, 255, 0.06) 55%, rgba(255, 255, 255, 0.12) 100%);
  --fa-glass-subtle: rgba(255, 255, 255, 0.07);
  --fa-border: rgba(255, 255, 255, 0.22);
  --fa-border-outer: rgba(0, 0, 0, 0.45);
  --fa-specular-top: rgba(255, 255, 255, 0.34);
  --fa-specular-edge: rgba(255, 255, 255, 0.16);
  --fa-specular-bottom: rgba(255, 255, 255, 0.08);
  --fa-shadow:
    0 18px 42px -12px rgba(0, 0, 0, 0.65),
    0 2px 12px -2px rgba(0, 0, 0, 0.40),
    0 1.5px 0 var(--fa-specular-top) inset,
    0 -1px 0 var(--fa-specular-bottom) inset,
    1px 0 0 var(--fa-specular-edge) inset;
  --fa-shadow-dock:
    0 24px 54px -10px rgba(0, 0, 0, 0.80),
    0 1.5px 0 rgba(255, 255, 255, 0.38) inset,
    0 -1px 0 rgba(255, 255, 255, 0.10) inset,
    1px 0 0 rgba(255, 255, 255, 0.20) inset;
  --fa-blur: blur(20px) saturate(200%) brightness(1.04);
  --fa-blur-dock: blur(24px) saturate(220%) brightness(1.06);
  --fa-text: #f8fafc;
  --fa-text-muted: #b6c4da;
  --fa-text-soft: #8596b2;
  --fa-accent: #3b82f6;
  --fa-accent-soft: rgba(59, 130, 246, 0.26);
  --fa-success: #34d399;
  --fa-success-soft: rgba(16, 185, 129, 0.22);
  --fa-warn: #fbbf24;
  --fa-warn-soft: rgba(245, 158, 11, 0.22);
  --fa-danger: #fb7185;
  --fa-danger-soft: rgba(244, 63, 94, 0.22);
  --fa-input-bg: rgba(255, 255, 255, 0.08);
}

.fa-container {
  max-width: 780px;
  margin: 0 auto;
  padding: 0 16px;
}

.fa-glass {
  background: var(--fa-glass-bg);
  backdrop-filter: var(--fa-blur);
  -webkit-backdrop-filter: var(--fa-blur);
  border: 1px solid var(--fa-border);
  box-shadow: var(--fa-shadow);
  border-radius: 26px;
  transition: transform 0.18s ease, box-shadow 0.2s ease, border-color 0.2s ease;
}

.fa-glass-strong {
  background: var(--fa-glass-strong-bg);
  backdrop-filter: var(--fa-blur-dock);
  -webkit-backdrop-filter: var(--fa-blur-dock);
  border: 1px solid var(--fa-border);
  box-shadow: var(--fa-shadow);
  border-radius: 26px;
}

.fa-header {
  position: sticky;
  top: 0;
  z-index: 30;
  padding: calc(12px + var(--ge-safe-top, env(safe-area-inset-top, 0px)) * 1.35) 16px 12px;
  background: var(--fa-glass-bg);
  backdrop-filter: var(--fa-blur-dock);
  -webkit-backdrop-filter: var(--fa-blur-dock);
  border-bottom: 1px solid var(--fa-border);
  box-shadow: 0 8px 24px -12px rgba(15, 35, 80, 0.16), 0 -1px 0 var(--fa-specular-top) inset;
}

.fa-dock-wrap {
  position: fixed;
  left: 0;
  right: 0;
  bottom: max(16px, calc(var(--ge-safe-bottom, env(safe-area-inset-bottom, 0px)) + 4px));
  z-index: 40;
  display: flex;
  justify-content: center;
  padding: 0 16px;
  pointer-events: none;
}

.fa-dock {
  pointer-events: auto;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  width: 100%;
  max-width: 440px;
  padding: 7px;
  border-radius: 32px;
  background: var(--fa-glass-strong-bg);
  backdrop-filter: var(--fa-blur-dock);
  -webkit-backdrop-filter: var(--fa-blur-dock);
  border: 1px solid var(--fa-border);
  box-shadow: var(--fa-shadow-dock);
}

.fa-dock-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 9px 6px;
  border-radius: 24px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--fa-text-muted);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.18s cubic-bezier(0.22, 1, 0.36, 1);
}

.fa-dock-btn[data-active="true"] {
  background: linear-gradient(145deg, rgba(10, 102, 255, 0.88), rgba(2, 132, 199, 0.82));
  color: #ffffff;
  border-color: rgba(255, 255, 255, 0.45);
  box-shadow:
    0 8px 22px -4px rgba(10, 102, 255, 0.55),
    0 1.5px 0 rgba(255, 255, 255, 0.55) inset;
}

.fa-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 10px 16px;
  border-radius: 16px;
  font-size: 14px;
  font-weight: 600;
  border: 1px solid var(--fa-border);
  background: var(--fa-glass-strong-bg);
  backdrop-filter: var(--fa-blur);
  -webkit-backdrop-filter: var(--fa-blur);
  box-shadow: 0 4px 14px -6px rgba(15, 23, 42, 0.16), 0 1px 0 var(--fa-specular-top) inset;
  color: var(--fa-text);
  cursor: pointer;
  transition: transform 0.12s ease, opacity 0.15s ease, background 0.15s ease;
}

.fa-btn:active { transform: scale(0.97); }
.fa-btn:disabled { opacity: 0.48; cursor: not-allowed; }

.fa-btn-primary {
  background: linear-gradient(145deg, rgba(10, 102, 255, 0.90), rgba(0, 156, 255, 0.84));
  color: #ffffff;
  border-color: rgba(255, 255, 255, 0.42);
  box-shadow:
    0 10px 24px -6px rgba(10, 102, 255, 0.52),
    0 1.5px 0 rgba(255, 255, 255, 0.50) inset;
}

.fa-btn-sm {
  padding: 7px 12px;
  border-radius: 13px;
  font-size: 12px;
}

.fa-input {
  width: 100%;
  box-sizing: border-box;
  background: var(--fa-input-bg);
  backdrop-filter: blur(12px) saturate(160%);
  -webkit-backdrop-filter: blur(12px) saturate(160%);
  border: 1px solid var(--fa-border);
  box-shadow: 0 1px 0 var(--fa-specular-edge) inset;
  border-radius: 15px;
  padding: 10px 14px;
  font-size: 16px;
  color: var(--fa-text);
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
}

/* Prevent iOS Safari / standalone PWA auto-zoom when tapping inputs, selects, or textareas (< 16px triggers WebKit zoom). */
@media (hover: none) and (pointer: coarse) {
  .fa-root input:not([type="checkbox"]):not([type="radio"]):not([type="range"]),
  .fa-root select,
  .fa-root textarea {
    font-size: 16px !important;
  }
}

.fa-input:focus {
  border-color: var(--fa-accent);
  box-shadow: 0 0 0 3px var(--fa-accent-soft), 0 1px 0 var(--fa-specular-top) inset;
}

.fa-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid var(--fa-border);
  background: var(--fa-glass-bg);
  backdrop-filter: var(--fa-blur);
  -webkit-backdrop-filter: var(--fa-blur);
  box-shadow: 0 1px 0 var(--fa-specular-top) inset;
  color: var(--fa-text-muted);
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s ease;
}

.fa-chip[data-active="true"] {
  background: linear-gradient(145deg, rgba(10, 102, 255, 0.90), rgba(2, 132, 199, 0.84));
  color: #ffffff;
  border-color: rgba(255, 255, 255, 0.45);
  box-shadow: 0 6px 16px -4px rgba(10, 102, 255, 0.45), 0 1px 0 rgba(255, 255, 255, 0.45) inset;
}

.fa-scroll-row {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 4px;
  scrollbar-width: none;
}
.fa-scroll-row::-webkit-scrollbar { display: none; }
`;

export function injectLiquidGlassStyles() {
  if (typeof document === 'undefined') return;
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  el.textContent = CSS;
}
