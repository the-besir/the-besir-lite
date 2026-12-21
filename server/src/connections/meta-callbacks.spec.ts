import { createHmac } from 'node:crypto';
import { parseSignedRequest } from './meta-callbacks';

const make = (o: object, secret: string) => {
  const payload = Buffer.from(JSON.stringify(o)).toString('base64url');
  const sig = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${sig}.${payload}`;
};

describe('Meta signed_request', () => {
  it('서명이 맞으면 user_id 를 읽는다', () => {
    expect(parseSignedRequest(make({ algorithm: 'HMAC-SHA256', user_id: 1784, issued_at: 1 }, 's3'), 's3')).toEqual({ user_id: '1784', issued_at: 1 });
  });
  it('시크릿이 다르거나 모양이 틀리면 null', () => {
    expect(parseSignedRequest(make({ algorithm: 'HMAC-SHA256', user_id: 1 }, 'a'), 'b')).toBeNull();
    expect(parseSignedRequest('nope', 'b')).toBeNull();
    expect(parseSignedRequest(undefined, 'b')).toBeNull();
    expect(parseSignedRequest(make({ algorithm: 'HMAC-SHA256' }, 'a'), 'a')).toBeNull();
  });
});
