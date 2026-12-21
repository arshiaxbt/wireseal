# Wireseal Emerald-Core Seal Prism — Motion Specification

## Overview

- **Canonical SVG Master:** `docs/assets/wireseal-logo.svg` (`160×160`, transparent alpha)
- **Target Surfaces:** GitHub `README.md` hero emblem (conservative animated GIF + static PNG fallback inside `<picture>`).
- **Duration & Loop:** `2.4s` seamless loop (`48` frames @ `20 fps`), `t = 0` matches `t = 2.4s` exactly.
- **Transparency:** Preserved (`preserveTransparency: true`, zero background rectangle).
- **Reduced Motion State:** Frame `0` (`docs/assets/wireseal-logo-static.png`) — matches canonical static SVG first frame.

## Named Layers & Keyframes

| Layer ID | Property | Motion & Easing |
| :--- | :--- | :--- |
| `prism-shell-top` | `fill-opacity` | Subtle architectural specular shift between `0.38` and `0.58` over `2.4s` (`phase = 2πt/T`). |
| `prism-shell-left` | `fill-opacity` | Counter-phase facet depth modulation (`0.84` ↔ `1.00`) giving gentle isometric light rotation. |
| `prism-fold-front` | `fill` | High-contrast architectural titanium surface anchored cleanly across both GitHub Dark & Light canvases. |
| `emerald-facet-upper` | `fill-opacity` | Cryptographic seal charge wave (`0.72` → `1.00` → `0.72`, cosine wave). |
| `emerald-facet-core` | `fill` & highlight overlay | Living `#10B981` → `#34D399` inner seal sheen pulsing smoothly once per `2.4s` loop. |

## Constraints

- Self-contained SVG per frame: zero scripts, zero `<foreignObject>`, zero external URLs, zero background box.
- Legible across both GitHub Dark (`#0D1117`) and GitHub Light (`#FFFFFF`) with crisp `#52525B` architectural facet edges.
