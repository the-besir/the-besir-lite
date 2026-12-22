import { consentChangeError } from './consents.controller';

describe('consentChangeError', () => {
  it('locks a required consent once agreed', () => {
    expect(consentChangeError('thirdParty', true, false)).toMatch(/철회할 수 없어요/);
  });
  it('allows agreeing to a required consent', () => {
    expect(consentChangeError('thirdParty', null, true)).toBeNull();
    expect(consentChangeError('thirdParty', false, true)).toBeNull();
  });
  it('lets the optional consent go both ways', () => {
    expect(consentChangeError('marketing', true, false)).toBeNull();
    expect(consentChangeError('marketing', false, true)).toBeNull();
  });
});
