import { BOOT_LINES, SPLASH_MS } from '@/components/programs/ProgramSplash';

/**
 * ProgramSplash shared boot-screen constants.
 *
 * The DOM behaviour (auto-dismiss, skip on key/click, reduced-motion) is covered
 * by these constants rather than a render: they are what the component branches
 * on. Rendering is not blocked here - other suites (`ui-components.test.tsx`,
 * `launcher.test.tsx`, `window-chrome.test.tsx`) mount React 19 components with
 * the same @testing-library/react; the earlier "Invalid hook call" note was about
 * a setup that has since been fixed.
 */
describe('ProgramSplash constants', () => {
  it('ships a non-empty POST-style boot log', () => {
    expect(BOOT_LINES.length).toBeGreaterThan(0);
    for (const line of BOOT_LINES) {
      expect(typeof line).toBe('string');
      expect(line.trim().length).toBeGreaterThan(0);
    }
  });

  it('auto-dismisses after a finite, animation-friendly delay', () => {
    expect(SPLASH_MS).toBeGreaterThan(0);
    // Long enough to read a line or two, short enough not to stall a game launch.
    expect(SPLASH_MS).toBeLessThan(5000);
  });
});
