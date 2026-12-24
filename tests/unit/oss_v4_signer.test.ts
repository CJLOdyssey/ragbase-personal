import { describe, expect, it } from 'vitest';
import { formatOssV4Timestamp, normalizeOssRegion, signOssV4Request } from '@/lib/oss_v4_signer';

describe('Aliyun OSS V4 signer', () => {
  it('normalizes legacy region identifiers and formats UTC timestamps', () => {
    expect(normalizeOssRegion('oss-cn-guangzhou')).toBe('cn-guangzhou');
    expect(normalizeOssRegion('cn-shenzhen')).toBe('cn-shenzhen');
    expect(formatOssV4Timestamp(new Date('2025-04-11T06:41:24.000Z'))).toBe('20250411T064124Z');
  });

  it('signs canonical headers, optional headers, and payload deterministically', () => {
    const headers = signOssV4Request({
      method: 'PUT',
      region: 'oss-cn-hangzhou',
      bucket: 'examplebucket',
      key: 'exampleobject',
      accessKeyId: 'LTAI************',
      accessKeySecret: 'yourAccessKeySecret',
      headers: {
        'content-disposition': 'attachment',
        'content-length': '3',
        'content-md5': 'ICy5YqxZB1uWSwcVLSNLcA==',
        'content-type': 'text/plain',
        'x-oss-content-sha256': 'UNSIGNED-PAYLOAD',
        'x-oss-date': '20250411T064124Z',
      },
      additionalHeaders: ['content-disposition', 'content-length'],
    });

    expect(headers.Authorization).toBe(
      'OSS4-HMAC-SHA256 ' +
        'Credential=LTAI************/20250411/cn-hangzhou/oss/aliyun_v4_request,' +
        'AdditionalHeaders=content-disposition;content-length,' +
        'Signature=d3694c2dfc5371ee6acd35e88c4871ac95a7ba01d3a2f476768fe61218590097',
    );
  });
});
