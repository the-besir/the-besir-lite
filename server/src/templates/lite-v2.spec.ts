import { ageRangeOf, genderOf, phoneOf } from '../auth/oauth-providers';
import { profileComplete } from '../core/account.service';
import { mediaRows } from '../posts/posts.service';
import { ffmpegArgs } from '../posts/video-render';
import { industryOf, parsePlaces } from '../stores/naver-places';
import { toneLines } from '../ai/prompts/tone';
import { DEFAULT_TONE } from '../views/views';
import { cleanSlots } from './templates';

describe('가입 정보 맞추기', () => {
  it('성별: 네이버 M/F/U, 카카오 male/female', () => {
    expect(genderOf('M')).toBe('M');
    expect(genderOf('female')).toBe('F');
    expect(genderOf('U')).toBeNull();
    expect(genderOf(undefined)).toBeNull();
  });
  it('연령대: 네이버 20-29, 카카오 20~29 · 15~19 · 1~9 · 90~', () => {
    expect(ageRangeOf('20-29')).toBe('20-29');
    expect(ageRangeOf('30~39')).toBe('30-39');
    expect(ageRangeOf('15~19')).toBe('10-19');
    expect(ageRangeOf('1~9')).toBe('10-19');
    expect(ageRangeOf('70~79')).toBe('70-');
    expect(ageRangeOf('90~')).toBe('70-');
    expect(ageRangeOf('')).toBeNull();
  });
  it('휴대폰: 네이버 010-1234-5678, 하이픈 없음, +82', () => {
    expect(phoneOf('010-1234-5678')).toBe('010-1234-5678');
    expect(phoneOf('01012345678')).toBe('010-1234-5678');
    expect(phoneOf('+82 10-1234-5678')).toBe('010-1234-5678');
    expect(phoneOf('+82 010 1234 5678')).toBe('010-1234-5678');
    expect(phoneOf('')).toBeNull();
  });
  it('필수 4개가 다 있어야 완료 (운영자는 예외)', () => {
    const base = { role: 'OWNER', name: '김사장', gender: 'M', ageRange: '30-39', phone: '010-1-1' };
    expect(profileComplete(base)).toBe(true);
    expect(profileComplete({ ...base, gender: null })).toBe(false);
    expect(profileComplete({ ...base, name: '사장님' })).toBe(false);
    expect(profileComplete({ ...base, role: 'OPERATOR', phone: null })).toBe(true);
  });
  it('카카오로만 가입: 비즈 앱 전 닉네임만, KAKAO_FULL_PROFILE=on 이면 4개 모두', () => {
    const kakao = { role: 'OWNER', name: 'qppk', gender: null, ageRange: null, phone: null, kakaoId: '1', naverId: null, appleId: null };
    expect(profileComplete(kakao, false)).toBe(true);
    expect(profileComplete({ ...kakao, name: '사장님' }, false)).toBe(false);
    expect(profileComplete(kakao, true)).toBe(false);
    // 네이버도 같이 연결된 계정은 네이버 기준 (4개 필수)
    expect(profileComplete({ ...kakao, naverId: '2' }, false)).toBe(false);
  });
});

describe('네이버 매장 목록', () => {
  it('placeId 숫자 · 이름 있는 것만, 중복 없이', () => {
    const L = parsePlaces({
      places: [
        { placeId: '1234567', name: ' 깍두기 본점 ', address: '서울', category: '한식>국밥' },
        { placeId: 1234567, name: '중복' },
        { placeId: 'abc', name: '이상한 번호' },
        { placeId: '7654321', name: '' },
        { placeId: '7654321', name: '카페 2호점' },
      ],
    });
    expect(L).toEqual([
      { placeId: '1234567', name: '깍두기 본점', address: '서울', category: '한식>국밥' },
      { placeId: '7654321', name: '카페 2호점', address: '', category: null },
    ]);
    expect(parsePlaces(null)).toEqual([]);
  });
  it('업종 글 → 업종', () => {
    expect(industryOf('한식>국밥')).toBe('korean');
    expect(industryOf('카페,디저트')).toBe('cafe');
    expect(industryOf('이자카야')).toBe('bar');
    expect(industryOf(null)).toBe('etc');
  });
});

