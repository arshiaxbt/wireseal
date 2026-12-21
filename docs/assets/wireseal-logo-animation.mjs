// SPDX-License-Identifier: Apache-2.0
/**
 * Deterministic animation recipe for Wireseal's L6 Threaded Conduit Gate logo.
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
    const rippleEase = 1 - Math.pow(1 - p, 2);

    const wireOpacity = (0.55 + 0.3 * wave).toFixed(3);
    const gateFillOpacity = (0.06 + 0.09 * wave).toFixed(3);
    const beamWidth = (10.0 + 1.4 * wave).toFixed(2);
    const beamOpacity = (0.9 + 0.1 * wave).toFixed(3);
    const ringRadius = (10 + 15 * rippleEase).toFixed(2);
    const ringOpacity = (frameIndex === 0 ? 0.35 : Math.max(0, 0.55 * (1 - rippleEase))).toFixed(3);
    const coreRadius = (9.6 + 1.6 * wave).toFixed(2);

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" width="${width}" height="${height}" fill="none">
  <g id="conduit-wire">
    <path d="M28 132L132 28" stroke="#64748B" stroke-opacity="${wireOpacity}" stroke-width="8" stroke-linecap="round" />
  </g>
  <g id="gate-frame">
    <path d="M52 52H108V108H52V52Z" fill="#10B981" fill-opacity="${gateFillOpacity}" stroke="#64748B" stroke-width="8.4" stroke-linejoin="round" />
  </g>
  <g id="emerald-beam">
    <path d="M62 98L98 62" stroke="#10B981" stroke-opacity="${beamOpacity}" stroke-width="${beamWidth}" stroke-linecap="round" />
  </g>
  <g id="seal-ring">
    <circle cx="80" cy="80" r="${ringRadius}" stroke="#10B981" stroke-opacity="${ringOpacity}" stroke-width="3" />
  </g>
  <g id="seal-core">
    <circle cx="80" cy="80" r="${coreRadius}" fill="#10B981" />
  </g>
</svg>`;
  },
};
