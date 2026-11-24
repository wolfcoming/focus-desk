import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isAndroid } from "./android/platform";

type CountdownStatus = "idle" | "running" | "paused" | "finished";

const MIN_MINUTES = 1;
const MAX_MINUTES = 180;
const DEFAULT_MINUTES = 30;

type CountdownSnapshot = {
  status: CountdownStatus;
  endAt: number | null;
  remainingSeconds: number;
  durationMinutes: number;
};

type CountdownContextValue = CountdownSnapshot & {
  adjustDuration: (delta: number) => void;
  start: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
};

const CountdownContext = createContext<CountdownContextValue | null>(null);

export function useCountdown(): CountdownContextValue {
  const value = useContext(CountdownContext);
  if (!value) throw new Error("CountdownProvider is missing");
  return value;
}

type NativeCountdownBridge = {
  canDraw?: () => boolean;
  requestPermission?: () => void;
  sync?: (stateJson: string) => void;
  hide?: () => void;
};

function nativeBridge(): NativeCountdownBridge | null {
  if (!isAndroid()) return null;
  const bridge = (window as unknown as { CountdownNative?: NativeCountdownBridge })
    .CountdownNative;
  return bridge ?? null;
}

export function CountdownProvider({ children }: { children: ReactNode }) {
  const [durationMinutes, setDurationMinutes] = useState(DEFAULT_MINUTES);
  const [status, setStatus] = useState<CountdownStatus>("idle");
  const [remaining, setRemaining] = useState(0);
  const [endAt, setEndAt] = useState<number | null>(null);
  const androidReady = useRef(false);

  const adjustDuration = useCallback((delta: number) => {
    setDurationMinutes((current) =>
      Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, current + delta)),
    );
  }, []);

  const start = useCallback(() => {
    const seconds = durationMinutes * 60;
    const target = Date.now() + seconds * 1000;
    setRemaining(seconds);
    setEndAt(target);
    setStatus("running");
    if (isAndroid()) {
      const bridge = nativeBridge();
      if (bridge && !bridge.canDraw?.()) bridge.requestPermission?.();
    } else {
      void invoke("countdown_show_window").catch(() => {});
    }
  }, [durationMinutes]);

  const pause = useCallback(() => {
    setRemaining((current) => current);
    setEndAt(null);
    setStatus((current) => (current === "running" ? "paused" : current));
  }, []);

  const resume = useCallback(() => {
    setStatus((current) => {
      if (current === "paused") {
        setEndAt(Date.now() + remaining * 1000);
        return "running";
      }
      return current;
    });
  }, [remaining]);

  const stop = useCallback(() => {
    setStatus("idle");
    setEndAt(null);
    setRemaining(0);
    if (!isAndroid()) void invoke("countdown_hide_window").catch(() => {});
  }, []);

  // Ticks the authoritative timer in the main window.
  useEffect(() => {
    if (status !== "running" || endAt == null) return;
    const update = () => {
      const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      setRemaining(left);
      if (left <= 0) {
        setStatus("finished");
        setEndAt(null);
      }
    };
    update();
    const id = window.setInterval(update, 200);
    return () => window.clearInterval(id);
  }, [status, endAt]);

  // Mirror every change to the detached desktop window / native overlay.
  useEffect(() => {
    const snapshot: CountdownSnapshot = {
      status,
      endAt,
      remainingSeconds: remaining,
      durationMinutes,
    };
    androidReady.current = isAndroid();
    if (androidReady.current) {
      nativeBridge()?.sync?.(JSON.stringify(snapshot));
    } else {
      void invoke("countdown_broadcast", { state: snapshot }).catch(() => {});
    }
  }, [status, endAt, remaining, durationMinutes]);

  // The native overlay bridge is installed after the WebView is created, so
  // retry once shortly after mount for snapshots produced during startup.
  useEffect(() => {
    if (!isAndroid()) return;
    const id = window.setInterval(() => {
      const bridge = nativeBridge();
      if (bridge?.sync) {
        bridge.sync(
          JSON.stringify({ status, endAt, remainingSeconds: remaining, durationMinutes }),
        );
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [status, endAt, remaining, durationMinutes]);

  // Control actions from the floating widgets come back to the owner.
  useEffect(() => {
    const offTauri = listen<string>("countdown://action", (event) => {
      const action = event.payload;
      if (action === "pause") pause();
      else if (action === "resume") resume();
      else if (action === "stop" || action === "finish") stop();
    }).then((fn) => fn).catch(() => () => {});

    const onNative = (event: Event) => {
      const action = (event as CustomEvent<string>).detail;
      if (action === "pause") pause();
      else if (action === "resume") resume();
      else if (action === "stop") stop();
      else if (action === "finish") {
        setStatus("finished");
        setEndAt(null);
        setRemaining(0);
      }
    };
    window.addEventListener("countdown-native-action", onNative);
    return () => {
      window.removeEventListener("countdown-native-action", onNative);
      void offTauri.then((fn) => fn());
    };
  }, [pause, resume, stop]);

  const value = useMemo<CountdownContextValue>(
    () => ({
      status,
      endAt,
      remainingSeconds: remaining,
      durationMinutes,
      adjustDuration,
      start,
      pause,
      resume,
      stop,
    }),
    [status, endAt, remaining, durationMinutes, adjustDuration, start, pause, resume, stop],
  );

  return <CountdownContext.Provider value={value}>{children}</CountdownContext.Provider>;
}

export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0
    ? `${pad(hours)}:${pad(minutes)}:${pad(rest)}`
    : `${pad(minutes)}:${pad(rest)}`;
}

function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="7" y="5" width="3.4" height="14" rx="1" />
      <rect x="13.6" y="5" width="3.4" height="14" rx="1" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 5.5v13l10-6.5z" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2" />
    </svg>
  );
}

export function CountdownOverlay() {
  // Android draws a real system overlay instead of an in-page element.
  const { status, remainingSeconds, pause, resume, stop } = useCountdown();
  if (isAndroid() || status === "idle") return null;

  const finished = status === "finished";
  const paused = status === "paused";

  return (
    <aside
      className={`countdown-overlay${finished ? " is-finished" : ""}${paused ? " is-paused" : ""}`}
      role="timer"
      aria-live="polite"
    >
      <div className="countdown-overlay-time">{formatClock(remainingSeconds)}</div>
      {finished ? (
        <div className="countdown-overlay-note">时间到</div>
      ) : null}
      <div className="countdown-overlay-actions">
        {finished ? null : paused ? (
          <button type="button" className="countdown-overlay-btn" onClick={resume}>
            <PlayIcon />
            <span>恢复</span>
          </button>
        ) : (
          <button type="button" className="countdown-overlay-btn" onClick={pause}>
            <PauseIcon />
            <span>暂停</span>
          </button>
        )}
        <button type="button" className="countdown-overlay-btn is-stop" onClick={stop}>
          <StopIcon />
          <span>停止</span>
        </button>
      </div>
    </aside>
  );
}
