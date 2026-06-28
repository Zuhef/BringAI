import { describe, it, expect } from 'vitest';
import { isPrivateIp, validateUrlStructure, assertPublicUrl } from './ssrf';
import { SsrfBlockedError } from './errors';

describe('isPrivateIp', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254', // cloud metadata endpoint
    '100.64.0.1', // CGNAT
    '0.0.0.0',
    '255.255.255.255',
    '::1',
    'fe80::1',
    'fc00::1',
    'fd12:3456:789a::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
  ])('flags %s as private/reserved', (ip) => {
    expect(isPrivateIp(ip)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '11.0.0.1',
    '172.32.0.1', // just outside 172.16.0.0/12
    '93.184.216.34',
    '2606:4700:4700::1111', // Cloudflare public IPv6
    '::ffff:8.8.8.8', // IPv4-mapped public
  ])('treats %s as public', (ip) => {
    expect(isPrivateIp(ip)).toBe(false);
  });

  it('returns false for non-IP strings', () => {
    expect(isPrivateIp('example.com')).toBe(false);
  });
});

describe('validateUrlStructure', () => {
  it.each([
    'http://localhost:11434',
    'http://127.0.0.1/v1',
    'http://10.0.0.5:8080',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]:11434',
    'http://service.internal/api',
    'ftp://example.com/file',
    'http://user:pass@example.com',
  ])('rejects %s', (url) => {
    expect(() => validateUrlStructure(url)).toThrow(SsrfBlockedError);
  });

  it('accepts a normal public https URL', () => {
    const url = validateUrlStructure('https://api.openai.com/v1');
    expect(url.host).toBe('api.openai.com');
  });

  it('honors an explicit host allow-list for trusted internal endpoints', () => {
    const url = validateUrlStructure('http://ollama.lan:11434', { allowHosts: ['ollama.lan'] });
    expect(url.port).toBe('11434');
  });
});

describe('assertPublicUrl', () => {
  it('rejects a hostname that resolves to a private address (DNS rebinding)', async () => {
    await expect(
      assertPublicUrl('https://evil.example.com', { resolver: async () => ['10.0.0.5'] }),
    ).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it('allows a hostname that resolves only to public addresses', async () => {
    const url = await assertPublicUrl('https://api.example.com', {
      resolver: async () => ['93.184.216.34'],
    });
    expect(url.host).toBe('api.example.com');
  });

  it('rejects when DNS returns no records', async () => {
    await expect(
      assertPublicUrl('https://nowhere.example.com', { resolver: async () => [] }),
    ).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it('rejects when one of several resolved addresses is private', async () => {
    await expect(
      assertPublicUrl('https://mixed.example.com', {
        resolver: async () => ['93.184.216.34', '192.168.0.10'],
      }),
    ).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it('does not call the resolver for literal public IPs', async () => {
    let called = false;
    const url = await assertPublicUrl('https://93.184.216.34', {
      resolver: async () => {
        called = true;
        return [];
      },
    });
    expect(url.hostname).toBe('93.184.216.34');
    expect(called).toBe(false);
  });
});
