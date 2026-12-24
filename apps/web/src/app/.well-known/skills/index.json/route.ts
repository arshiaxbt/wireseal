// SPDX-License-Identifier: AGPL-3.0-only
import type {} from 'next';
import { buildAgentSkillsIndexResponse } from '@/lib/skill-markdown';

export async function GET() {
  return buildAgentSkillsIndexResponse();
}
