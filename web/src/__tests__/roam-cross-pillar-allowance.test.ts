/**
 * Cross-pillar adjacency allowance in roam() (#159).
 *
 * The owner ruled on 2026-12-23: at most 5% of serves per user-day may come from a one-hop adjacent tag
 * outside the pillars a user chose, mirrored in roam() so roam_prefetch() inherits it. This test reads
 * the tracked migration text, because the rule is a property of the SQL body: a body that lost the cap,
 * or that widened the pool without a cap, is the regression #159 describes.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS = join(process.cwd(), '..', 'supabase', 'migrations');

function readMigration(name: string): string {
  return readFileSync(join(MIGRATIONS, name), 'utf8');
}

/** The body text between the `AS $$` opener and its closing `$$;`. */
function bodyOf(sql: string): string {
  const open = sql.indexOf('AS $$');
  const end = sql.lastIndexOf('$$;');
  return open === -1 || end <= open ? '' : sql.slice(open + 5, end);
}

const file = readdirSync(MIGRATIONS).find((f) => f.includes('roam_v43_cross_pillar_allowance'));
const sql = file ? readMigration(file) : '';
const body = bodyOf(sql);

describe('20270101 roam() v43 cross-pillar allowance (#159)', () => {
  it('ships as a migration file', () => {
    expect(file).toBeDefined();
  });

  it('replaces roam() without changing its signature or grants', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.roam(');
    expect(sql).toContain('p_exclude_domains  TEXT[]   DEFAULT NULL');
    expect(sql).toContain(
      'REVOKE EXECUTE ON FUNCTION public.roam(UUID, UUID, TEXT, UUID, UUID, TEXT[]) FROM PUBLIC, anon',
    );
    expect(sql).toContain(
      'GRANT  EXECUTE ON FUNCTION public.roam(UUID, UUID, TEXT, UUID, UUID, TEXT[]) TO authenticated',
    );
  });

  it('states the rate once as a constant, so the cap cannot drift from its comment', () => {
    expect(body).toMatch(/v_cross_pillar_pct\s+CONSTANT\s+NUMERIC\s*:=\s*0\.05/i);
    // The cap itself never repeats the literal: it is the only place the rate is applied.
    const capLine = body.split('\n').find((l: string) => l.includes('floor(v_cross_pillar_pct'));
    expect(capLine).toBeDefined();
    expect(capLine).not.toMatch(/0\.05/);
  });

  it('allows a cross-pillar serve only when the day can still afford one', () => {
    // floor(0.05 * (today_total + 1)) > today_cross is the owner's per-user-day cap.
    expect(body).toMatch(/floor\(\s*v_cross_pillar_pct\s*\*\s*\(\s*v_today_total\s*\+\s*1\s*\)\s*\)/i);
    expect(body).toMatch(/>\s*v_today_cross/);
  });

  it('counts the day from seen_urls and never adds a column to it', () => {
    expect(body).toMatch(/FROM\s+seen_urls/i);
    expect(body).toMatch(/seen_at\s*>=\s*date_trunc\('day',\s*now\(\)\s+AT\s+TIME\s+ZONE\s+'UTC'\)/i);
    expect(sql).not.toMatch(/ALTER TABLE\s+public\.seen_urls/i);
  });

  it('requires the 10 explicit signals v42 already gates the tag branches on', () => {
    expect(body).toContain('v_signal_total >= 10');
  });

  it('gates the allowance on a user with at least one explicit category and no subcategory filter', () => {
    // The extra subcategories come from the pillars a user chose, so a user with no pillars gets none.
    expect(body).toMatch(/v_has_categories/);
    expect(body).toMatch(/v_allowed_subcat_ids\s+IS NOT NULL/);
  });

  it('draws the cross-pillar subcategory from a one-hop adjacent tag, not from the whole pool', () => {
    expect(body).toMatch(/public\.tag_relations/i);
    expect(body).toMatch(/relation\s*=\s*'related_to'/);
    expect(body).toMatch(/public\.subcategory_tag_affinity/i);
    // Outside the chosen pillars: the category must not be one of the user's.
    expect(body).toMatch(/NOT IN\s*\(\s*SELECT[\s\S]{0,120}user_categories/i);
  });

  it('leaves the in-pillar serendipity branches alone', () => {
    expect(body).toMatch(/random\(\)\s*<\s*0\.05/);
    expect(body).toMatch(/random\(\)\s*<\s*0\.25/);
  });

  it('records why the cap exists where the next reader will look', () => {
    expect(sql).toMatch(/#159/);
    expect(sql).toMatch(/roam_prefetch/i);
  });
});
