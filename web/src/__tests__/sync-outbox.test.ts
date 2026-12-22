import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  OUTBOX_KEY,
  applyPull,
  enqueueOutbox,
  flushOutbox,
  isRealtimeEnabled,
  newClientId,
  pendingOutbox,
  setRealtimeEnabled,
  storedCursor,
  storedRows,
  type OutboxEntry,
  type SyncCursor,
  type SyncRow,
  type SyncStorage,
} from '@/lib/sync-outbox';

class MemoryStorage implements SyncStorage {
  private data = new Map<string, string>();

  getItem(key: string): string | null {
    const value = this.data.get(key);
    return value === undefined ? null : value;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }

  raw(key: string): string | null {
    return this.getItem(key);
  }
}

interface NoteRow extends SyncRow {
  title?: string;
}

describe('offline outbox and pull merge', () => {
  it('persists queued actions so a killed process loses nothing', () => {
    const storage = new MemoryStorage();
    const entry = enqueueOutbox(storage, {
      id: '4c1f2a10-7b31-4a58-9f61-111111111111',
      table: 'ratings',
      op: 'upsert',
      payload: { url_id: 'u1', value: 1 },
    });

    expect(pendingOutbox(storage)).toEqual([entry]);
    expect(storage.raw(OUTBOX_KEY)).not.toBeNull();
    // A second read is a fresh load from storage, the way a new process would see it.
    expect(pendingOutbox(storage)).toHaveLength(1);
  });

  it('replays idempotently: the client UUID upserts one server row', async () => {
    const storage = new MemoryStorage();
    const id = '7b0c4d1e-1a2b-4c3d-9e8f-001122334455';
    enqueueOutbox(storage, { id, table: 'ratings', op: 'upsert', payload: { url_id: 'u1', value: 1 } });
    enqueueOutbox(storage, { id, table: 'ratings', op: 'upsert', payload: { url_id: 'u1', value: 1 } });
    expect(pendingOutbox(storage)).toHaveLength(1);

    const server = new Map<string, OutboxEntry>();
    let failOnce = true;
    const send = jest.fn(async (entry: OutboxEntry) => {
      // ON CONFLICT (id) DO UPDATE: a replay of the same entry keeps one row.
      server.set(entry.id, entry);
      if (failOnce) {
        failOnce = false;
        throw new Error('connection dropped after the write');
      }
    });

    expect(await flushOutbox(storage, send)).toEqual({ sent: 0, failed: 1 });
    expect(server.size).toBe(1);
    expect(pendingOutbox(storage)[0].attempts).toBe(1);

    expect(await flushOutbox(storage, send)).toEqual({ sent: 1, failed: 0 });
    expect(server.size).toBe(1);
    expect(await flushOutbox(storage, send)).toEqual({ sent: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('keeps an entry queued while retries fail, and sends it once online', async () => {
    const storage = new MemoryStorage();
    enqueueOutbox(storage, {
      id: '3a3a3a3a-1111-4222-8333-444444444444',
      table: 'ratings',
      op: 'delete',
      payload: { url_id: 'u2' },
    });
    const offline = jest.fn(async () => {
      throw new Error('offline');
    });

    expect(await flushOutbox(storage, offline)).toEqual({ sent: 0, failed: 1 });
    expect(await flushOutbox(storage, offline)).toEqual({ sent: 0, failed: 1 });
    expect(pendingOutbox(storage)[0].attempts).toBe(2);

    const online = jest.fn(async () => undefined);
    expect(await flushOutbox(storage, online)).toEqual({ sent: 1, failed: 0 });
    expect(pendingOutbox(storage)).toEqual([]);
  });

  it('pulls with a (updated_at, id) cursor and merges soft deletes', () => {
    const storage = new MemoryStorage();
    const first = applyPull<NoteRow>(storage, [
      { id: 'a', updated_at: '2026-12-22T10:00:00Z', title: 'A' },
      { id: 'b', updated_at: '2026-12-22T10:01:00Z', title: 'B' },
    ]);
    expect(first.rows.map((row) => row.id)).toEqual(['a', 'b']);
    expect(first.cursor).toEqual({ updatedAt: '2026-12-22T10:01:00Z', id: 'b' });
    expect(storedCursor(storage)).toEqual(first.cursor);

    // A stale row is ignored; a row with the cursor timestamp but a greater id is accepted.
    const second = applyPull<NoteRow>(storage, [
      { id: 'a', updated_at: '2026-12-22T09:59:00Z', title: 'stale' },
      { id: 'c', updated_at: '2026-12-22T10:01:00Z', title: 'C' },
    ]);
    expect(second.rows.find((row) => row.id === 'a')?.title).toBe('A');
    expect(second.rows.map((row) => row.id).sort()).toEqual(['a', 'b', 'c']);
    expect(second.cursor).toEqual({ updatedAt: '2026-12-22T10:01:00Z', id: 'c' });

    // A newer update wins, and a soft delete removes the row with a tombstone.
    const third = applyPull<NoteRow>(storage, [
      { id: 'a', updated_at: '2026-12-22T10:05:00Z', title: 'A2' },
      { id: 'b', updated_at: '2026-12-22T10:06:00Z', deleted_at: '2026-12-22T10:06:00Z' },
    ]);
    expect(third.rows.find((row) => row.id === 'a')?.title).toBe('A2');
    expect(third.rows.map((row) => row.id).sort()).toEqual(['a', 'c']);
    expect(third.tombstones).toEqual(['b']);
    expect(storedRows<NoteRow>(storage).map((row) => row.id).sort()).toEqual(['a', 'c']);
    expect(third.cursor).toEqual({ updatedAt: '2026-12-22T10:06:00Z', id: 'b' });

    // A stale copy of the deleted row does not resurrect it.
    const fourth = applyPull<NoteRow>(storage, [
      { id: 'b', updated_at: '2026-12-22T10:01:00Z', title: 'B' },
    ]);
    expect(fourth.rows.map((row) => row.id).sort()).toEqual(['a', 'c']);
    expect(fourth.cursor).toEqual(third.cursor as SyncCursor);
  });

  it('leaves Realtime opt-in and off by default', () => {
    const storage = new MemoryStorage();
    expect(isRealtimeEnabled(storage)).toBe(false);
    setRealtimeEnabled(storage, true);
    expect(isRealtimeEnabled(storage)).toBe(true);
  });

  it('mints a client UUID per entry', () => {
    const first = newClientId();
    const second = newClientId();
    expect(first).not.toBe(second);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });

  it('keeps the Android rating outbox storage-backed', () => {
    const root = resolve(__dirname, '../../..');
    const viewModel = readFileSync(
      resolve(root, 'android/app/src/main/java/app/roam/android/viewmodel/MainViewModel.kt'),
      'utf8'
    );
    const store = readFileSync(
      resolve(root, 'android/app/src/main/java/app/roam/android/data/PendingRatingStore.kt'),
      'utf8'
    );
    expect(viewModel).toContain('PendingRatingStore');
    expect(viewModel).not.toContain('ArrayDeque<PendingRating>');
    expect(store).toContain('SharedPreferences');
    expect(store).toContain('UUID.randomUUID()');
    expect(store).toContain('pending_ratings');
  });
});
