// SPDX-License-Identifier: Apache-2.0
/**
 * Deterministic animation recipe for Wireseal's Stepped Harness Seal (L5) logo.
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

    const topOp = (0.88 + 0.12 * shift).toFixed(3);
    const botOp = (0.88 + 0.12 * (1 - shift)).toFixed(3);
    const coreScale = (0.94 + 0.14 * wave).toFixed(3);
    const sheenOp = (0.0 + 0.55 * wave).toFixed(3);

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${width}" height="${height}" fill="none">
  <g id="harness-bracket-top">
    <path d="M12 18C12 14.7 14.7 12 18 12H44L36.5 20.5H20.5V34.5L12 43V18Z" fill="#F4F4F6" fill-opacity="${topOp}" />
  </g>
  <g id="harness-bracket-bottom">
    <path d="M52 46C52 49.3 49.3 52 46 52H20L27.5 43.5H43.5V29.5L52 21V46Z" fill="#F4F4F6" fill-opacity="${botOp}" />
  </g>
  <g id="emerald-seal-core" transform="translate(32 32) scale(${coreScale}) rotate(45) translate(-32 -32)">
    <rect x="28" y="28" width="8" height="8" fill="#10B981" />
    <rect x="28" y="28" width="8" height="8" fill="#34D399" fill-opacity="${sheenOp}" />
  </g>
</svg>`;
  },
};
