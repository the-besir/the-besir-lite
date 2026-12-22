import { reviewAccount, reviewEmail, sameSecret } from './review-login';

describe('review login', () => {
  it('compares secrets of any length', () => {
    expect(sameSecret('abc', 'abc')).toBe(true);
    expect(sameSecret('abc', 'abcd')).toBe(false);
    expect(sameSecret('', 'x')).toBe(false);
  });
  it('keeps reviewer email apart from real owners', () => {
    expect(reviewEmail('Besir-Review')).toBe('besir-review@review.the-besir.com');
  });

  it('splits the review id by app or web', () => {
    const ios = 'Mozilla/5.0 (iPhone) AppleWebKit TheBesirLite/1.0.0 iOS';
    const aos = 'Mozilla/5.0 (Linux; Android 14) TheBesirLite/1.2.0 Android';
    const web = 'Mozilla/5.0 (Macintosh) Chrome/131';
    expect(reviewAccount('thebesir-review', 'thebesir-review', ios)).toEqual({ key: 'thebesir-review', paid: true });
    expect(reviewAccount('thebesir-review', 'thebesir-review', aos)).toEqual({ key: 'thebesir-review', paid: true });
    expect(reviewAccount('thebesir-review', 'thebesir-review', web)).toEqual({ key: 'thebesir-review-web', paid: false });
    expect(reviewAccount('toss-review', 'thebesir-review', ios)).toEqual({ key: 'toss-review', paid: false });
  });
});