describe('게시글 템플릿', () => {
  it('글자 자리: 비율은 0~1, 이상한 값은 기본값, 같은 key 는 하나만', () => {
    const s = cleanSlots([
      { key: 'storeName', label: '매장 이름', x: 2, y: -1, w: 0.5, size: 0.9, color: 'red', align: 'up', weight: 500, maxLength: 999 },
      { key: 'storeName', label: '중복' },
      { key: '', label: '키 없음' },
      { key: 'headline', placeholder: '오늘의 메뉴', color: '#ffcc00', background: '#000000aa' },
    ]);
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({ key: 'storeName', x: 1, y: 0, w: 0.5, size: 0.3, color: '#ffffff', align: 'center', weight: 700, maxLength: 80 });
    expect(s[1]).toMatchObject({ key: 'headline', label: 'headline', placeholder: '오늘의 메뉴', color: '#ffcc00', background: '#000000aa' });
  });

  it('영상에 틀이 있으면 서버가 입힌다 (pending), 사진은 앱이 입힌 결과 그대로', () => {
    const rows = mediaRows([
      'https://cdn.example.com/a.jpg',
      { url: 'https://cdn.example.com/b.mp4', kind: 'video', overlayUrl: 'https://cdn.example.com/o.png', ratio: '9:16', sourceUrl: 'https://cdn.example.com/b.mp4' },
      { url: 'https://cdn.example.com/c.mp4', overlayUrl: 'https://cdn.example.com/o.png', ratio: 'weird' as never },
      { url: 'https://cdn.example.com/d.jpg', sourceUrl: 'https://cdn.example.com/raw.jpg', ratio: '4:5' },
    ]);
    expect(rows.map((r) => [r.kind, r.renderStatus, r.overlayUrl, r.ratio])).toEqual([
      ['image', 'done', null, null],
      ['video', 'pending', 'https://cdn.example.com/o.png', '9:16'],
      ['video', 'done', null, null],
      ['image', 'done', null, '4:5'],
    ]);
    expect(rows[3].sourceUrl).toBe('https://cdn.example.com/raw.jpg');
    expect(() => mediaRows([{ url: 'file:///etc/passwd' }])).toThrow();
  });

  it('ffmpeg: 비율에 맞게 잘라 채우고 틀을 덮는다', () => {
    const a = ffmpegArgs('in.mp4', 'ov.png', 'out.mp4', '4:5');
    const f = a[a.indexOf('-filter_complex') + 1];
    expect(f).toContain('scale=1080:1350:force_original_aspect_ratio=increase,crop=1080:1350');
    expect(f).toContain('[1:v]scale=1080:1350[ov]');
    expect(a).toEqual(expect.arrayContaining(['-c:v', 'libx264', '-movflags', '+faststart']));
    expect(a.at(-1)).toBe('out.mp4');
  });
});

describe('말투 템플릿', () => {
  it('템플릿이 있으면 템플릿 지침 · 이모지를 따른다', () => {
    const L = toneLines({ ...DEFAULT_TONE, emoji: true, samples: ['사장님 예시'] }, { name: '정중한 사장님', guide: '정중하게 쓴다.', samples: ['템플릿 예시'], emoji: false });
    const s = L.join('\n');
    expect(s).toContain('말투 (정중한 사장님): 정중하게 쓴다.');
    expect(s).toContain('이모지를 쓰지 않는다');
    expect(s).toContain('템플릿 예시');
    expect(s).toContain('사장님 예시');
  });
  it('템플릿이 없으면 매장 설정 그대로', () => {
    expect(toneLines(DEFAULT_TONE).join('\n')).toContain('친근하고 다정한 말투');
  });
});
