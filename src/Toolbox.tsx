import { DesktopTools } from "./desktop/DesktopTools";
import { useEffect, useState } from "react";
import { isAndroid } from "./android/platform";
import { useCountdown } from "./countdown";

type NativeBridge = {
  canDraw?: () => boolean;
  requestPermission?: () => void;
};

function nativeBridge(): NativeBridge | null {
  if (!isAndroid()) return null;
  return (window as unknown as { CountdownNative?: NativeBridge }).CountdownNative ?? null;
}

function MinusIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 12h12" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 6v12M6 12h12" />
    </svg>
  );
}

function TimerIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 3.5h6M12 3.5v2.2" />
      <circle cx="12" cy="13.5" r="7.2" />
      <path d="M12 10.2v3.6l2.4 1.8" />
    </svg>
  );
}

export function Toolbox() {
  const { durationMinutes, adjustDuration, start, status } = useCountdown();
  const active = status !== "idle";
  const [canDraw, setCanDraw] = useState(true);

  useEffect(() => {
    if (!isAndroid()) return;
    const check = () => {
      const bridge = nativeBridge();
      if (bridge?.canDraw) setCanDraw(bridge.canDraw());
    };
    check();
    const id = window.setInterval(check, 1200);
    window.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("visibilitychange", check);
    };
  }, []);

  const hint = isAndroid()
    ? canDraw
      ? "开始后会在桌面上显示悬浮倒计时，可拖动位置。"
      : "需要开启「显示在其他应用上层」权限，才能在桌面显示悬浮倒计时。"
    : active
      ? "可在屏幕右上角的悬浮窗中暂停、恢复或停止。"
      : "点击后会在屏幕右上角显示悬浮倒计时。";

  const timer = (
    <section className="toolbox">
      <header className="toolbox-head">
        <div>
          <h1>工具集</h1>
          <p className="toolbox-lead">一些随手可用的小工具。</p>
        </div>
      </header>

      <div className="toolbox-grid">
        <div className="toolbox-card">
          <div className="toolbox-card-title">
            <span className="toolbox-card-icon"><TimerIcon /></span>
            <span>倒计时</span>
          </div>

          <div className="toolbox-countdown-setting">
            <button
              type="button"
              className="toolbox-step-btn"
              aria-label="减少一分钟"
              onClick={() => adjustDuration(-1)}
              disabled={durationMinutes <= 1}
            >
              <MinusIcon />
            </button>
            <div className="toolbox-duration" aria-live="polite">
              <strong>{durationMinutes}</strong>
              <span>分钟</span>
            </div>
            <button
              type="button"
              className="toolbox-step-btn"
              aria-label="增加一分钟"
              onClick={() => adjustDuration(1)}
              disabled={durationMinutes >= 180}
            >
              <PlusIcon />
            </button>
          </div>

          <button
            type="button"
            className="toolbox-start-btn"
            onClick={start}
            disabled={active}
          >
            <TimerIcon />
            <span>{active ? "倒计时进行中" : "开始倒计时"}</span>
          </button>
          <p className="toolbox-hint">{hint}</p>
          {isAndroid() && !canDraw ? (
            <button
              type="button"
              className="toolbox-permission-btn"
              onClick={() => nativeBridge()?.requestPermission?.()}
            >
              开启悬浮窗权限
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
  return isAndroid() ? timer : <DesktopTools timer={timer} />;
}
