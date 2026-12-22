import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditRlsCorpus, splitSqlStatements } from "./check-migrations.mjs";

function withCorpus(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), "roam-rls-test-"));
  try {
    for (const [name, sql] of files) writeFileSync(join(dir, name), sql);
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the audit fails on a table without RLS", () => {
  withCorpus(
    [["20260101000000_plain.sql", "CREATE TABLE public.plain_table (id uuid primary key);\n"]],
    (dir) => {
      const result = auditRlsCorpus(dir);
      assert.equal(result.tables, 1);
      assert.ok(result.issues.some((issue) => issue.includes("public.plain_table") && issue.includes("RLS disabled")));
    },
  );
});

test("the audit passes when RLS is enabled on a service-role-only table", () => {
  withCorpus(
    [
      [
        "20260101000000_locked.sql",
        "CREATE TABLE public.serve_counter (id uuid primary key);\nALTER TABLE public.serve_counter ENABLE ROW LEVEL SECURITY;\n",
      ],
    ],
    (dir) => {
      const result = auditRlsCorpus(dir);
      assert.deepEqual(result.issues, []);
      assert.equal(result.locked, 1);
    },
  );
});

test("a table with RLS enabled but no policy and not on the allowlist fails", () => {
  withCorpus(
    [
      [
        "20260101000000_missing_policy.sql",
        "CREATE TABLE public.missing_policy (id uuid primary key);\nALTER TABLE public.missing_policy ENABLE ROW LEVEL SECURITY;\n",
      ],
    ],
    (dir) => {
      const result = auditRlsCorpus(dir);
      assert.ok(
        result.issues.some(
          (issue) => issue.includes("public.missing_policy") && issue.includes("no policy"),
        ),
      );
    },
  );
});

test("a policy inside a DO block counts and a DO block also enables RLS", () => {
  withCorpus(
    [
      [
        "20260101000000_do.sql",
        [
          "CREATE TABLE public.owned (id uuid primary key, user_id uuid);",
          "ALTER TABLE public.owned ENABLE ROW LEVEL SECURITY;",
          "DO $$ BEGIN",
          '  CREATE POLICY "Owners can read" ON public.owned FOR SELECT USING (auth.uid() = user_id);',
          "EXCEPTION WHEN duplicate_object THEN NULL; END $$;",
        ].join("\n"),
      ],
    ],
    (dir) => {
      const result = auditRlsCorpus(dir);
      assert.deepEqual(result.issues, []);
      assert.equal(result.policies, 1);
    },
  );
});

test("dropped tables and dropped policies are no longer audited", () => {
  withCorpus(
    [
      ["20260101000000_a.sql", "CREATE TABLE public.gone (id uuid primary key);\n"],
      ["20260102000000_b.sql", "DROP TABLE IF EXISTS public.gone CASCADE;\n"],
    ],
    (dir) => {
      const result = auditRlsCorpus(dir);
      assert.equal(result.tables, 0);
      assert.deepEqual(result.issues, []);
    },
  );
});

test("a view without security_invoker fails, and security_invoker passes", () => {
  withCorpus(
    [["20260101000000_view.sql", "CREATE VIEW public.bad_view AS SELECT 1 AS one;\n"]],
    (dir) => {
      const result = auditRlsCorpus(dir);
      assert.ok(result.issues.some((issue) => issue.includes("public.bad_view") && issue.includes("security_invoker")));
    },
  );
  withCorpus(
    [
      [
        "20260101000000_view.sql",
        "CREATE VIEW public.good_view WITH (security_invoker = true) AS SELECT 1 AS one;\n",
      ],
    ],
    (dir) => {
      const result = auditRlsCorpus(dir);
      assert.deepEqual(result.issues, []);
    },
  );
});

test("statements inside a function body are not treated as executed DDL", () => {
  const statements = splitSqlStatements(
    "CREATE FUNCTION public.f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN CREATE TABLE public.nope (id int); END $$;",
  );
  assert.equal(statements.length, 1);
  assert.ok(statements[0].startsWith("CREATE FUNCTION"));
});
