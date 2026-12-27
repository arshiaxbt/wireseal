// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Declarative Checkly CLI synthetic monitors for Wireseal production surfaces.
 *
 * Usage (requires Checkly CLI & account auth):
 *   npx checkly test --config monitors/checkly/wireseal.check.ts
 *   npx checkly deploy
 */
import { ApiCheck, AssertionBuilder, CheckGroupV2, Frequency } from 'checkly/constructs';

const wiresealGroup = new CheckGroupV2('wireseal-core-group', {
  name: 'Wireseal Core Production Surfaces',
  activated: true,
  muted: false,
  locations: ['us-east-1', 'eu-central-1'],
  tags: ['wireseal', 'production', 'synthetic'],
  concurrency: 2,
});

new ApiCheck('wireseal-portal-edge', {
  name: 'Portal Edge (wireseal.dev)',
  group: wiresealGroup,
  frequency: Frequency.EVERY_5M,
  degradedResponseTime: 2500,
  maxResponseTime: 10000,
  request: {
    method: 'GET',
    url: 'https://wireseal.dev/',
    followRedirects: false,
    headers: [{ key: 'User-Agent', value: 'Wireseal-Checkly-Monitor/1.0' }],
    assertions: [
      AssertionBuilder.statusCode().equals(200),
      AssertionBuilder.headers('content-type').contains('text/html'),
      AssertionBuilder.headers('content-security-policy').contains("default-src 'self'"),
    ],
  },
});

new ApiCheck('wireseal-gateway-health', {
  name: 'Gateway Health (api.wireseal.dev/health)',
  group: wiresealGroup,
  frequency: Frequency.EVERY_5M,
  degradedResponseTime: 1500,
  maxResponseTime: 8000,
  request: {
    method: 'GET',
    url: 'https://api.wireseal.dev/health',
    followRedirects: false,
    headers: [{ key: 'User-Agent', value: 'Wireseal-Checkly-Monitor/1.0' }],
    assertions: [
      AssertionBuilder.statusCode().equals(200),
      AssertionBuilder.jsonBody('$.ok').equals(true),
    ],
  },
});

new ApiCheck('wireseal-gateway-models', {
  name: 'Gateway Catalog (api.wireseal.dev/v1/models)',
  group: wiresealGroup,
  frequency: Frequency.EVERY_5M,
  degradedResponseTime: 2000,
  maxResponseTime: 10000,
  request: {
    method: 'GET',
    url: 'https://api.wireseal.dev/v1/models',
    followRedirects: false,
    headers: [{ key: 'User-Agent', value: 'Wireseal-Checkly-Monitor/1.0' }],
    assertions: [
      AssertionBuilder.statusCode().equals(200),
      AssertionBuilder.jsonBody('$.object').equals('list'),
      AssertionBuilder.jsonBody('$.data[0].id').isNotNull(),
    ],
  },
});

new ApiCheck('wireseal-sandbox-models', {
  name: 'Zero-Spend Sandbox (sandbox.wireseal.dev)',
  group: wiresealGroup,
  frequency: Frequency.EVERY_5M,
  degradedResponseTime: 2000,
  maxResponseTime: 10000,
  request: {
    method: 'GET',
    url: 'https://sandbox.wireseal.dev/v1/models',
    followRedirects: false,
    headers: [{ key: 'User-Agent', value: 'Wireseal-Checkly-Monitor/1.0' }],
    assertions: [
      AssertionBuilder.statusCode().equals(200),
      AssertionBuilder.jsonBody('$.object').equals('list'),
      AssertionBuilder.jsonBody('$.data[0].id').isNotNull(),
    ],
  },
});

new ApiCheck('wireseal-merkle-checkpoint', {
  name: 'RFC 6962 C2SP Merkle Checkpoint (api.wireseal.dev/v1/transparency/checkpoint)',
  group: wiresealGroup,
  frequency: Frequency.EVERY_5M,
  degradedResponseTime: 2000,
  maxResponseTime: 10000,
  request: {
    method: 'GET',
    url: 'https://api.wireseal.dev/v1/transparency/checkpoint',
    followRedirects: false,
    headers: [{ key: 'User-Agent', value: 'Wireseal-Checkly-Monitor/1.0' }],
    assertions: [
      AssertionBuilder.statusCode().equals(200),
      AssertionBuilder.textBody().contains('wireseal.dev/transparency/v1'),
    ],
  },
});
