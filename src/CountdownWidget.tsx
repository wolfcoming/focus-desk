import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { formatClock } from "./countdown";

type WidgetState = {
  status: string;
  endAt: number | null;
  remainingSeconds: number;
  durationMinutes: number;
};

const IDLE: WidgetState = {
  status: "idle",
  endAt: null,
  remainingSeconds: 0,
  durationMinutes: 30,
};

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

export function CountdownWidget() {
  const [state, setState] = useState<WidgetState>(IDLE);

  useEffect(() => {
    let live = true;
    void invoke<WidgetState>("countdown_state")
      .then((value) => { if (live) setState(value); })
      .catch(() => {});
    const off = listen<WidgetState>("countdown://state", (event) => {
      if (live) setState(event.payload);
    }).then((fn) => fn).catch(() => () => {});
    return () => {
      live = false;
      void off.then((fn) => fn());
    };
  }, []);

  // Keep the displayed clock moving between snapshots from the owner window.
  const [, setPulse] = useState(0);
  useEffect(() => {
    if (state.status !== "running" || state.endAt == null) return;
    const id = window.setInterval(() => setPulse((value) => value + 1), 250);
    return () => window.clearInterval(id);
  }, [state.status, state.endAt]);

  function remaining() {
    if (state.status === "running" && state.endAt != null) {
      return Math.max(0, Math.ceil((state.endAt - Date.now()) / 1000));
    }
    return state.remainingSeconds;
  }

  function send(action: string) {
    void invoke("countdown_action", { action }).catch(() => {});
  }

  const paused = state.status === "paused";
  const finished = state.status === "finished";
  const seconds = remaining();

  return (
    <div className="countdown-widget">
      <div className="countdown-widget-grip" data-tauri-drag-region aria-label="拖动移动倒计时">
        <span className="countdown-widget-dot" />
        倒计时
      </div>
      <div className={`countdown-widget-time${finished ? " is-finished" : ""}${paused ? " is-paused" : ""}`}>
        {formatClock(seconds)}
      </div>
      <div className="countdown-widget-actions">
        {finished ? null : paused ? (
          <button type="button" onClick={() => send("resume")}>
            <PlayIcon />
            <span>恢复</span>
          </button>
        ) : (
          <button type="button" onClick={() => send("pause")}>
            <PauseIcon />
            <span>暂停</span>
          </button>
        )}
        <button type="button" className="is-stop" onClick={() => send("stop")}>
          <StopIcon />
          <span>停止</span>
        </button>
      </div>
    </div>
  );
}
