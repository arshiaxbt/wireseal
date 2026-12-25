// SPDX-License-Identifier: AGPL-3.0-only
import type {} from 'next';
import {
  buildSkillMarkdownResponse,
  WIRESEAL_VERIFY_SKILL_MARKDOWN,
} from '@/lib/skill-markdown';

export function GET() {
  return buildSkillMarkdownResponse(WIRESEAL_VERIFY_SKILL_MARKDOWN);
}
