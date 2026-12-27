// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';

const types = [
  'boolean',
  'predicate',
  'noul',
  'choice',
  'multi_choice',
  'score',
  'locate',
  'box',
] as const;
const question = z.looseObject({
  type: z.enum(types),
  criteria: z.unknown().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
});
const probability = z.number().min(0).max(1);
const confidence = {
  confidence: probability.optional(),
  probabilities: z.record(z.string(), probability).optional(),
};
const span = z.object({ start: z.int().nonnegative(), end: z.int().nonnegative() });
const box = z.object({
  left: probability,
  right: probability,
  top: probability,
  bottom: probability,
});
const answerShape = z.union([
  z.boolean(),
  z.looseObject({ type: z.enum(['boolean', 'predicate']), value: z.boolean(), ...confidence }),
  z.looseObject({ type: z.literal('boolean'), boolean: z.boolean(), ...confidence }),
  z.looseObject({ type: z.literal('predicate'), predicate: z.boolean(), ...confidence }),
  z.looseObject({ type: z.literal('noul'), noul: probability, ...confidence }),
  z.looseObject({ type: z.literal('choice'), choice: z.string(), ...confidence }),
  z.looseObject({ type: z.literal('multi_choice'), choices: z.array(z.string()), ...confidence }),
  z.looseObject({ type: z.literal('score'), score: z.number(), ...confidence }),
  z.looseObject({ type: z.literal('locate'), span, ...confidence }),
  z.looseObject({ type: z.literal('locate'), locate: span, ...confidence }),
  z.looseObject({ type: z.literal('box'), box, ...confidence }),
]);

export const decisionRequestSchema = {
  type: 'object',
  properties: {
    model: { type: 'string', default: 'wireseal/decision' },
    state: { not: { type: 'null' }, description: 'Structured JSON or text to evaluate.' },
    input: { not: { type: 'null' }, description: 'Alias for state.' },
    temperature: { type: 'number', minimum: 0 },
    questions: {
      type: 'object',
      minProperties: 1,
      additionalProperties: z.toJSONSchema(question, { io: 'input' }),
    },
  },
  required: ['questions'],
  anyOf: [{ required: ['state'] }, { required: ['input'] }],
};

export const decisionResponseSchema = {
  type: 'object',
  required: ['answers'],
  properties: {
    id: { type: 'string' },
    model: { type: 'string' },
    answers: {
      type: 'object',
      minProperties: 1,
      additionalProperties: z.toJSONSchema(answerShape, { io: 'input' }),
      description:
        'One answer per question ID. Boolean predicates may return a boolean or noul probability. Choices use declared labels and scores use the question scale. Confidence and probabilities range from 0 to 1.',
    },
  },
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function labels(question: Record<string, unknown>): string[] {
  const criteria = question.criteria ?? question.choices ?? question.options;
  if (Array.isArray(criteria))
    return criteria.filter((item): item is string => typeof item === 'string');
  return record(criteria) ? Object.keys(criteria) : [];
}

function scoreRange(question: Record<string, unknown>): [number, number] {
  const low = question.min ?? question.minimum ?? 0;
  const high =
    question.max ??
    question.maximum ??
    (Array.isArray(question.criteria) ? question.criteria.length - 1 : 1);
  return [typeof low === 'number' ? low : NaN, typeof high === 'number' ? high : NaN];
}

export function validDecisionQuestions(questions: Record<string, unknown>): boolean {
  return (
    Object.keys(questions).length > 0 &&
    Object.entries(questions).every(([key, q]) => {
      if (!key.trim() || !record(q) || !question.safeParse(q).success) return false;
      if (q.type === 'choice' || q.type === 'multi_choice') return labels(q).length > 0;
      if (q.type === 'score') {
        const [min, max] = scoreRange(q);
        return Number.isFinite(min) && Number.isFinite(max) && min <= max;
      }
      return true;
    })
  );
}

// Enforce relationships the static schema cannot express, such as a score's question-specific scale.
function validAnswer(q: Record<string, unknown>, raw: unknown): boolean {
  const parsed = answerShape.safeParse(raw);
  if (!parsed.success) return false;
  const answer = parsed.data;
  const binary = q.type === 'predicate' || q.type === 'boolean' || q.type === 'noul';
  if (typeof answer === 'boolean') return binary && q.type !== 'noul';
  if (answer.type !== q.type && !(binary && answer.type === 'noul')) return false;
  const choices = labels(q);
  if (answer.probabilities) {
    const keys = Object.keys(answer.probabilities);
    if (!keys.length || (q.type !== 'score' && !keys.every((key) => choices.includes(key))))
      return false;
  }
  switch (answer.type) {
    case 'predicate':
    case 'boolean':
    case 'noul':
      return true;
    case 'choice':
      return choices.includes(answer.choice);
    case 'multi_choice':
      return answer.choices.every((choice) => choices.includes(choice));
    case 'score': {
      const [min, max] = scoreRange(q);
      return answer.score >= min && answer.score <= max;
    }
    case 'locate': {
      const location = answer.span ?? answer.locate;
      return (
        record(location) &&
        typeof location.start === 'number' &&
        typeof location.end === 'number' &&
        location.end >= location.start
      );
    }
    case 'box':
      return answer.box.left <= answer.box.right && answer.box.top <= answer.box.bottom;
  }
}

export function validDecision(value: unknown, questions: Record<string, unknown>): boolean {
  if (!record(value) || value.error || !record(value.answers)) return false;
  if (value.id !== undefined && typeof value.id !== 'string') return false;
  if (value.model !== undefined && typeof value.model !== 'string') return false;
  const answers = value.answers;
  const count = Object.keys(answers).length;
  return (
    count > 0 &&
    count === Object.keys(questions).length &&
    Object.entries(questions).every(
      ([key, q]) => record(q) && Object.hasOwn(answers, key) && validAnswer(q, answers[key]),
    )
  );
}
