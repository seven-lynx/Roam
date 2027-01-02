import { README_STEPS, README_ACCOUNT_NOTE } from '@/components/Readme';

/**
 * README onboarding content: the stable, data-only surface. The window's opening
 * rule is pinned separately in `readme-tour.test.tsx`, which mounts the component
 * that decides it; this file keeps to what the README says, not when it shows.
 */
describe('README onboarding content', () => {
  it('covers the four core actions in order', () => {
    expect(README_STEPS.map((s) => s.name)).toEqual(['ROAM', 'RATE', 'UPLOAD URL', 'REPORT DEAD LINK']);
  });

  it('assigns a non-empty glyph to every step', () => {
    for (const s of README_STEPS) {
      expect(s.glyph.length).toBeGreaterThan(0);
    }
  });

  it('gives every step a location and description', () => {
    for (const s of README_STEPS) {
      expect(s.where.length).toBeGreaterThan(0);
      expect(s.desc.length).toBeGreaterThan(0);
    }
  });

  it('flags exactly Rate and Upload URL as account-gated', () => {
    expect(README_STEPS.filter((s) => s.account).map((s) => s.name)).toEqual(['RATE', 'UPLOAD URL']);
  });

  it('states the account requirement plainly', () => {
    expect(README_ACCOUNT_NOTE).toMatch(/need an account/);
    expect(README_ACCOUNT_NOTE).toMatch(/Roaming and reporting don't/);
  });
});
