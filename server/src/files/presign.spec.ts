import { presignV4 } from './storage.service';

describe('presignV4', () => {
  // AWS 문서 예시 (Authenticating Requests: Using Query Parameters, GET examplebucket/test.txt)
  it('matches the AWS documentation example', () => {
    const url = presignV4(
      'GET',
      'https://examplebucket.s3.amazonaws.com/test.txt',
      '',
      86400,
      { key: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1' },
      new Date('2013-05-24T00:00:00Z'),
    );
    expect(url).toBe(
      'https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    );
  });

  it('signs content-type for uploads', () => {
    const url = presignV4('PUT', 'https://s3.example.com/bucket/media/u/a.mp4', 'video/mp4', 900, { key: 'k', secret: 's', region: 'auto' });
    expect(url).toContain('X-Amz-SignedHeaders=content-type%3Bhost');
    expect(url).toContain('X-Amz-Expires=900');
  });
});
