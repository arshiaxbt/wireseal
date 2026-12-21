// SPDX-License-Identifier: Apache-2.0
/**
 * Deterministic animation recipe for Wireseal's Emerald-Core Seal Prism logo.
 * Conforms to animated-readme-logo export-recipe schemaVersion 1.
 */
export default {
  schemaVersion: 1,
  source: 'docs/assets/wireseal-logo.svg',
  staticOutput: 'docs/assets/wireseal-logo-static.png',
  animatedOutput: 'docs/assets/wireseal-logo-animated.gif',
  width: 160,
  height: 160,
  fps: 20,
  frameCount: 48,
  maxFileBytes: 1024 * 1024,
  gifMaxColors: 64,
  preserveTransparency: true,
  renderFrame({ frameIndex, width, height, frameCount }) {
    const p = frameCount > 0 ? (frameIndex % frameCount) / frameCount : 0;
    const wave = 0.5 - 0.5 * Math.cos(2 * Math.PI * p); // 0 -> 1 -> 0 seamless loop
    const shift = 0.5 - 0.5 * Math.cos(2 * Math.PI * ((p + 0.25) % 1));

    const topOp = (0.86 + 0.14 * shift).toFixed(3);
    const leftOp = (0.88 + 0.12 * (1 - shift)).toFixed(3);
    const rightOp = (0.88 + 0.12 * shift).toFixed(3);
    const upperEmOp = (0.80 + 0.20 * wave).toFixed(3);
    const sheenOp = (0.0 + 0.45 * wave).toFixed(3);

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${width}" height="${height}" fill="none">
  <g id="prism-shell-top">
    <polygon points="32,6 55,19 32,32 9,19" fill="#3F3F46" fill-opacity="${topOp}" />
  </g>
  <g id="prism-shell-left">
    <polygon points="9,19 32,32 32,58 9,45" fill="#71717A" fill-opacity="${leftOp}" />
  </g>
  <g id="prism-shell-right">
    <polygon points="55,19 55,45 32,58 32,32" fill="#27272A" fill-opacity="${rightOp}" />
  </g>
  <g id="prism-fold-front">
    <polygon points="9,19 22,11.5 32,32 42,11.5 55,19 32,58" fill="#E4E4E7" />
  </g>
  <g id="emerald-facet-upper">
    <polygon points="32,32 19,24.5 32,17" fill="#059669" fill-opacity="${upperEmOp}" />
  </g>
  <g id="emerald-facet-core">
    <polygon points="32,32 45,24.5 32,48" fill="#10B981" />
    <polygon points="32,32 45,24.5 32,48" fill="#34D399" fill-opacity="${sheenOp}" />
  </g>
</svg>`;
  },
};
