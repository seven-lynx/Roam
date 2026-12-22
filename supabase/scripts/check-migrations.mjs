#!/usr/bin/env node
/**
 * check-migrations.mjs — two checks over the migration history.
 *
 * Default (drift):
 *   node supabase/scripts/check-migrations.mjs
 *   Report drift between local migration files and the production Supabase
 *   database, using the Supabase Management API (SUPABASE_ACCESS_TOKEN) rather
 *   than the Supabase CLI or a direct Postgres driver, so it works without
 *   Docker and without hitting the CLI password bug (supabase/cli#5175).
 *
 * Offline RLS audit (no token, no network):
 *   node supabase/scripts/check-migrations.mjs --rls [--dir <path>]
 *   Walk the migration corpus in order and prove that every live public table
 *   enables row level security and every live public view is created with
 *   `security_invoker = true`. A synthetic table without RLS is audited on
 *   every run as a control: if the audit accepts it, the check fails too.
 *
 * Exit codes:
 *   0 — no drift / RLS audit passes
 *   1 — drift detected, an RLS issue found, the control failed, or an error occurred
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..", "..");
const migrationsDir = resolve(repoRoot, "supabase", "migrations");
const envPath = resolve(repoRoot, ".env");

const PROJECT_REF = "yrhckctwtdjowulfuaqc";
const API = `https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query`;

// ─── Offline RLS audit ──────────────────────────────────────────────────────

/**
 * Split a migration file into statements, dropping comments and quoted text.
 * Dollar-quoted function bodies are skipped whole so DDL words inside them do
 * not count, and quoted identifiers keep their text so policy names with
 * spaces stay one name.
 */
export function splitSqlStatements(sql) {
  const statements = [];
  let buf = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === "-" && next === "-") {
      const nl = sql.indexOf("\n", i);
      i = nl === -1 ? sql.length : nl + 1;
      buf += " ";
      continue;
    }
    if (c === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
      buf += " ";
      continue;
    }
    if (c === "'") {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i += 1;
          break;
        }
        i += 1;
      }
      buf += "''";
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let name = '"';
      while (j < sql.length) {
        if (sql[j] === '"' && sql[j + 1] === '"') {
          name += '""';
          j += 2;
          continue;
        }
        if (sql[j] === '"') {
          j += 1;
          break;
        }
        name += sql[j];
        j += 1;
      }
      name += '"';
      buf += name;
      i = j;
      continue;
    }
    if (c === "$") {
      const tag = /^\$[A-Za-z0-9_]*\$/.exec(sql.slice(i));
      if (tag) {
        const end = sql.indexOf(tag[0], i + tag[0].length);
        const body = end === -1 ? sql.slice(i + tag[0].length) : sql.slice(i + tag[0].length, end);
        i = end === -1 ? sql.length : end + tag[0].length;
        // A DO block runs its body at migration time, so the DDL inside counts. A function
        // body only runs when called, so it stays opaque.
        if (/^do\b/i.test(buf.trim())) {
          buf = "";
          const innerSql = body.replace(/^\s*begin\b/i, "");
          for (const inner of splitSqlStatements(innerSql)) statements.push(inner);
        } else {
          buf += " $$ ";
        }
        continue;
      }
    }
    if (c === ";") {
      const stmt = buf.trim();
      if (stmt !== "") statements.push(stmt);
      buf = "";
      i += 1;
      continue;
    }
    buf += c;
    i += 1;
  }
  const last = buf.trim();
  if (last !== "") statements.push(last);
  return statements;
}

