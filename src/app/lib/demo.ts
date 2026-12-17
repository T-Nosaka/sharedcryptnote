import fs from 'fs';
import path from 'path';
import { REPO_DIR } from '../utils/constants';

// デモモード: DEMO_MODE=1 のとき、/git-repos 配下のユーザーデータを
// DEMO_WIPE_INTERVAL_HOURS（既定24時間）ごとに削除する。
// 公開デモインスタンス用。本番では絶対に有効化しないこと。

//最終削除時間管理用
const MARKER = '.demo-last-wipe';

export function isDemoMode(): boolean {
  const v = (process.env.DEMO_MODE ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

export function demoWipeIntervalMs(): number {
  const n = parseFloat(process.env.DEMO_WIPE_INTERVAL_HOURS ?? '24');
  const hours = Number.isFinite(n) && n > 0 ? n : 24;
  return hours * 60 * 60 * 1000;
}

/** dir 配下のエントリをマーカー以外すべて削除し、削除件数を返す。 */
export function wipeDemoData(dir: string): number {
  let count = 0;
  for (const entry of fs.readdirSync(dir)) {
    if (entry === MARKER) continue;
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
    count++;
  }
  fs.writeFileSync(path.join(dir, MARKER), new Date().toISOString());
  return count;
}

/** 前回削除から間隔を過ぎていれば削除する。削除したら true。 */
export function maybeWipeDemoData(dir: string = REPO_DIR, now: number = Date.now()): boolean {
  if (!isDemoMode()) return false;
  fs.mkdirSync(dir, { recursive: true });
  const markerPath = path.join(dir, MARKER);
  let last = 0;
  try {
    last = fs.statSync(markerPath).mtimeMs;
  } catch {
    // マーカー無し = 初回。基準時刻だけ置いて、すぐには消さない。
    fs.writeFileSync(markerPath, new Date(now).toISOString());
    return false;
  }
  if (now - last < demoWipeIntervalMs()) return false;
  const count = wipeDemoData(dir);
  console.warn(`[demo] wiped ${count} entries under ${dir}`);
  return true;
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startDemoWiper(): void {
  if (!isDemoMode() || timer) return;
  console.warn('[demo] DEMO_MODE is ON: user data under ' + REPO_DIR
    + ' will be wiped every ' + (demoWipeIntervalMs() / 3600000) + ' hours');
  try {
    maybeWipeDemoData();
  } catch (err) {
    console.error('[demo] wipe check failed:', err);
  }
  timer = setInterval(() => {
    try {
      maybeWipeDemoData();
    } catch (err) {
      console.error('[demo] wipe check failed:', err);
    }
  }, 60 * 60 * 1000);
  timer.unref?.();
}
