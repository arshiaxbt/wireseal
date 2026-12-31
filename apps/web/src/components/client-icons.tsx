// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { cn } from '@/lib/utils';

export type ClientIconKey =
  | 'claude'
  | 'chatgpt'
  | 'cursor'
  | 'vscode'
  | 'windsurf'
  | 'claudecode'
  | 'opencode'
  | 'typescript'
  | 'vercel'
  | 'roo'
  | 'cline'
  | 'kilo'
  | 'openwebui'
  | 'n8n'
  | 'python'
  | 'javascript'
  | 'curl'
  | 'cli'
  | 'mcp';

/**
 * Crisp 24x24 monochrome vector brand marks for Wireseal MCP & direct API clients.
 * Uses `currentColor` so icons adapt cleanly across obsidian dark and porcelain light themes.
 */
export function ClientIcon({
  client,
  size = 20,
  className,
}: {
  readonly client: ClientIconKey;
  readonly size?: number;
  readonly className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      {renderClientGlyph(client)}
    </svg>
  );
}

function renderClientGlyph(client: ClientIconKey): React.ReactNode {
  switch (client) {
    case 'claude':
      // Anthropic / Claude precision 12-spoke sunburst centered at (12, 12)
      return (
        <>
          <circle cx="12" cy="12" r="2.2" fill="currentColor" />
          <path
            d="M12 12L12 2.2M12 12L16.3 4.55M12 12L20.14 7.3M12 12L21.8 12M12 12L19.36 16.25M12 12L16.75 20.23M12 12L12 21.8M12 12L7.7 19.45M12 12L3.86 16.7M12 12L2.2 12M12 12L4.64 7.75M12 12L7.25 3.77"
            stroke="currentColor"
            strokeWidth="1.95"
            strokeLinecap="round"
          />
        </>
      );

    case 'chatgpt':
      // OpenAI hexagonal blossom swirl
      return (
        <path
          fill="currentColor"
          d="M20.562 10.188c.25-.688.313-1.376.25-2.063c-.062-.687-.312-1.375-.625-2c-.562-.937-1.375-1.687-2.312-2.125c-1-.437-2.063-.562-3.125-.312c-.5-.5-1.063-.938-1.688-1.25S11.687 2 11 2a5.17 5.17 0 0 0-3 .938c-.875.624-1.5 1.5-1.813 2.5c-.75.187-1.375.5-2 .875c-.562.437-1 1-1.375 1.562c-.562.938-.75 2-.625 3.063a5.44 5.44 0 0 0 1.25 2.874a4.7 4.7 0 0 0-.25 2.063c.063.688.313 1.375.625 2c.563.938 1.375 1.688 2.313 2.125c1 .438 2.062.563 3.125.313c.5.5 1.062.937 1.687 1.25S12.312 22 13 22a5.17 5.17 0 0 0 3-.937c.875-.625 1.5-1.5 1.812-2.5a4.54 4.54 0 0 0 1.938-.875c.562-.438 1.062-.938 1.375-1.563c.562-.937.75-2 .625-3.062c-.125-1.063-.5-2.063-1.188-2.876m-7.5 10.5c-1 0-1.75-.313-2.437-.875c0 0 .062-.063.125-.063l4-2.312a.5.5 0 0 0 .25-.25a.57.57 0 0 0 .062-.313V11.25l1.688 1v4.625a3.685 3.685 0 0 1-3.688 3.813M5 17.25c-.438-.75-.625-1.625-.438-2.5c0 0 .063.063.125.063l4 2.312a.56.56 0 0 0 .313.063c.125 0 .25 0 .312-.063l4.875-2.812v1.937l-4.062 2.375A3.7 3.7 0 0 1 7.312 19c-1-.25-1.812-.875-2.312-1.75M3.937 8.563a3.8 3.8 0 0 1 1.938-1.626v4.751c0 .124 0 .25.062.312a.5.5 0 0 0 .25.25l4.875 2.813l-1.687 1l-4-2.313a3.7 3.7 0 0 1-1.75-2.25c-.25-.937-.188-2.062.312-2.937M17.75 11.75l-4.875-2.812l1.687-1l4 2.312c.625.375 1.125.875 1.438 1.5s.5 1.313.437 2.063a3.7 3.7 0 0 1-.75 1.937c-.437.563-1 1-1.687 1.25v-4.75c0-.125 0-.25-.063-.312c0 0-.062-.126-.187-.188m1.687-2.5s-.062-.062-.125-.062l-4-2.313c-.125-.062-.187-.062-.312-.062s-.25 0-.313.062L9.812 9.688V7.75l4.063-2.375c.625-.375 1.312-.5 2.062-.5c.688 0 1.375.25 2 .688c.563.437 1.063 1 1.313 1.625s.312 1.375.187 2.062m-10.5 3.5l-1.687-1V7.063c0-.688.187-1.438.562-2C8.187 4.438 8.75 4 9.375 3.688a3.37 3.37 0 0 1 2.062-.313c.688.063 1.375.375 1.938.813c0 0-.063.062-.125.062l-4 2.313a.5.5 0 0 0-.25.25c-.063.125-.063.187-.063.312zm.875-2L12 9.5l2.187 1.25v2.5L12 14.5l-2.188-1.25z"
        />
      );

    case 'cursor':
      // Grok Build (xAI Grok mark)
      return (
        <path
          fill="currentColor"
          fillRule="evenodd"
          d="m9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272c.98 2.369.542 5.215-1.41 7.169s-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953c2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383L24 .5l-3.301 3.305v-.01L9.267 15.292m-1.644 1.431c-2.792-2.67-2.31-6.801.071-9.184c1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.8 7.8 0 0 0-1.829-1A8.975 8.975 0 0 0 5.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764c1.022 2.487-.653 4.246-2.34 6.022c-.599.63-1.199 1.259-1.682 1.925l7.62-6.815"
        />
      );

    case 'vscode':
      // Visual Studio Code folded ribbon
      return (
        <path
          fill="currentColor"
          fillRule="evenodd"
          d="M17.2 2.2a1.2 1.2 0 0 1 1.02.11l3.15 1.54a1.2 1.2 0 0 1 .63 1.06v14.18a1.2 1.2 0 0 1-.63 1.06l-3.15 1.54a1.2 1.2 0 0 1-1.36-.23L9.3 14.6l-4.24 3.22a.9.9 0 0 1-1.15-.05l-1.56-1.42a.9.9 0 0 1 0-1.33L6.06 12 2.35 8.98a.9.9 0 0 1 0-1.33l1.56-1.42a.9.9 0 0 1 1.15-.05L9.3 9.4l7.56-6.86a1.2 1.2 0 0 1 .34-.34ZM17.3 7.6L11.75 12l5.55 4.4V7.6Z"
        />
      );

    case 'windsurf':
      // Windsurf cascading dual wave ribbon
      return (
        <>
          <path
            fill="currentColor"
            d="M21 5.1c-2.3 0-3.6 1.2-4.6 3.4l-2.3 5.1c-.45 1-1 1.5-1.8 1.5-.75 0-1.25-.45-1.65-1.5L9.4 10.3C8.5 7.9 7.1 6.7 4.9 6.7H3v2.6h1.7c.95 0 1.5.5 1.9 1.6l1.25 3.3c.9 2.4 2.25 3.7 4.45 3.7 2.1 0 3.55-1.2 4.55-3.4l2.3-5.1c.45-1 1-1.6 1.85-1.6V5.1Z"
          />
          <path
            fill="currentColor"
            fillOpacity="0.55"
            d="M21 10.7c-1.2 0-2 .65-2.6 1.95l-1.5 3.35c-.9 2-2.2 3-4.1 3-1.4 0-2.5-.55-3.3-1.65.85 1.55 2.25 2.45 4.1 2.45 2.05 0 3.45-1.15 4.4-3.25l1.5-3.35c.35-.75.8-1.15 1.5-1.15V10.7Z"
          />
        </>
      );

    case 'claudecode':
      // Claude Code terminal frame with chevron prompt & compact starburst
      return (
        <>
          <rect
            x="2.5"
            y="4"
            width="19"
            height="16"
            rx="3.2"
            stroke="currentColor"
            strokeWidth="1.75"
          />
          <path
            d="M6.8 9.4 9.8 12l-3 2.6"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            fill="currentColor"
            d="M15.4 8.2c.3 0 .55.25.55.55v2.05l1.78-1.02a.55.55 0 1 1 .55.95L16.5 11.75l1.78 1.02a.55.55 0 1 1-.55.95l-1.78-1.02v2.05a.55.55 0 1 1-1.1 0V12.7l-1.78 1.02a.55.55 0 1 1-.55-.95l1.78-1.02-1.78-1.02a.55.55 0 1 1 .55-.95l1.78 1.02V8.75c0-.3.25-.55.55-.55Z"
          />
        </>
      );

    case 'mcp':
      // Official Model Context Protocol interlocking diagonal arches
      return (
        <path
          d="M4.2 12.2 11.6 4.8a2.6 2.6 0 0 1 3.7 3.7l-5.9 5.9M7.7 15.8l7.6-7.6a2.6 2.6 0 0 1 3.7 3.7l-5.9 5.9 2.4 2.4"
          stroke="currentColor"
          strokeWidth="1.85"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );

    case 'opencode':
      return (
        <g fill="currentColor">
          <path fillRule="evenodd" d="M4 2h16v20H4zM8 6v12h8V6z" />
          <path fillOpacity="0.24" d="M8 10h8v8H8z" />
        </g>
      );

    case 'typescript':
      return (
        <path
          fill="currentColor"
          fillRule="evenodd"
          d="M2 2h20v20H2zM5 10v2h2.5v8h2.2v-8h2.5v-2zm14.7 1.5c-1.6-2.7-6.7-2.1-6.7 1.3 0 3.5 4.9 2.9 4.9 4.6 0 1.2-2.5 1.4-3.5-.3l-1.8 1.1c1.7 3.2 7.5 2.7 7.5-.9 0-3.6-4.9-3-4.9-4.6 0-1.1 1.9-1.3 2.8 0z"
        />
      );

    case 'vercel':
      return <path fill="currentColor" d="M12 3 23 21H1z" />;

    case 'roo':
      return (
        <path
          fill="currentColor"
          d="m18 2 1 4 3 2-1 1.5-3-.3-3.5 5.3 1 3.5 4 2H14l-2.7-4C8.4 19 5 20 1 19c4.5-1.2 6.7-3.3 8-6.2C10 10.4 12 10 14 9l2.4-3.3L15 2l2.4 2.2z"
        />
      );

    case 'cline':
      // Cline autonomous coding agent bot visor
      return (
        <>
          <path
            d="M12 3.2v2.6"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <rect
            x="4"
            y="6.2"
            width="16"
            height="13.2"
            rx="4"
            stroke="currentColor"
            strokeWidth="1.8"
          />
          <rect x="8.2" y="10.4" width="2.4" height="4.4" rx="1.2" fill="currentColor" />
          <rect x="13.4" y="10.4" width="2.4" height="4.4" rx="1.2" fill="currentColor" />
        </>
      );

    case 'kilo':
      // Kilo Code geometric angular K monogram
      return (
        <path
          fill="currentColor"
          d="M5 4h3.4v6.7L15.1 4h4.4l-7.2 7.2L19.8 20h-4.4l-5.6-6.5-1.4 1.4V20H5V4Z"
        />
      );

    case 'openwebui':
      // OpenWebUI iconic OI monogram
      return (
        <>
          <path
            fill="currentColor"
            fillRule="evenodd"
            d="M9.4 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Zm0 3.2a4.3 4.3 0 1 1 0 8.6 4.3 4.3 0 0 1 0-8.6Z"
          />
          <rect x="18.2" y="4.8" width="3.1" height="14.4" rx="1.55" fill="currentColor" />
        </>
      );

    case 'n8n':
      // n8n connected workflow automation nodes
      return (
        <>
          <path
            d="M7.5 12h3.1m4.6 0c1.3 0 1.4-4.5 2.8-4.5m-2.8 4.5c1.3 0 1.4 4.5 2.8 4.5"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="5.2" cy="12" r="2.3" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="12.9" cy="12" r="2.3" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="19.8" cy="7.5" r="2" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="19.8" cy="16.5" r="2" stroke="currentColor" strokeWidth="1.8" />
        </>
      );

    case 'python':
      // Python interlocking dual snakes
      return (
        <>
          <path
            fill="currentColor"
            d="M11.9 2.5c-3.9 0-3.65 1.7-3.65 1.7v1.76h3.72v.53H6.77S4.2 6.2 4.2 10.22c0 4.02 2.24 3.88 2.24 3.88h1.34v-1.87s-.07-2.24 2.2-2.24h3.8s2.13.03 2.13-2.06V4.47s.32-1.97-4.01-1.97Zm-2.1 1.14a.69.69 0 1 1 0 1.38.69.69 0 0 1 0-1.38Z"
          />
          <path
            fill="currentColor"
            fillOpacity="0.72"
            d="M12.1 21.5c3.9 0 3.65-1.7 3.65-1.7v-1.76h-3.72v-.53h5.2s2.57.29 2.57-3.73c0-4.02-2.24-3.88-2.24-3.88h-1.34v1.87s.07 2.24-2.2 2.24h-3.8s-2.13-.03-2.13 2.06v3.46s-.32 1.97 4.01 1.97Zm2.1-1.14a.69.69 0 1 1 0-1.38.69.69 0 0 1 0 1.38Z"
          />
        </>
      );

    case 'javascript':
      // Rounded JS monogram badge
      return (
        <path
          fill="currentColor"
          fillRule="evenodd"
          d="M5.2 3h13.6A2.2 2.2 0 0 1 21 5.2v13.6a2.2 2.2 0 0 1-2.2 2.2H5.2A2.2 2.2 0 0 1 3 18.8V5.2A2.2 2.2 0 0 1 5.2 3Zm6.3 7.6H9.8v4.85c0 .74-.3 1.05-.9 1.05-.42 0-.72-.2-.93-.58l-1.34.81c.4.82 1.19 1.37 2.34 1.37 1.54 0 2.53-.82 2.53-2.62V10.6Zm4.42-.1c-1.56 0-2.56.85-2.56 2.13 0 1.24.75 1.82 2.08 2.24l.42.14c.74.24 1.08.46 1.08.95 0 .49-.42.82-1.08.82-.74 0-1.2-.36-1.5-.92l-1.36.79c.45.95 1.37 1.65 2.89 1.65 1.72 0 2.86-.89 2.86-2.34 0-1.34-.78-1.92-2.22-2.38l-.42-.14c-.66-.22-.97-.41-.97-.86 0-.4.33-.7.88-.7.53 0 .88.24 1.17.74l1.31-.84c-.46-.84-1.26-1.28-2.58-1.28Z"
        />
      );

    case 'curl':
      // cURL transfer chevrons with curly protocol braces
      return (
        <path
          d="M7.4 5.2C5.9 5.2 5.2 6 5.2 7.4v2.3c0 1.2-.6 1.9-1.7 2.3 1.1.4 1.7 1.1 1.7 2.3v2.3c0 1.4.7 2.2 2.2 2.2m9.2-13.6c1.5 0 2.2.8 2.2 2.2v2.3c0 1.2.6 1.9 1.7 2.3-1.1.4-1.7 1.1-1.7 2.3v2.3c0 1.4-.7 2.2-2.2 2.2M9.2 12h5.6m-2.4-2.4L14.8 12l-2.4 2.4"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );

    case 'cli':
      // Crisp CLI terminal box with prompt
      return (
        <>
          <rect
            x="2.8"
            y="4.2"
            width="18.4"
            height="15.6"
            rx="3"
            stroke="currentColor"
            strokeWidth="1.8"
          />
          <path
            d="M7.2 9.4 10.4 12l-3.2 2.6M12.4 14.6h4.2"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
  }
}
