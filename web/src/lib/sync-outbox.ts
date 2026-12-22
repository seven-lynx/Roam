/**
 * Client-side offline outbox and pull merge.
 *
 * supabase-js retries only GET/HEAD/OPTIONS, so POST/PATCH/PUT/DELETE and .rpc() calls are
 * queued here with a client UUID, persisted in storage, and replayed idempotently. Pulls use
 * a (updated_at, id) keyset cursor and soft-delete tombstones. Realtime is opt-in and off by
 * default. docs/OFFLINE_SYNC.md describes the contract.
 */

export interface SyncStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type OutboxOp = 'upsert' | 'delete';

export interface OutboxEntry {
  id: string;
  table: string;
  op: OutboxOp;
  payload: Record<string, unknown>;
  attempts: number;
  createdAt: string;
}

export interface NewOutboxEntry {
  /** Client UUID. Reusing an id replaces the queued entry instead of adding a second one. */
  id?: string;
  table: string;
  op: OutboxOp;
  payload: Record<string, unknown>;
}

export interface SyncRow {
  id: string;
  updated_at: string;
  deleted_at?: string | null;
}

export interface SyncCursor {
  updatedAt: string;
  id: string;
}

export const OUTBOX_KEY = 'roam.sync.outbox.v1';
export const ROWS_KEY = 'roam.sync.rows.v1';
export const CURSOR_KEY = 'roam.sync.cursor.v1';
export const REALTIME_KEY = 'roam.sync.realtime.v1';

function readJson<T>(storage: SyncStorage, key: string, fallback: T): T {
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(storage: SyncStorage, key: string, value: unknown): void {
  storage.setItem(key, JSON.stringify(value));
}

/** A client-side UUID, so a replayed write lands on the same server row (ON CONFLICT id). */
export function newClientId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const value = Math.floor(Math.random() * 16);
    const nibble = char === 'x' ? value : (value & 0x3) | 0x8;
    return nibble.toString(16);
  });
}

export function pendingOutbox(storage: SyncStorage): OutboxEntry[] {
  return readJson<OutboxEntry[]>(storage, OUTBOX_KEY, []);
}

/** Add a write to the persistent queue. The same client id replaces an earlier entry. */
export function enqueueOutbox(storage: SyncStorage, input: NewOutboxEntry): OutboxEntry {
  const queue = pendingOutbox(storage);
  const entry: OutboxEntry = {
    id: input.id ?? newClientId(),
    table: input.table,
    op: input.op,
    payload: input.payload,
    attempts: 0,
    createdAt: new Date().toISOString(),
  };
  const index = queue.findIndex((candidate) => candidate.id === entry.id);
  if (index >= 0) queue[index] = entry;
  else queue.push(entry);
  writeJson(storage, OUTBOX_KEY, queue);
  return entry;
}

/**
 * Replay the queue in order. A sent entry is removed; a failed one stays with attempts + 1
 * and is sent again on the next flush. The queue is re-read before saving so entries added
 * while a flush was in flight are kept.
 */
export async function flushOutbox(
  storage: SyncStorage,
  send: (entry: OutboxEntry) => Promise<void>,
): Promise<{ sent: number; failed: number }> {
  const snapshot = pendingOutbox(storage);
  if (snapshot.length === 0) return { sent: 0, failed: 0 };

  const succeeded = new Set<string>();
  const failed = new Map<string, OutboxEntry>();
  for (const entry of snapshot) {
    try {
      await send(entry);
      succeeded.add(entry.id);
    } catch {
      failed.set(entry.id, { ...entry, attempts: entry.attempts + 1 });
    }
  }

  const latest = pendingOutbox(storage);
  const next: OutboxEntry[] = [];
  for (const entry of latest) {
    if (succeeded.has(entry.id)) continue;
    next.push(failed.get(entry.id) ?? entry);
  }
  writeJson(storage, OUTBOX_KEY, next);
  return { sent: succeeded.size, failed: failed.size };
}

/** Order a (updated_at, id) keyset so equal timestamps cannot skip a row. */
export function compareCursor(a: SyncCursor, b: SyncCursor): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * Merge a pull into live rows. Rows at or before [since] are ignored; newer rows win by
 * updated_at, and a row with deleted_at set removes the row and is reported as a tombstone.
 */
export function mergePull<T extends SyncRow>(
  local: readonly T[],
  since: SyncCursor | null,
  incoming: readonly T[],
): { rows: T[]; tombstones: string[]; cursor: SyncCursor | null } {
  const byId = new Map<string, T>();
  for (const row of local) byId.set(row.id, row);

  const fresh = incoming
    .map((row) => ({ row, key: { updatedAt: row.updated_at, id: row.id } }))
    .filter(({ key }) => since === null || compareCursor(key, since) > 0)
    .sort((a, b) => compareCursor(a.key, b.key));

  const tombstones: string[] = [];
  let cursor = since;
  for (const { row, key } of fresh) {
    if (cursor === null || compareCursor(key, cursor) > 0) cursor = key;
    const existing = byId.get(row.id);
    if (existing && existing.updated_at > row.updated_at) continue;
    if (row.deleted_at) {
      byId.delete(row.id);
      tombstones.push(row.id);
    } else {
      byId.set(row.id, row);
    }
  }
  return { rows: [...byId.values()], tombstones, cursor };
}

export function storedRows<T extends SyncRow>(storage: SyncStorage): T[] {
  return readJson<T[]>(storage, ROWS_KEY, []);
}

export function storedCursor(storage: SyncStorage): SyncCursor | null {
  return readJson<SyncCursor | null>(storage, CURSOR_KEY, null);
}

/** Merge a pull into storage and advance the cursor. Call on foreground / app open. */
export function applyPull<T extends SyncRow>(
  storage: SyncStorage,
  incoming: readonly T[],
): { rows: T[]; tombstones: string[]; cursor: SyncCursor | null } {
  const local = storedRows<T>(storage);
  const since = storedCursor(storage);
  const result = mergePull(local, since, incoming);
  writeJson(storage, ROWS_KEY, result.rows);
  writeJson(storage, CURSOR_KEY, result.cursor);
  return result;
}

/** Realtime is opt-in: off until the publication and RLS caveats are handled. */
export function isRealtimeEnabled(storage: SyncStorage): boolean {
  return storage.getItem(REALTIME_KEY) === 'true';
}

export function setRealtimeEnabled(storage: SyncStorage, enabled: boolean): void {
  storage.setItem(REALTIME_KEY, enabled ? 'true' : 'false');
}
