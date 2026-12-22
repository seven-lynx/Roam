import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

describe('history ingestion routes and consent', () => {
  const doc = read('docs/HISTORY_INGESTION.md');
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  const mainActivity = read('android/app/src/main/java/app/roam/android/MainActivity.kt');
  const shareTarget = read('android/app/src/main/java/app/roam/android/data/ShareTarget.kt');

  it('names a route for each platform', () => {
    expect(doc).toContain('chrome.history');
    expect(doc).toContain('browser.history');
    expect(doc).toContain('places.sqlite');
    expect(doc).toContain('ACTION_SEND');
    expect(doc).toContain('text/plain');
  });

  it('carries the Chrome, Firefox and Play consent and disclosure copy', () => {
    expect(doc).toContain('Chrome Web Store');
    expect(doc).toContain('Limited Use');
    expect(doc).toContain('Firefox Add-ons');
    expect(doc).toContain('primary function');
    expect(doc).toContain('Google Play');
    expect(doc).toContain('in-app disclosure');
    expect(doc).toContain('affirmative consent');
  });

  it('records what is deliberately not built', () => {
    expect(doc).toContain('Deliberately not built');
    expect(doc).toContain('AccessibilityService');
    expect(doc).toContain('UsageStatsManager');
    expect(doc).toContain('silently');
  });

  it('registers the Android share target on MainActivity', () => {
    const start = manifest.indexOf('android:name=".MainActivity"');
    const end = manifest.indexOf('</activity>', start);
    expect(start).toBeGreaterThan(-1);
    const activity = manifest.slice(start, end);
    expect(activity).toContain('android.intent.action.SEND');
    expect(activity).toContain('android.intent.category.DEFAULT');
    expect(activity).toContain('android:mimeType="text/plain"');
    expect(manifest).not.toContain('READ_HISTORY_BOOKMARKS');
  });

  it('routes shared text through ShareTarget.extractUrl', () => {
    expect(mainActivity).toContain('ShareTarget.extractUrl');
    expect(mainActivity).toContain('Intent.ACTION_SEND');
    expect(mainActivity).toContain('Intent.EXTRA_TEXT');
    expect(shareTarget).toContain('fun extractUrl');
  });

  it('declares only the justified extension permissions and no history permission', () => {
    const chrome = JSON.parse(read('extension/manifest.json')) as {
      permissions: string[];
      host_permissions: string[];
    };
    const firefox = JSON.parse(read('extension/manifest.firefox.json')) as {
      permissions: string[];
      host_permissions: string[];
    };
    const expected = ['tabs', 'storage', 'alarms', 'notifications'];
    expect(chrome.permissions).toEqual(expected);
    expect(firefox.permissions).toEqual(expected);
    expect(chrome.host_permissions).toEqual(['https://*.supabase.co/*']);
    expect(firefox.host_permissions).toEqual(['https://*.supabase.co/*']);
    expect(chrome.permissions).not.toContain('history');
    expect(firefox.permissions).not.toContain('history');
    for (const permission of [...expected, 'https://*.supabase.co/*']) {
      expect(doc).toContain(`\`${permission}\``);
    }
    expect(doc).toContain('`history` is not declared');
  });
});