function parseRef(raw) {
  const text = raw.trim().replace(/[,;(].*$/, "");
  const dot = text.indexOf(".");
  if (dot === -1) return { schema: "public", name: text.replace(/"/g, "").toLowerCase() };
  return {
    schema: text.slice(0, dot).replace(/"/g, "").toLowerCase(),
    name: text.slice(dot + 1).replace(/"/g, "").toLowerCase(),
  };
}

function applyStatement(statement, state, file) {
  const flat = statement.replace(/\s+/g, " ").trim().toLowerCase();
  let m;

  if ((m = /^create\s+(?:or\s+replace\s+)?(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?([^\s(]+)/.exec(flat))) {
    const ref = parseRef(m[1]);
    if (ref.schema === "public" && !state.tables.has(ref.name)) {
      state.tables.set(ref.name, { file, rls: false, policies: new Set(), dropped: false });
    }
    return;
  }

  if ((m = /^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([^\s]+)\s+(.*)$/.exec(flat))) {
    const ref = parseRef(m[1]);
    if (ref.schema !== "public") return;
    const table = state.tables.get(ref.name);
    if (!table) return;
    if (/^enable\s+row\s+level\s+security\b/.test(m[2])) table.rls = true;
    else if (/^disable\s+row\s+level\s+security\b/.test(m[2])) table.rls = false;
    return;
  }

  if ((m = /^drop\s+table\s+(?:if\s+exists\s+)?(.+)$/.exec(flat))) {
    const body = m[1].replace(/\b(?:cascade|restrict)\b/g, "").trim();
    for (const part of body.split(",")) {
      const ref = parseRef(part);
      if (ref.schema !== "public") continue;
      const table = state.tables.get(ref.name);
      if (table) table.dropped = true;
    }
    return;
  }

  if ((m = /^create\s+policy\s+("(?:[^"]|"")*"|\S+)\s+on\s+([^\s(]+)/.exec(flat))) {
    const ref = parseRef(m[2]);
    if (ref.schema !== "public") return;
    let table = state.tables.get(ref.name);
    if (!table) {
      table = { file, rls: false, policies: new Set(), dropped: false };
      state.tables.set(ref.name, table);
    }
    table.policies.add(m[1]);
    return;
  }

  if ((m = /^drop\s+policy\s+(?:if\s+exists\s+)?("(?:[^"]|"")*"|\S+)\s+on\s+([^\s(]+)/.exec(flat))) {
    const ref = parseRef(m[2]);
    if (ref.schema !== "public") return;
    state.tables.get(ref.name)?.policies.delete(m[1]);
    return;
  }

  if ((m = /^create\s+(?:or\s+replace\s+)?view\s+([^\s(]+)/.exec(flat))) {
    const ref = parseRef(m[1]);
    if (ref.schema !== "public") return;
    state.views.set(ref.name, {
      file,
      securityInvoker: /security_invoker\s*=\s*(?:true|on)/.test(flat),
      dropped: false,
    });
    return;
  }

  if ((m = /^alter\s+view\s+([^\s]+)\s+set\s*\((.*)\)/.exec(flat))) {
    const ref = parseRef(m[1]);
    if (ref.schema !== "public") return;
    const view = state.views.get(ref.name);
    if (view && /security_invoker\s*=\s*(?:true|on)/.test(m[2])) view.securityInvoker = true;
    return;
  }

  if ((m = /^drop\s+view\s+(?:if\s+exists\s+)?(.+)$/.exec(flat))) {
    const body = m[1].replace(/\b(?:cascade|restrict)\b/g, "").trim();
    for (const part of body.split(",")) {
      const ref = parseRef(part);
      if (ref.schema !== "public") continue;
      const view = state.views.get(ref.name);
      if (view) view.dropped = true;
    }
  }
}

/**
 * Tables that are deliberately service-role only: RLS is enabled and no client policy exists,
 * so anon and authenticated see default deny. Every other table with RLS must carry a policy.
 */
export const SERVICE_ROLE_ONLY = new Set([
  "seeding_runs",
  "tagging_jobs",
  "home_stats_snapshot",
  "serve_counter",
  "over_served_unrated",
]);

/** Walk the migration corpus in order and return what the final schema exposes. */
export function auditRlsCorpus(dir) {
  const files = readdirSync(dir)
    .filter((f) => /^\d{14}_.+\.sql$/.test(f))
    .sort();
  const state = { tables: new Map(), views: new Map() };
  for (const file of files) {
    const sql = readFileSync(join(dir, file), "utf8");
    for (const statement of splitSqlStatements(sql)) applyStatement(statement, state, file);
  }

  const tables = [...state.tables.entries()].filter(([, t]) => !t.dropped);
  const views = [...state.views.entries()].filter(([, v]) => !v.dropped);
  const issues = [];

  for (const [name, table] of tables) {
    if (!table.rls) {
      issues.push(`table public.${name} has RLS disabled (defined in ${table.file})`);
    } else if (table.policies.size === 0 && !SERVICE_ROLE_ONLY.has(name)) {
      issues.push(
        `table public.${name} has RLS enabled but no policy and is not in SERVICE_ROLE_ONLY (defined in ${table.file})`,
      );
    }
  }
  for (const [name, view] of views) {
    if (!view.securityInvoker) {
      issues.push(`view public.${name} does not set security_invoker = true (defined in ${view.file})`);
    }
  }

  return {
    files: files.length,
    tables: tables.length,
    views: views.length,
    policies: tables.reduce((sum, [, t]) => sum + t.policies.size, 0),
    locked: tables.filter(([, t]) => t.rls && t.policies.size === 0).length,
    issues,
  };
}

/** Prove the audit rejects a table without RLS before trusting a clean run. */
function auditControl() {
  const dir = mkdtempSync(join(tmpdir(), "roam-rls-control-"));
  try {
    writeFileSync(
      join(dir, "20260101000000_control.sql"),
      "CREATE TABLE public.control_table (id UUID PRIMARY KEY);\n",
    );
    return auditRlsCorpus(dir).issues.some((issue) => issue.includes("public.control_table"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runRlsAudit(dir) {
  let result;
  try {
    result = auditRlsCorpus(dir);
  } catch (error) {
    console.error(`RLS audit could not read ${dir}: ${error.message}`);
    return 1;
  }
  console.log(`Migration files: ${result.files}`);
  console.log(`Public tables:   ${result.tables}`);
  console.log(`Public views:    ${result.views}`);
  console.log(`Policies:        ${result.policies}`);
  console.log(`Service-role only (RLS, no policy): ${result.locked}`);
  console.log("");
  if (result.issues.length > 0) {
    for (const issue of result.issues) console.log(`FAIL ${issue}`);
    return 1;
  }
  if (!auditControl()) {
    console.log("FAIL control: a table without RLS was accepted by the audit");
    return 1;
  }
  console.log("OK — every public table enables RLS, every client table has a policy, every view uses security_invoker, and the control table without RLS is refused.");
  return 0;
}

// ─── Drift check (Management API) ───────────────────────────────────────────

function loadEnv(path) {
  const env = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

function localVersions() {
  const re = /^(\d{14})_.+\.sql$/;
  return readdirSync(migrationsDir)
    .filter((f) => re.test(f))
    .map((f) => f.match(re)[1])
    .sort();
}

async function remoteVersions(token) {
  const res = await fetch(API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      // Avoid a lingering keep-alive socket, which on Windows can trigger a
      // benign-but-noisy libuv assertion ("UV_HANDLE_CLOSING") at exit.
      Connection: "close",
    },
    body: JSON.stringify({
      query:
        "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;",
    }),
  });
  if (!res.ok) throw new Error(`Management API ${res.status}: ${await res.text()}`);
  const json = await res.json();
  const rows = Array.isArray(json) ? json : json.value ?? [];
  return rows.map((r) => r.version).sort();
}

async function runDrift() {
  const env = loadEnv(envPath);
  if (!env.SUPABASE_ACCESS_TOKEN) {
    console.error("SUPABASE_ACCESS_TOKEN not found in .env");
    return 1;
  }
  const local = localVersions();
  const remote = await remoteVersions(env.SUPABASE_ACCESS_TOKEN);

  const localSet = new Set(local);
  const remoteSet = new Set(remote);
  const pending = local.filter((v) => !remoteSet.has(v));
  const uncommitted = remote.filter((v) => !localSet.has(v));

  console.log(`Local migrations:  ${local.length}`);
  console.log(`Remote migrations: ${remote.length}`);
  console.log("");

  if (pending.length === 0 && uncommitted.length === 0) {
    console.log("OK — no drift: local and remote are in sync.");
    return 0;
  }
  if (pending.length) {
    console.log(`Pending (local -> remote, ${pending.length}):`);
    for (const v of pending) console.log(`  ${v}`);
  }
  if (uncommitted.length) {
    console.log(`Uncommitted (remote-only, ${uncommitted.length}):`);
    for (const v of uncommitted) console.log(`  ${v}`);
  }
  console.log("");
  console.log("Reconcile with: supabase db push --include-all");
  console.log("Remote-only entries must be pulled into the repo (supabase db remote commit).");
  return 1;
}

// ─── CLI ────────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const invokedDirectly = Boolean(process.argv[1]) && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedDirectly) {
  if (args.includes("--rls")) {
    const dirAt = args.indexOf("--dir");
    const dir = dirAt >= 0 && args[dirAt + 1] ? resolve(args[dirAt + 1]) : migrationsDir;
    process.exitCode = runRlsAudit(dir);
  } else {
    try {
      process.exitCode = await runDrift();
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
