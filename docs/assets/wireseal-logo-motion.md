# Wireseal L6 Logo — Motion Specification

## Overview

- **Canonical SVG Master:** `docs/assets/wireseal-logo.svg` (`160×160`, transparent alpha)
- **Target Surfaces:** GitHub `README.md` hero emblem (conservative animated GIF + static PNG fallback inside `<picture>`).
- **Duration & Loop:** `2.4s` seamless loop (`48` frames @ `20 fps`), `t = 0` matches `t = 2.4s` exactly.
- **Transparency:** Preserved (`preserveTransparency: true`, zero background rectangle).
- **Reduced Motion State:** Frame `0` (`docs/assets/wireseal-logo-static.png`) — identical to canonical static SVG first frame.

## Named Layers & Keyframes

| Layer ID | Property | Motion & Easing |
| :--- | :--- | :--- |
| `conduit-wire` | `stroke-opacity` | Subtle cosine shimmer between `0.55` and `0.85` over `2.4s` (`phase = 2πt/T`). |
| `gate-frame` | `fill-opacity` | Calm emerald inner wash breathing from `0.06` to `0.15` synchronized with `seal-core`. |
| `emerald-beam` | `stroke-width` & `stroke-opacity` | Gentle verification pulse: `stroke-width` `10.0 → 11.4 → 10.0`, `opacity` `0.90 → 1.0 → 0.90`. |
| `seal-ring` | `r` & `stroke-opacity` | Expanding cryptographic seal ripple from `r = 10` (`opacity 0.55`) to `r = 25` (`opacity 0.0`) with smooth ease-out `(1 - (1 - p)^2)` per cycle. |
| `seal-core` | `r` | Tactile emerald center breathe: `r = 9.6 → 11.2 → 9.6` (cosine wave). |

## Constraints

- Self-contained SVG per frame: zero scripts, zero `<foreignObject>`, zero external URLs, zero background box.
- Works legibly on both GitHub Dark (`#0D1117`) and GitHub Light (`#FFFFFF`) via mid-contrast `#64748B` slate frame + `#10B981` emerald seal.
