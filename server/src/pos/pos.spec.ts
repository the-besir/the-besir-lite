import { keyFromHost, normalizeSite, sameSite } from './pos.service';

describe('POS 접속 사이트', () => {
  it('주소를 정리하고 호스트를 뽑는다', () => {
    expect(normalizeSite('kis.okpos.co.kr/login')).toEqual({ url: 'https://kis.okpos.co.kr/login', host: 'kis.okpos.co.kr' });
    expect(normalizeSite(' https://www.unionpos.co.kr/#/a ').host).toBe('unionpos.co.kr');
    expect(() => normalizeSite('localhost:3000')).toThrow();
    expect(() => normalizeSite('http://192.168.0.1')).toThrow();
    expect(() => normalizeSite('그냥 글자')).toThrow();
  });

  it('호스트로 연동 파일 이름을 만든다', () => {
    expect(keyFromHost('kis.okpos.co.kr')).toBe('okpos');
    expect(keyFromHost('m.kiwoompaypos.co.kr')).toBe('kiwoompaypos');
    expect(keyFromHost('pos.easypos.net')).toBe('easypos');
  });

  it('같은 회사의 다른 주소를 같은 POS 로 본다', () => {
    expect(sameSite('kis.okpos.co.kr', 'nice.okpos.co.kr')).toBe(true);
    expect(sameSite('okpos.co.kr', 'kis.okpos.co.kr')).toBe(true);
    expect(sameSite('okpos.co.kr', 'unionpos.co.kr')).toBe(false);
    expect(sameSite('a.example.com', 'b.other.com')).toBe(false);
  });
});
