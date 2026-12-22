import { classifyUrl, MAX_TAGS, TAGGING_TIER } from '@/lib/tag-rules';
import fixtures from './fixtures/tag-urls.json';

interface TagFixture {
  url: string;
  title: string;
  tags: string[];
}

const cases = fixtures as TagFixture[];

describe('URL + title tag rules (tier 1)', () => {
  it('pins a deterministic tag list for every fixture URL', () => {
    expect(cases.length).toBeGreaterThan(0);
    for (const fixture of cases) {
      const first = classifyUrl({ url: fixture.url, title: fixture.title });
      const second = classifyUrl({ url: fixture.url, title: fixture.title });
      expect(first).toEqual({ tier: TAGGING_TIER, tags: fixture.tags });
      expect(second).toEqual(first);
    }
  });

  it('tags from the URL alone when the title is missing', () => {
    expect(classifyUrl({ url: 'https://github.com/supabase/supabase' }).tags).toEqual([
      'programming',
      'open-source',
      'developer-tools',
    ]);
  });

  it('needs no network or page content', () => {
    const fetchSpy = jest.fn(() => {
      throw new Error('tag rules must not fetch');
    });
    const original = global.fetch;
    global.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const result = classifyUrl({
        url: 'https://example.com/blog/post',
        title: 'Getting started with machine learning',
      });
      expect(result.tags).toEqual(['artificial-intelligence', 'machine-learning']);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      global.fetch = original;
    }
  });

  it('returns no tags for an invalid URL or an unknown page', () => {
    expect(classifyUrl({ url: 'not a url', title: 'machine learning' }).tags).toEqual([]);
    expect(classifyUrl({ url: 'https://example.com/nothing', title: 'A page about nothing' }).tags).toEqual(
      []
    );
  });

  it('caps the tag list at MAX_TAGS', () => {
    const result = classifyUrl({
      url: 'https://www.reddit.com/r/programming/',
      title: 'machine learning security advisory',
    });
    expect(result.tags.length).toBe(MAX_TAGS);
    expect(result.tags).toEqual(['programming', 'internet-culture', 'social-media', 'artificial-intelligence', 'machine-learning']);
  });
});
