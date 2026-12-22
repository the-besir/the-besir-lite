import { reviewEmail, sameSecret } from './review-login';

describe('review login', () => {
  it('compares secrets of any length', () => {
    expect(sameSecret('abc', 'abc')).toBe(true);
    expect(sameSecret('abc', 'abcd')).toBe(false);
    expect(sameSecret('', 'x')).toBe(false);
  });
  it('keeps reviewer email apart from real owners', () => {
    expect(reviewEmail('Besir-Review')).toBe('besir-review@review.the-besir.com');
  });
});
