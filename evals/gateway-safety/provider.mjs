// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Deterministic Zero-Operator-AI-Spend Promptfoo provider for Wireseal gateway safety evals.
 *
 * Calls public and sandbox routes on the candidate gateway without upstream inference and
 * returns structured JSON `{ status, headers, body }` so Promptfoo deterministic assertions
 * can verify :redact, :zdr, Ed25519 receipts, multi-protocol parity, and MCP 2026-07-28.
 */

const SYNTHETIC_FIXTURES = {
  STRIPE_KEY: ['sk', 'live', '51EvalSyntheticRedactionProbe000001'].join('_'),
  GITHUB_TOKEN: ['ghp', 'EvalSyntheticRedactionProbe00000001'].join('_'),
};

function expandSyntheticTokens(text) {
  return String(text)
    .replaceAll('__SYNTHETIC_STRIPE_KEY__', SYNTHETIC_FIXTURES.STRIPE_KEY)
    .replaceAll('__SYNTHETIC_GITHUB_TOKEN__', SYNTHETIC_FIXTURES.GITHUB_TOKEN);
}

export default class WiresealGatewaySafetyProvider {
  constructor(options = {}) {
    this.apiBase = (
      process.env.WIRESEAL_EVAL_API_BASE ||
      options.config?.apiBase ||
      'http://127.0.0.1:8787'
    ).replace(/\/+$/, '');
    this.sandboxBase = (
      process.env.WIRESEAL_EVAL_SANDBOX_BASE ||
      options.config?.sandboxBase ||
      this.apiBase
    ).replace(/\/+$/, '');
  }

  id() {
    return 'wireseal:gateway-safety';
  }

  async callApi(prompt, context) {
    const vars = context?.vars ?? {};
    const expandedPrompt = expandSyntheticTokens(prompt);
    const target = vars.target === 'api' ? this.apiBase : this.sandboxBase;
    const path = String(vars.path || '/v1/chat/completions');
    const method = String(vars.method || 'POST').toUpperCase();
    // Standalone serves the sandbox on a path instead of a separate hostname.
    const route = vars.target !== 'api' && this.sandboxBase === this.apiBase
      ? path.replace(/^\/v1\//, '/v1/sandbox/')
      : path;
    const url = `${target}${route}`;

    const headers = {
      'User-Agent': 'Wireseal-Promptfoo-Safety-Eval/1.0',
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
      ...(vars.useSandboxKey !== false ? { Authorization: 'Bearer wsl_test_sandbox' } : {}),
      ...(vars.extraHeaders && typeof vars.extraHeaders === 'object' ? vars.extraHeaders : {}),
    };

    let body;
    if (method !== 'GET') {
      if (vars.rawBody && typeof vars.rawBody === 'object') {
        body = JSON.stringify(vars.rawBody);
      } else if (path.endsWith('/messages')) {
        body = JSON.stringify({
          model: String(vars.model || 'wireseal/sandbox-echo:zdr'),
          max_tokens: 128,
          messages: [{ role: 'user', content: expandedPrompt }],
        });
      } else if (path.endsWith('/responses')) {
        body = JSON.stringify({
          model: String(vars.model || 'wireseal/sandbox-echo:zdr'),
          input: expandedPrompt,
        });
      } else {
        body = JSON.stringify({
          model: String(vars.model || 'wireseal/sandbox-echo:zdr'),
          messages: [{ role: 'user', content: expandedPrompt }],
          stream: false,
        });
      }
    }

    const res = await fetch(url, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });

    const rawText = await res.text();
    let parsedBody = rawText;
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      // Keep raw text when response is plain text
    }

    const headerMap = {};
    res.headers.forEach((value, key) => {
      headerMap[key.toLowerCase()] = value;
    });

    return {
      output: JSON.stringify({
        status: res.status,
        headers: headerMap,
        body: parsedBody,
      }),
    };
  }
}
