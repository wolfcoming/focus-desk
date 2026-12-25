import { useEffect, useState, useRef, useLayoutEffect } from "react";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { message } from "../api";
import { Dialog, showToast, when } from "../widgets";
import "./tools.css";
import { recycle } from "./recycle";

const prefix = "little-fun.sticky.";
export const paper = ["麦芽黄", "鼠尾草", "雾蓝", "樱花粉"];
type Note = { id: string; body: string; color: number; updated: number };

function getNote(id: string): Note | null {
  const raw = localStorage.getItem(prefix + id);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v.id === id && typeof v.body === "string" && paper[v.color] ? v : null;
  } catch {
    return null;
  }
}
export function allNotes() {
  return Object.keys(localStorage)
    .filter((k) => k.startsWith(prefix))
    .map((k) => getNote(k.slice(prefix.length)))
    .filter((n): n is Note => n !== null)
    .sort((a, b) => b.updated - a.updated);
}
function storeNote(note: Note) {
  localStorage.setItem(prefix + note.id, JSON.stringify(note));
}
export async function open(id: string) {
  await invoke("open_sticky", { id });
}
export async function newSticky(body: string, color: number) {
  // WebKit may omit randomUUID on custom application origins.
  const id =
    crypto.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0"))
      .join("")
      .replace(/^(........)(....)(....)(....)(............)$/, "$1-$2-$3-$4-$5");
  storeNote({ id, body, color, updated: Date.now() });
  window.dispatchEvent(new Event("sticky-changed"));
  try {
    await open(id);
  } catch (e) {
    throw new Error("便签已保存，窗口打开失败：" + message(e));
  }
}
export function ChoosePaper({ body, onClose }: { body: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="选择新便签的纸色" onClose={onClose}>
      <div className="choose-paper">
        {paper.map((label, i) => (
          <button
            type="button"
            key={label}
            className={"sticky-paper paper-" + i}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await newSticky(body, i);
              } catch (e) {
                showToast(message(e), "error");
              } finally {
                onClose();
              }
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="actions">
        <button type="button" className="quiet" onClick={onClose}>
          取消
        </button>
      </div>
    </Dialog>
  );
}
export function StickyList({ toTodo }: { toTodo: (text: string) => void }) {
  const [creating, setCreating] = useState(false);
  const [notes, setNotes] = useState(allNotes);
  const [remove, setRemove] = useState<Note | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const refresh = () => setNotes(allNotes());
    const changed = (e: StorageEvent) => {
      if (e.key?.startsWith(prefix)) refresh();
    };
    window.addEventListener("storage", changed);
    window.addEventListener("focus", refresh);
    window.addEventListener("sticky-changed", refresh);
    return () => {
      window.removeEventListener("storage", changed);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("sticky-changed", refresh);
    };
  }, []);
  async function launch(id: string) {
    if (busy) return;
    setBusy(true);
    try {
      await open(id);
    } catch (e) {
      showToast(message(e), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="lf-line">
        <h2>桌面便签</h2>
        <button disabled={busy} className="primary" onClick={() => setCreating(true)}>
          ＋ 新便签
        </button>
      </div>
      <p className="tool-caption">点击便签打开独立窗口。修改自动保存在本机，关闭窗口后仍可找回。</p>
      <div className="sticky-list">
        {notes.map((n) => (
          <article key={n.id} className={"sticky-paper paper-" + n.color}>
            <button className="sticky-content" onClick={() => void launch(n.id)}>
              <span>{n.body || "空白便签"}</span>
            </button>
            <footer>
              <time>{when(new Date(n.updated).toISOString())}</time>
              <button disabled={!n.body.trim()} onClick={() => toTodo(n.body)}>
                转待办
              </button>
              <button onClick={() => setRemove(n)}>删除</button>
            </footer>
          </article>
        ))}
        {!notes.length && (
          <button className="sticky-new" disabled={busy} onClick={() => setCreating(true)}>
            ＋ 写下第一张便签
          </button>
        )}
      </div>
      {creating && <ChoosePaper body="" onClose={() => setCreating(false)} />}
      {remove && (
        <Dialog title="删除这张便签？" onClose={() => setRemove(null)}>
          <p className="tool-excerpt">{remove.body.slice(0, 120) || "空白便签"}</p>
          <div className="actions">
            <button onClick={() => setRemove(null)}>取消</button>
            <button
              className="danger"
              onClick={async () => {
                const latest = getNote(remove.id);
                if (latest && latest.updated !== remove.updated) {
                  setRemove(latest);
                  showToast("内容已更新，请重新确认");
                  return;
                }
                try { await recycle({kind:"sticky", item:remove},async()=>localStorage.removeItem(prefix + remove.id)); }
                catch(e){showToast(message(e),"error");return;}
                setNotes(allNotes());
                setRemove(null);
              }}
            >
              删除
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
export function StickyWindow() {
  const id = new URLSearchParams(location.search).get("id") ?? "";
  const [note, setNote] = useState(() => getNote(id));
  const [palette, setPalette] = useState<"new" | "edit" | null>(null);
  const [pinned, setPinned] = useState(true);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(true);
  useEffect(() => {
    const win = getCurrentWindow();
    win
      .isAlwaysOnTop()
      .then(setPinned)
      .catch((e) => setError(message(e)));
    function changed(e: StorageEvent) {
      if (e.key !== prefix + id) return;
      if (e.newValue === null) {
        setNote(null);
        void win.close().catch((e) => setError(message(e)));
      } else setNote(getNote(id));
    }
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [id]);
  const measure = useRef<HTMLDivElement>(null);
  const manualSize = useRef(false);
  const lastSize = useRef("");
  useLayoutEffect(() => {
    if (!note || !measure.current || manualSize.current) return;
    const fit = () => {
      const el = measure.current;
      if (!el || manualSize.current) return;
      const width = Math.max(108, Math.ceil(el.getBoundingClientRect().width) + 42);
      const height = Math.max(88, Math.min(260, el.offsetHeight + 66 + (error || !saved ? 32 : 0)));
      const key = width + "x" + height;
      if (lastSize.current === key) return;
      lastSize.current = key;
      void getCurrentWindow()
        .setSize(new LogicalSize(width, height))
        .catch((e) => {
          manualSize.current = true;
          setError(message(e));
        });
    };
    if (!lastSize.current) {
      fit();
      return;
    }
    const timer = window.setTimeout(fit, 160);
    return () => window.clearTimeout(timer);
  }, [note?.body, error, saved]);
  if (!note) return <p>{error || "便签已删除"}</p>;
  function update(next: Note) {
    next = { ...next, updated: Date.now() };
    setNote(next);
    try {
      if (!localStorage.getItem(prefix + next.id)) throw new Error("这张便签已被删除");
      storeNote(next);
      setSaved(true);
      setError("");
    } catch (e) {
      setSaved(false);
      setError("未保存：" + message(e));
    }
  }
  function report(e: unknown) {
    setError(message(e));
  }
  return (
    <div
      className={"sticky-paper sticky-window paper-" + note.color + (pinned ? "" : " unpinned")}
      onMouseLeave={() => setPalette(null)}
      onKeyDown={(e) => {
        if (e.key === "Escape") setPalette(null);
      }}
    >
      <div ref={measure} className="paper-measure" aria-hidden>
        {note.body + "\u200b"}
      </div>
      <div className="paper-sheet" aria-hidden />
      <header>
        <button
          className="paper-toggle"
          title="便签颜色"
          aria-label="便签颜色"
          aria-expanded={palette === "edit"}
          onClick={() => setPalette(palette === "edit" ? null : "edit")}
        >
          <span />
        </button>
        <div
          className="paper-drag"
          title="拖动便签"
          onMouseDown={(e) => {
            if (e.button === 0) {
              e.preventDefault();
              void getCurrentWindow().startDragging().catch(report);
            }
          }}
        >
          <span className="pushpin" />
        </div>
        <button
          title="新便签"
          aria-label="新便签"
          aria-expanded={palette === "new"}
          onClick={() => setPalette(palette === "new" ? null : "new")}
        >
          <svg viewBox="0 0 20 20">
            <path d="M4 10h12M10 4v12" />
          </svg>
        </button>
        <button
          title={pinned ? "取消置顶" : "置顶"}
          aria-label={pinned ? "取消置顶" : "置顶"}
          aria-pressed={pinned}
          onClick={() =>
            void getCurrentWindow()
              .setAlwaysOnTop(!pinned)
              .then(() => {
                setPinned(!pinned);
                setError("");
              })
              .catch(report)
          }
        >
          <svg viewBox="0 0 20 20" style={{ transform: pinned ? "rotate(32deg)" : "none" }}>
            <path fill={pinned ? "currentColor" : "none"} d="M6 3h8l-1 6 3 3H4l3-3Z" />
            <path d="M10 12v5" />
          </svg>
        </button>
        <button
          title="关闭便签"
          aria-label="关闭便签"
          onClick={() => void getCurrentWindow().close().catch(report)}
        >
          <svg viewBox="0 0 20 20">
            <path d="M5 5l10 10M15 5 5 15" />
          </svg>
        </button>
      </header>
      {palette && (
        <div
          className="sticky-palette"
          role="group"
          aria-label={palette === "new" ? "选择新便签的纸色" : "选择便签颜色"}
        >
          {paper.map((label, i) => (
            <button
              key={label}
              className={"paper-" + i}
              title={label}
              aria-label={label}
              aria-pressed={palette === "edit" && note.color === i}
              onClick={() => {
                if (palette === "new") void newSticky("", i).catch(report);
                else update({ ...note, color: i });
                setPalette(null);
              }}
            >
              <span />
            </button>
          ))}
        </div>
      )}
      <textarea
        autoFocus={!note.body}
        className={note.body.length <= 12 && !note.body.includes("\n") ? "short-note" : undefined}
        aria-label="便签内容"
        value={note.body}
        placeholder="随手记…"
        onFocus={() => setPalette(null)}
        onMouseDown={() => setPalette(null)}
        onChange={(e) => update({ ...note, body: e.target.value })}
      />
      {(error || !saved) && (
        <div role="alert" className="sticky-warning">
          {error || "未保存"}
        </div>
      )}
      <div
        className="paper-resize"
        title="调整大小"
        onMouseDown={(e) => {
          if (e.button === 0) {
            e.preventDefault();
            manualSize.current = true;
            void getCurrentWindow()
              .startResizeDragging("SouthEast")
              .catch((e) => {
                manualSize.current = false;
                report(e);
              });
          }
        }}
      ></div>
    </div>
  );
}
