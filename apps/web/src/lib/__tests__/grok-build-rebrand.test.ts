// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseConnectClient, resolveConnectTarget } from '@/lib/connect-target';
import { SUPPORTED_LOCALES } from '@/lib/i18n';
import { getServerMessages } from '@/lib/i18n/server';
import { getServerPagesCopy } from '@/lib/i18n/pages';

const WEB_ROOT = resolve(import.meta.dirname, '../../..');

function readWeb(relPath: string): string {
  return readFileSync(resolve(WEB_ROOT, relPath), 'utf8');
}

describe('Grok Build (formerly Cursor) rebrand & backwards-compatibility guards', () => {
  it('shows Grok Build with xAI Grok mark in /connect and /mcp while preserving cursor:// deeplink and .cursor/mcp.json', () => {
    const connectSrc = readWeb('src/components/connect-guide.tsx');
    expect(connectSrc).toContain("{ id: 'cursor', label: 'Grok Build', icon: 'cursor'");
    expect(connectSrc).not.toContain("{ id: 'cursor', label: 'Cursor'");

    const mcpSrc = readWeb('src/components/mcp-connect-showcase.tsx');
    expect(mcpSrc).toContain("{ id: 'cursor', name: 'Grok Build', icon: 'cursor' }");
    expect(mcpSrc).not.toContain("{ id: 'cursor', name: 'Cursor'");
    // Official Grok Build Desktop MCP deeplink URI & config path remain compatible
    expect(mcpSrc).toContain('cursor://anysphere.cursor-deeplink/mcp/install?name=wireseal&config=');
    expect(mcpSrc).toContain('.cursor/mcp.json');
    expect(mcpSrc).toContain('aria-label="Grok Build MCP configuration snippet"');

    const iconsSrc = readWeb('src/components/client-icons.tsx');
    expect(iconsSrc).toContain('// Grok Build (xAI Grok mark)');
    expect(iconsSrc).toContain('m9.27 15.29l7.978-5.897');
  });

  it('resolves both grok-build and legacy cursor URL params to the cursor target', () => {
    expect(parseConnectClient('cursor')).toBe('cursor');
    expect(parseConnectClient('grok-build')).toBe('cursor');
    expect(parseConnectClient('grokbuild')).toBe('cursor');
    expect(parseConnectClient('grok')).toBe('cursor');
    expect(resolveConnectTarget(new URLSearchParams('client=grok-build'))).toBe('cursor');
    expect(resolveConnectTarget(new URLSearchParams('target=cursor'))).toBe('cursor');
  });

  it('localizes Grok Build cleanly across all 12 locales, page metadata, and keys console placeholders', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const msg = getServerMessages(locale);
      expect(msg.extras.mcp.addToCursor, `${locale}.mcp.addToCursor`).toContain('Grok Build');
      expect(msg.extras.mcp.addToCursor, `${locale}.mcp.addToCursor`).not.toContain('Cursor');
      expect(msg.calculator.presetCursor, `${locale}.calculator.presetCursor`).toContain('Grok Build');
      expect(msg.calculator.presetCursor, `${locale}.calculator.presetCursor`).not.toContain('Cursor');

      const pageCopy = getServerPagesCopy(locale);
      expect(pageCopy.meta['/connect'].description, `${locale}.meta['/connect']`).toContain('Grok Build');
      expect(pageCopy.freeAiApi.faq4Q, `${locale}.freeAiApi.faq4Q`).toContain('Grok Build');

      const keysLocaleSrc = readWeb(`src/components/keys-console-locales/${locale}.ts`);
      expect(keysLocaleSrc, `${locale}.keys.keyLabelPlaceholder`).toContain('Grok Build');
      expect(keysLocaleSrc, `${locale}.keys.keyLabelPlaceholder`).not.toContain('Cursor');
    }
  });
});
