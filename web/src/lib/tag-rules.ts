/**
 * Tier 1 tagging: deterministic rules over the URL and title only.
 *
 * The extension injects no content script and Roam does not fetch page content, so the
 * classifier input is the address, the page title, and already-stored metadata. Rules are
 * evaluated in table order; the returned tags follow that order and are capped at MAX_TAGS.
 *
 * The tiers are documented in docs/TAG_SYSTEM.md. Nothing in this module touches the network.
 */

export const TAGGING_TIER = 'rules' as const;
export const MAX_TAGS = 5;

export interface TagInput {
  url: string;
  title?: string | null;
}

export interface TagRule {
  /** Tag slugs from the seeded vocabulary. */
  tags: readonly string[];
  /** Match the hostname exactly or any subdomain of it. */
  hosts?: readonly string[];
  /** Case-insensitive substrings of pathname + query. */
  pathIncludes?: readonly string[];
  /** Case-insensitive substrings of the title. */
  titleIncludes?: readonly string[];
}

export interface TagClassification {
  tier: typeof TAGGING_TIER;
  tags: string[];
}

/**
 * Ordered rule table. A rule with more than one field group requires every group to match;
 * within a group any entry matches. Host rules are broad and title rules work without a host.
 */
export const TAG_RULES: readonly TagRule[] = [
  // Path-specific rules first.
  { tags: ['programming'], hosts: ['reddit.com'], pathIncludes: ['/r/programming'] },
  { tags: ['web-development'], hosts: ['reddit.com'], pathIncludes: ['/r/webdev'] },
  { tags: ['artificial-intelligence'], hosts: ['reddit.com'], pathIncludes: ['/r/machinelearning'] },

  // Developer and technology hosts.
  {
    tags: ['programming', 'open-source', 'developer-tools'],
    hosts: ['github.com', 'gitlab.com', 'codeberg.org', 'bitbucket.org'],
  },
  { tags: ['programming', 'developer-tools'], hosts: ['stackoverflow.com', 'stackexchange.com'] },
  { tags: ['web-development', 'programming'], hosts: ['developer.mozilla.org', 'mdn.io'] },
  {
    tags: ['programming'],
    hosts: ['python.org', 'rust-lang.org', 'nodejs.org', 'go.dev', 'typescriptlang.org', 'kotlinlang.org'],
  },
  { tags: ['devops', 'cloud-computing'], hosts: ['docker.com', 'kubernetes.io'] },
  { tags: ['databases', 'backend'], hosts: ['postgresql.org', 'mysql.com', 'sqlite.org', 'mongodb.com'] },
  { tags: ['databases', 'backend', 'open-source'], hosts: ['supabase.com'] },
  { tags: ['cloud-computing', 'devops'], hosts: ['cloudflare.com', 'aws.amazon.com', 'azure.microsoft.com'] },
  { tags: ['artificial-intelligence', 'machine-learning', 'open-source'], hosts: ['huggingface.co'] },
  { tags: ['artificial-intelligence'], hosts: ['openai.com', 'anthropic.com'] },
  { tags: ['programming', 'startups', 'internet-culture'], hosts: ['news.ycombinator.com'] },
  { tags: ['internet-culture', 'social-media'], hosts: ['reddit.com'] },
  { tags: ['social-media'], hosts: ['x.com', 'twitter.com', 'instagram.com', 'facebook.com', 'tiktok.com'] },
  { tags: ['startups'], hosts: ['kickstarter.com', 'indiegogo.com', 'producthunt.com'] },
  { tags: ['hardware', 'diy', 'iot'], hosts: ['arduino.cc', 'raspberrypi.com'] },

  // Science, health and reference.
  { tags: ['space-exploration', 'space-astronomy'], hosts: ['nasa.gov', 'esa.int', 'spacex.com'] },
  { tags: ['biology'], hosts: ['nature.com'] },
  { tags: ['medicine'], hosts: ['who.int', 'cdc.gov', 'mayoclinic.org', 'nih.gov'] },
  {
    tags: ['education'],
    hosts: ['wikipedia.org', 'coursera.org', 'khanacademy.org', 'edx.org', 'mit.edu'],
  },
  { tags: ['meteorology'], hosts: ['weather.gov'] },
  { tags: ['geology'], hosts: ['usgs.gov'] },

  // Culture and daily life hosts.
  {
    tags: ['journalism'],
    hosts: ['nytimes.com', 'bbc.com', 'bbc.co.uk', 'theguardian.com', 'reuters.com', 'apnews.com', 'npr.org'],
  },
  { tags: ['literature'], hosts: ['goodreads.com', 'literaryhub.com'] },
  { tags: ['music'], hosts: ['spotify.com', 'soundcloud.com', 'bandcamp.com'] },
  { tags: ['film'], hosts: ['imdb.com', 'letterboxd.com'] },
  { tags: ['visual-art', 'design'], hosts: ['behance.net', 'dribbble.com'] },
  { tags: ['photography'], hosts: ['500px.com', 'unsplash.com', 'flickr.com'] },
  { tags: ['architecture', 'design'], hosts: ['archdaily.com', 'dezeen.com'] },
  { tags: ['cooking'], hosts: ['allrecipes.com', 'seriouseats.com', 'bonappetit.com'] },
  { tags: ['travel'], hosts: ['airbnb.com', 'lonelyplanet.com', 'tripadvisor.com'] },
  { tags: ['sports'], hosts: ['espn.com', 'nba.com', 'fifa.com'] },
  { tags: ['chess'], hosts: ['chess.com', 'lichess.org'] },
  { tags: ['video-games'], hosts: ['steampowered.com', 'itch.io'] },

  // Title rules, which work without a known host.
  { tags: ['artificial-intelligence', 'machine-learning'], titleIncludes: ['machine learning'] },
  { tags: ['artificial-intelligence', 'deep-learning'], titleIncludes: ['deep learning', 'neural network'] },
  {
    tags: ['artificial-intelligence', 'nlp'],
    titleIncludes: ['large language model', 'natural language processing'],
  },
  { tags: ['data-science'], titleIncludes: ['data science'] },
  { tags: ['web-development', 'programming'], titleIncludes: ['web development'] },
  { tags: ['programming'], titleIncludes: ['programming language'] },
  { tags: ['cybersecurity'], titleIncludes: ['cybersecurity', 'security advisory', 'vulnerability'] },
  { tags: ['privacy'], titleIncludes: ['data privacy', 'surveillance'] },
  { tags: ['open-source'], titleIncludes: ['open source', 'open-source'] },
  { tags: ['climate-science', 'environmental-sustainability'], titleIncludes: ['climate change'] },
  { tags: ['quantum-computing', 'physics'], titleIncludes: ['quantum computing'] },
  { tags: ['space-exploration'], titleIncludes: ['rocket launch', 'space mission'] },
  { tags: ['cooking'], titleIncludes: ['recipe'] },
  { tags: ['fitness'], titleIncludes: ['workout', 'fitness'] },
  { tags: ['mindfulness'], titleIncludes: ['meditation', 'mindfulness'] },
  { tags: ['sleep'], titleIncludes: ['sleep science'] },
  { tags: ['startups'], titleIncludes: ['startup'] },
  { tags: ['economics'], titleIncludes: ['stock market', 'inflation'] },
  { tags: ['political-science'], titleIncludes: ['election'] },
  { tags: ['productivity'], titleIncludes: ['productivity'] },
  { tags: ['anime'], titleIncludes: ['anime'] },
  { tags: ['video-games'], titleIncludes: ['video game'] },
  { tags: ['board-games'], titleIncludes: ['board game'] },
  { tags: ['coffee'], titleIncludes: ['coffee'] },
  { tags: ['travel'], titleIncludes: ['travel guide'] },
  { tags: ['photography'], titleIncludes: ['photography'] },
  { tags: ['digital-art', 'visual-art'], titleIncludes: ['digital art'] },
  { tags: ['film'], titleIncludes: ['film review'] },
  { tags: ['music'], titleIncludes: ['album review'] },
  { tags: ['neuroscience'], titleIncludes: ['neuroscience'] },
  { tags: ['genetics'], titleIncludes: ['genome', 'crispr', 'genetics'] },
];

