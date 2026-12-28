// SPDX-License-Identifier: AGPL-3.0-only

/** Keep credentials in the launching environment, outside the project config. */
export function buildOpenCodeConfig(apiBase: string, modelId: string): string {
  return JSON.stringify(
    {
      $schema: 'https://opencode.ai/config.json',
      provider: {
        wireseal: {
          npm: '@ai-sdk/openai-compatible',
          name: 'Wireseal ($0 Free AI)',
          options: {
            baseURL: `${apiBase}/v1`,
            apiKey: '{env:WIRESEAL_API_KEY}',
          },
          models: { [modelId]: { name: modelId } },
        },
      },
    },
    null,
    2,
  );
}
