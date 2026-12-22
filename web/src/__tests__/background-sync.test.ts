import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

describe('Android background sync', () => {
  const worker = read('android/app/src/main/java/app/roam/android/worker/SyncWorker.kt');
  const app = read('android/app/src/main/java/app/roam/android/RoamApplication.kt');
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  const doc = read('docs/BACKGROUND_SYNC.md');

  it('schedules hourly periodic work with a 15-minute flex and a network constraint', () => {
    expect(worker).toContain('PERIOD_HOURS = 1L');
    expect(worker).toContain('FLEX_MINUTES = 15L');
    expect(worker).toContain('PeriodicWorkRequestBuilder<SyncWorker>(');
    expect(worker).toContain('ExistingPeriodicWorkPolicy.KEEP');
    expect(worker).toContain('NetworkType.CONNECTED');
  });

  it('adds a charging-only backfill, sync on open and a manual sync', () => {
    expect(worker).toContain('setRequiresCharging(true)');
    expect(worker).toContain('fun scheduleChargingBackfill');
    expect(worker).toContain('fun syncOnOpen');
    expect(worker).toContain('fun syncNow');
    expect(worker).toContain('ExistingWorkPolicy.REPLACE');
  });

  it('wires the scheduler at app open', () => {
    expect(app).toContain('SyncWorker.schedule(this)');
    expect(app).toContain('SyncWorker.scheduleChargingBackfill(this)');
    expect(app).toContain('SyncWorker.syncOnOpen(this)');
  });

  it('does not use foreground services, exact alarms or exemption requests for sync', () => {
    for (const source of [worker, app, manifest]) {
      expect(source).not.toContain('AlarmManager');
      expect(source).not.toContain('setExactAndAllowWhileIdle');
      expect(source).not.toContain('REQUEST_IGNORE_BATTERY_OPTIMIZATIONS');
      expect(source).not.toContain('startForeground');
      expect(source).not.toContain('FOREGROUND_SERVICE');
      expect(source).not.toContain('dataSync');
      expect(source).not.toContain('SET_EXACT_ALARM');
    }
  });

  it('documents the schedule and the approaches not used', () => {
    expect(doc).toContain('15 minutes');
    expect(doc).toContain('flex');
    expect(doc).toContain('charging');
    expect(doc).toContain('Sync now');
    expect(doc).toContain('Doze');
    expect(doc).toContain('foreground service');
    expect(doc).toContain('exact alarm');
    expect(doc).toContain('exemption');
  });
});