function matchesRule(rule: TagRule, host: string, pathAndQuery: string, title: string): boolean {
  const groups = [rule.hosts, rule.pathIncludes, rule.titleIncludes].filter(Boolean).length;
  if (groups === 0) return false;
  if (rule.hosts && !rule.hosts.some((h) => host === h || host.endsWith(`.${h}`))) return false;
  if (
    rule.pathIncludes &&
    !rule.pathIncludes.some((fragment) => pathAndQuery.includes(fragment.toLowerCase()))
  ) {
    return false;
  }
  if (
    rule.titleIncludes &&
    !rule.titleIncludes.some((fragment) => title.includes(fragment.toLowerCase()))
  ) {
    return false;
  }
  return true;
}

/** Classify one URL and title. No network, no page content, same input always same tags. */
export function classifyUrl(input: TagInput): TagClassification {
  const tags: string[] = [];
  let host = '';
  let pathAndQuery = '';
  try {
    const parsed = new URL(input.url);
    host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    pathAndQuery = `${parsed.pathname}${parsed.search}`.toLowerCase();
  } catch {
    return { tier: TAGGING_TIER, tags };
  }

  const title = (input.title ?? '').toLowerCase();
  for (const rule of TAG_RULES) {
    if (!matchesRule(rule, host, pathAndQuery, title)) continue;
    for (const tag of rule.tags) {
      if (tags.length >= MAX_TAGS) break;
      if (!tags.includes(tag)) tags.push(tag);
    }
  }
  return { tier: TAGGING_TIER, tags };
}
