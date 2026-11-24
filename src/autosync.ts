import { invoke } from "@tauri-apps/api/core";

// 写操作后延迟多久自动同步（毫秒）。连续编辑会合并为一次同步。
const DEBOUNCE_MS = 5000;

let signedIn = false;
let timer: number | undefined;
let running = false;

/** 由 UI 在拉取到登录状态时更新，未登录时完全不自动同步。 */
export function configureAutoSync(next: boolean) {
  signedIn = next;
  if (!next && timer !== undefined) {
    window.clearTimeout(timer);
    timer = undefined;
  }
}

function runSync() {
  if (!signedIn || running) return;
  running = true;
  // 自动同步静默执行：失败不弹提示，避免打断用户；下次写入或手动同步会重试。
  void invoke("sync_now")
    .catch(() => {})
    .finally(() => {
      running = false;
    });
}

/** 本地数据发生写入后调用，重置防抖计时。 */
export function notifyLocalChange() {
  if (!signedIn) return;
  if (timer !== undefined) window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = undefined;
    runSync();
  }, DEBOUNCE_MS);
}

/** 退出 / 隐藏窗口时调用：取消防抖，立即同步一次。 */
export function flushAutoSync() {
  if (timer !== undefined) {
    window.clearTimeout(timer);
    timer = undefined;
  }
  if (signedIn) runSync();
}
