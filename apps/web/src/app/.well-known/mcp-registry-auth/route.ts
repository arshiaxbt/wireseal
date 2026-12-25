// SPDX-License-Identifier: AGPL-3.0-only

const MCP_REGISTRY_AUTH_RECORD =
  'v=MCPv1; k=ed25519; p=l8yJV+4Z8hB1gDlCNGiHXIWvLYaPufK17Y0i5IuruQg=\n';

export async function GET() {
  return new Response(MCP_REGISTRY_AUTH_RECORD, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'X-Robots-Tag': 'noindex, follow',
    },
  });
}
