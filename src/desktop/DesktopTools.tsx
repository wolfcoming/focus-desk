import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, message } from "../api";
import { emptyDraft } from "../Todos";
import { Dialog, Field, showToast } from "../widgets";
import { useCountdown } from "../countdown";
import { allNotes, ChoosePaper, StickyList } from "./Sticky";

type Clip = { id: string; time: number; pinned: boolean; text: string; image?: Blob };
const maxBytes = 48 * 1024 * 1024;
const listeners = new Set<() => void>();
// Session only: navigating away keeps the shelf; reloading the webview clears it.
let clips: Clip[] = [];
let clipId = 0;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function replace(next: Clip[]) {
  clips = next;
  listeners.forEach((fn) => fn());
}
function saveClip(text: string, image?: Blob) {
  if (!image && !text.trim()) return;
  const entries = image ? clips : clips.filter((c) => c.text !== text);
  const size = entries.reduce(
    (n, c) => n + (c.image?.size ?? c.text.length * 2),
    image?.size ?? text.length * 2,
  );
  if (entries.length >= 50 || size > maxBytes)
    throw new Error("暂存空间不足（50 条或 48 MB），请先移除一些内容。");
  const old = image ? undefined : clips.find((c) => c.text === text);
  replace([
    { text, image, id: String(++clipId), time: Date.now(), pinned: old?.pinned ?? false },
    ...entries,
  ]);
}
function imageUrl(blob: Blob) {
  const url = URL.createObjectURL(blob);
  return { url, release: () => URL.revokeObjectURL(url) };
}
function PreviewImage({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const ref = imageUrl(blob);
    setUrl(ref.url);
    return ref.release;
  }, [blob]);
  return url ? <img src={url} alt="暂存图片" /> : null;
}
async function asPng(blob: Blob) {
  if (blob.type === "image/png") return blob;
  const ref = imageUrl(blob);
  try {
    const img = new Image();
    img.src = ref.url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法读取图片");
    ctx.drawImage(img, 0, 0);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("图片转换失败"))), "image/png"),
    );
  } finally {
    ref.release();
  }
}
async function copy(c: Clip) {
  try {
    if (c.image) {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": asPng(c.image) })]);
    } else await navigator.clipboard.writeText(c.text);
    showToast("已复制");
  } catch {
    showToast(
      c.image ? "无法写入剪贴板，请点开图片后用右键复制。" : "复制失败，请点开文字后手动复制。",
      "error",
    );
  }
}
const supported = (type: string) => /^image\/(png|jpeg|webp|gif|bmp)$/i.test(type);
function Shelf({ toTodo }: { toTodo: (text: string) => void }) {
  const entries = useSyncExternalStore(subscribe, () => clips);
  const [text, setText] = useState("");
  const [stickyText, setStickyText] = useState<string | null>(null);
  const [peek, setPeek] = useState<Clip | null>(null);
  const [clear, setClear] = useState(false);
  const [filter, setFilter] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const rows = entries
    .filter((c) => (c.image ? "图片" : c.text).toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));
  function add(value: string, image?: Blob) {
    try {
      saveClip(value, image);
      setFilter("");
      return true;
    } catch (e) {
      showToast(message(e), "error");
      return false;
    }
  }
  function submit() {
    if (add(text)) setText("");
  }
  async function paste() {
    try {
      if (navigator.clipboard.read) {
        const data = await navigator.clipboard.read();
        for (const item of data) {
          const type = item.types.find(supported);
          if (type) {
            add("", await item.getType(type));
            return;
          }
          if (item.types.includes("text/plain")) {
            const value = await (await item.getType("text/plain")).text();
            if (value.trim()) {
              add(value);
              return;
            }
          }
        }
      } else {
        const value = await navigator.clipboard.readText();
        if (value.trim()) {
          add(value);
          return;
        }
      }
      showToast("剪贴板里没有可暂存的文字或图片");
    } catch {
      input.current?.focus();
      showToast("请在输入框内按 ⌘ V 或 Ctrl V 粘贴", "error");
    }
  }
  return (
    <>
      <div className="lf-line">
        <h2>临时剪贴板</h2>
        <button onClick={() => void paste()} className="primary">
          从剪贴板加入
        </button>
      </div>
      <p className="tool-caption">只保存你主动加入的内容。重载窗口或退出应用后清空，置顶项也不保留。</p>
      <div className="clip-input">
        <textarea
          ref={input}
          rows={2}
          placeholder="输入文字或粘贴链接、截图…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          onPaste={(e) => {
            const file = [...e.clipboardData.files].find((f) => supported(f.type));
            if (file) {
              e.preventDefault();
              add("", file);
            }
          }}
        />
        <button disabled={!text.trim()} onClick={submit}>
          暂存
        </button>
      </div>
      {entries.length > 0 && (
        <div className="clip-bar">
          <input
            type="search"
            placeholder="搜索暂存内容"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <small>{entries.length} / 50</small>
          <button className="quiet" disabled={entries.every((c) => c.pinned)} onClick={() => setClear(true)}>
            清空未置顶
          </button>
        </div>
      )}
      {rows.map((c) => (
        <article key={c.id} className="clip-row">
          <button
            className="quiet clip-pin"
            aria-pressed={c.pinned}
            aria-label={c.pinned ? "取消置顶" : "置顶"}
            onClick={() => replace(entries.map((x) => (x.id === c.id ? { ...x, pinned: !x.pinned } : x)))}
          >
            {c.pinned ? "★" : "☆"}
          </button>
          <button className="clip-preview" onClick={() => setPeek(c)}>
            {c.image ? <PreviewImage blob={c.image} /> : <span>{c.text}</span>}
            <small>
              {new Date(c.time).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })} ·{" "}
              {c.image ? "图片" : /^https?:\/\//i.test(c.text) ? "链接" : "文字"}
            </small>
          </button>
          <div className="clip-actions">
            {!c.image && (
              <>
                <button onClick={() => setStickyText(c.text)}>转便签</button>
                <button onClick={() => toTodo(c.text)}>转待办</button>
              </>
            )}
            <button onClick={() => void copy(c)}>复制</button>
            <button onClick={() => replace(entries.filter((x) => x.id !== c.id))}>移除</button>
          </div>
        </article>
      ))}
      {!rows.length && (
        <p className="lf-empty">{filter ? "没有匹配的内容" : "暂存后可一键复制，或将文字转为便签和待办"}</p>
      )}
      {stickyText !== null && <ChoosePaper body={stickyText} onClose={() => setStickyText(null)} />}
      {peek && (
        <Dialog title="暂存内容" onClose={() => setPeek(null)}>
          <div className="clip-full">{peek.image ? <PreviewImage blob={peek.image} /> : peek.text}</div>
          <div className="actions">
            <button onClick={() => setPeek(null)}>关闭</button>
            <button className="primary" onClick={() => void copy(peek)}>
              复制
            </button>
          </div>
        </Dialog>
      )}
      {clear && (
        <Dialog title="清空未置顶内容？" onClose={() => setClear(false)}>
          <p>这会移除 {entries.filter((c) => !c.pinned).length} 条暂存内容，系统剪贴板不受影响。</p>
          <div className="actions">
            <button onClick={() => setClear(false)}>取消</button>
            <button
              className="danger"
              onClick={() => {
                replace(entries.filter((c) => c.pinned));
                setClear(false);
              }}
            >
              清空
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
function ToolHome({ enter }: { enter: (page: "clips" | "notes") => void }) {
  const count = useSyncExternalStore(subscribe, () => clips.length);
  const [notes, setNotes] = useState(() => allNotes().length);
  const { durationMinutes, adjustDuration, status, remainingSeconds, start, pause, resume, stop } =
    useCountdown();
  useEffect(() => {
    const refresh = () => setNotes(allNotes().length);
    window.addEventListener("storage", refresh);
    window.addEventListener("sticky-changed", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("sticky-changed", refresh);
    };
  }, []);
  const idle = status === "idle";
  const clock = [Math.floor(remainingSeconds / 60), remainingSeconds % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
  return (
    <>
      <h1>工具集</h1>
      <div className="tool-home">
        <button className="tool-tile" onClick={() => enter("clips")}>
          <svg className="tile-art" viewBox="0 0 64 64" aria-hidden>
            <g transform="rotate(-8 32 32)">
              <rect x="11" y="9" width="40" height="49" rx="7" fill="#7096ed" />
              <rect x="16" y="14" width="30" height="38" rx="3" fill="#f6fbff" />
              <rect x="22" y="6" width="18" height="11" rx="4" fill="#385fc3" />
              <path d="M22 26h18M22 33h13M22 40h10" stroke="#97b5ed" strokeWidth="3" strokeLinecap="round" />
            </g>
            <circle cx="48" cy="45" r="11" fill="#416dde" />
            <path d="M43 45l3 3 7-7" stroke="white" strokeWidth="2.5" fill="none" strokeLinecap="round" />
          </svg>
          <strong>临时剪贴板</strong>
          <span>暂存文字、链接和截图</span>
          <footer>
            {count ? count + " 条暂存" : "暂存区为空"}
            <i aria-hidden>→</i>
          </footer>
        </button>
        <button className="tool-tile" onClick={() => enter("notes")}>
          <span className="tile-art tile-paper" aria-hidden />
          <strong>桌面便签</strong>
          <span>把提醒贴在桌面上</span>
          <footer>
            {notes ? notes + " 张便签" : "还没有便签"}
            <i aria-hidden>→</i>
          </footer>
        </button>
        <section className="tool-tile">
          <svg className="tile-art" viewBox="0 0 64 64" aria-hidden>
            <path d="M26 6h12M32 6v9M48 19l5-5" stroke="#36877c" strokeWidth="5" strokeLinecap="round" />
            <circle cx="32" cy="35" r="24" fill="#65b8a8" />
            <circle cx="32" cy="35" r="19" fill="#f4fffa" />
            <path d="M32 18a17 17 0 0 1 17 17H32Z" fill="#ace5ce" />
            <path d="M32 23v12l8 5" stroke="#337f72" strokeWidth="3" fill="none" strokeLinecap="round" />
          </svg>
          <strong>倒计时</strong>
          <span>{idle ? "开始后显示桌面悬浮窗" : status === "running" ? "计时中" : "已暂停"}</span>
          <footer>
            {idle ? (
              <>
                <button
                  aria-label="减少一分钟"
                  disabled={durationMinutes <= 1}
                  onClick={() => adjustDuration(-1)}
                >
                  −
                </button>
                <b>{durationMinutes} 分钟</b>
                <button
                  aria-label="增加一分钟"
                  disabled={durationMinutes >= 180}
                  onClick={() => adjustDuration(1)}
                >
                  ＋
                </button>
              </>
            ) : (
              <>
                <b role="timer">{clock}</b>
                <button onClick={stop}>停止</button>
              </>
            )}
            <button className="primary" onClick={idle ? start : status === "running" ? pause : resume}>
              {idle ? "开始" : status === "running" ? "暂停" : "继续"}
            </button>
          </footer>
        </section>
      </div>
    </>
  );
}

export function DesktopTools() {
  const [page, setPage] = useState<"home" | "clips" | "notes">("home");
  const [todo, setTodo] = useState<{ title: string; notes: string } | null>(null);
  const [busy, setBusy] = useState(false);
  function toTodo(text: string) {
    const title = text.trim().split(/\r?\n/)[0].slice(0, 80);
    setTodo({ title, notes: title === text.trim() ? "" : text });
  }
  return (
    <section className="lf desk-tools">
      {page === "home" ? (
        <ToolHome enter={setPage} />
      ) : (
        <button className="quiet tool-back" onClick={() => setPage("home")}>
          ←　工具集
        </button>
      )}
      <div hidden={page !== "clips"}>
        <Shelf toTodo={toTodo} />
      </div>
      {page === "notes" && <StickyList toTodo={toTodo} />}
      {todo && (
        <Dialog title="转为待办" onClose={() => setTodo(null)}>
          <form
            className="lf-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy || !todo.title.trim()) return;
              setBusy(true);
              try {
                await api.saveItem({ ...emptyDraft(todo.title.trim()), notes: todo.notes });
                window.dispatchEvent(new Event("desk-changed"));
                setTodo(null);
                showToast("已添加到待办");
              } catch (err) {
                showToast(message(err), "error");
              } finally {
                setBusy(false);
              }
            }}
          >
            <Field label="事项">
              <input
                autoFocus
                required
                value={todo.title}
                onChange={(e) => setTodo({ ...todo, title: e.target.value })}
              />
            </Field>
            <Field label="备注">
              <textarea
                rows={4}
                value={todo.notes}
                onChange={(e) => setTodo({ ...todo, notes: e.target.value })}
              />
            </Field>
            <div className="actions">
              <button type="button" onClick={() => setTodo(null)}>
                取消
              </button>
              <button className="primary" disabled={busy || !todo.title.trim()}>
                保存
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}
