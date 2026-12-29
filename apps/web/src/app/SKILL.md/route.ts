// SPDX-License-Identifier: AGPL-3.0-only
import type {} from 'next';
import { buildSkillMarkdownResponse } from '@/lib/skill-markdown';

export async function GET() {
  return buildSkillMarkdownResponse();
}

export async function HEAD() {
  const res = buildSkillMarkdownResponse();
  return new Response(null, { status: res.status, headers: res.headers });
}
