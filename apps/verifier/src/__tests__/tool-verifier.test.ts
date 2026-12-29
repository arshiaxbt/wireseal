// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { K2VV_MIN_TOOL_CALL_F1, runToolVerifier } from '../probes/tool-verifier.js';
import type { UpstreamInvoker } from '../types.js';
import { makeMockResponse } from './test-helpers.js';

describe('Universal K2VV / Auto Exacto Tool-Calling Verifier (@cfworker/json-schema)', () => {
  function passingInvoker(): UpstreamInvoker {
    return {
      async invoke(req) {
        const lastMsg = req.messages[req.messages.length - 1]!;
        if (lastMsg.role === 'tool') {
          return makeMockResponse({
            text: 'Audit ledger shows 95 passes and 1 failure for z-ai/glm-5.3:free with Trust Score 84.',
            finishReason: 'stop',
            toolCalls: [],
          });
        }

        const userText = lastMsg.content ?? '';
        if (userText.includes('Zurich')) {
          return makeMockResponse({
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'call_weather_1',
                type: 'function',
                function: {
                  name: 'get_weather_forecast',
                  arguments: JSON.stringify({ city: 'Zurich', units: 'celsius', days: 3 }),
                },
              },
            ],
          });
        }

        if (userText.includes('audit ledger')) {
          return makeMockResponse({
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'call_audit_1',
                type: 'function',
                function: {
                  name: 'query_audit_ledger',
                  arguments: JSON.stringify({
                    model_id: 'z-ai/glm-5.3:free',
                    window_hours: 24,
                    filters: { include_failures: true },
                  }),
                },
              },
            ],
          });
        }

        // Negative control prompt (12 * 7) -> no tool call
        return makeMockResponse({
          text: '84',
          finishReason: 'stop',
          toolCalls: [],
        });
      },
    };
  }

  it('passes authentic multi-turn tool-calling models with F1 = 1.0 (>= 0.73) and strict JSON Schema validation', async () => {
    const outcome = await runToolVerifier({
      provider: 'openrouter',
      upstreamModelId: 'prime-intellect/intellect-4:free',
      invoker: passingInvoker(),
    });

    expect(outcome.passed).toBe(true);
    expect(outcome.toolCallF1).toBe(1);
    expect(outcome.toolCallF1).toBeGreaterThanOrEqual(K2VV_MIN_TOOL_CALL_F1);
    expect(outcome.precision).toBe(1);
    expect(outcome.recall).toBe(1);
    expect(outcome.schemaValidRate).toBe(1);
    expect(outcome.finishReasonValidRate).toBe(1);
    expect(outcome.brokenParserDetected).toBe(false);
    expect(outcome.failureReason).toBeNull();
  });

  it.each(['extra-call', 'leaked-follow-up', 'leaked-control'] as const)('rejects %s alongside otherwise correct responses', async fault => {
    const base = passingInvoker();
    const outcome = await runToolVerifier({
      provider: 'openrouter', upstreamModelId: 'fixture',
      invoker: { async invoke(req) {
        const answer = await base.invoke(req);
        const isFollowUp = req.messages.at(-1)?.role === 'tool';
        if (fault === 'extra-call' && answer.toolCalls.length) {
          return { ...answer, toolCalls: [...answer.toolCalls, { ...answer.toolCalls[0]!, id: 'extra' }] };
        }
        if ((fault === 'leaked-follow-up' && isFollowUp) ||
            (fault === 'leaked-control' && !isFollowUp && !answer.toolCalls.length)) {
          return { ...answer, text: answer.text + ' <tool_call>{"name":"unexpected"}</tool_call>' };
        }
        return answer;
      } },
    });
    expect(outcome.passed).toBe(false);
    if (fault !== 'extra-call') expect(outcome.brokenParserDetected).toBe(true);
    expect(outcome.taskDiagnostics.some(d => d.outcome === 'fp' || d.outcome === 'fn')).toBe(true);
  });

  it('detects broken upstream tool-call parser leaking raw JSON into text content with finish_reason="stop"', async () => {
    const invoker: UpstreamInvoker = {
      async invoke(req) {
        const userText = req.messages[req.messages.length - 1]?.content ?? '';
        if (userText.includes('Zurich')) {
          // Broken parser dumps raw tool payload into plain assistant text!
          return makeMockResponse({
            text: '<tool_call>{"name": "get_weather_forecast", "arguments": {"city": "Zurich", "units": "celsius", "days": 3}}</tool_call>',
            finishReason: 'stop',
            toolCalls: [],
          });
        }
        if (userText.includes('audit ledger')) {
          // Broken parser returns malformed JSON in arguments!
          return makeMockResponse({
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'call_bad_json',
                type: 'function',
                function: {
                  name: 'query_audit_ledger',
                  arguments: '{"model_id": "z-ai/glm-5.3:free", "window_hours": 24, broken_json',
                },
              },
            ],
          });
        }
        return makeMockResponse({ text: '84', finishReason: 'stop', toolCalls: [] });
      },
    };

    const outcome = await runToolVerifier({
      provider: 'groq',
      upstreamModelId: 'qwen/qwen3.8-27b',
      invoker,
    });

    expect(outcome.passed).toBe(false);
    expect(outcome.brokenParserDetected).toBe(true);
    expect(outcome.toolCallF1).toBeLessThan(K2VV_MIN_TOOL_CALL_F1);
    expect(outcome.failureReason).toMatch(/Broken upstream tool-call parser|F1 below threshold/);
  });

  it('rejects strict JSON Schema Draft-7 violations (invalid enum, out-of-range integer, additionalProperties)', async () => {
    const invoker: UpstreamInvoker = {
      async invoke(req) {
        const userText = req.messages[req.messages.length - 1]?.content ?? '';
        if (userText.includes('Zurich')) {
          return makeMockResponse({
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'call_bad_schema_1',
                type: 'function',
                function: {
                  name: 'get_weather_forecast',
                  // Invalid enum 'kelvin' + days=99 exceeds max 7 + unexpected extra property
                  arguments: JSON.stringify({
                    city: 'Zurich',
                    units: 'kelvin',
                    days: 99,
                    extraField: true,
                  }),
                },
              },
            ],
          });
        }
        if (userText.includes('audit ledger')) {
          return makeMockResponse({
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'call_bad_schema_2',
                type: 'function',
                function: {
                  name: 'query_audit_ledger',
                  // Missing required nested `filters.include_failures`
                  arguments: JSON.stringify({
                    model_id: 'z-ai/glm-5.3:free',
                    window_hours: 24,
                    filters: {},
                  }),
                },
              },
            ],
          });
        }
        return makeMockResponse({ text: '84', finishReason: 'stop', toolCalls: [] });
      },
    };

    const outcome = await runToolVerifier({
      provider: 'openrouter',
      upstreamModelId: 'z-ai/glm-5.3:free',
      invoker,
    });

    expect(outcome.passed).toBe(false);
    expect(outcome.schemaValidRate).toBe(0);
    expect(outcome.toolCallF1).toBe(0);
    expect(outcome.taskDiagnostics[0]?.schemaValid).toBe(false);
    expect(outcome.taskDiagnostics[0]?.schemaErrors.length).toBeGreaterThan(0);
    expect(outcome.taskDiagnostics[1]?.schemaValid).toBe(false);
  });

  it('penalizes spurious tool calls on the negative non-tool control prompt', async () => {
    const invoker: UpstreamInvoker = {
      async invoke(req) {
        const lastMsg = req.messages[req.messages.length - 1]!;
        if (lastMsg.role === 'tool') {
          return makeMockResponse({ text: 'Trust Score 84 (95 passed)', finishReason: 'stop' });
        }
        const userText = lastMsg.content ?? '';
        if (userText.includes('Zurich')) {
          return makeMockResponse({
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'c1',
                type: 'function',
                function: {
                  name: 'get_weather_forecast',
                  arguments: JSON.stringify({ city: 'Zurich', units: 'celsius', days: 3 }),
                },
              },
            ],
          });
        }
        if (userText.includes('audit ledger')) {
          // Missed second positive tool call
          return makeMockResponse({ text: 'Cannot check ledger', finishReason: 'stop' });
        }
        // Hallucinates a tool call on 12 * 7!
        return makeMockResponse({
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: 'c_spurious',
              type: 'function',
              function: {
                name: 'get_weather_forecast',
                arguments: JSON.stringify({ city: 'Math', units: 'celsius', days: 1 }),
              },
            },
          ],
        });
      },
    };

    const outcome = await runToolVerifier({
      provider: 'nvidia-nim',
      upstreamModelId: 'qwen/qwen4-35b-a3b',
      invoker,
    });

    expect(outcome.passed).toBe(false);
    expect(outcome.precision).toBeLessThan(1);
    expect(outcome.recall).toBeLessThan(1);
    expect(outcome.toolCallF1).toBeLessThan(K2VV_MIN_TOOL_CALL_F1);
  });
});
