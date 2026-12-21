import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { api, message } from "../api";
import { emptyDraft } from "../Todos";
import { Dialog, Field, showToast } from "../widgets";
import { ChoosePaper, StickyList } from "./Sticky";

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
export function DesktopTools({ timer }: { timer: ReactNode }) {
  const [tab, setTab] = useState(0);
  const [todo, setTodo] = useState<{ title: string; notes: string } | null>(null);
  const [busy, setBusy] = useState(false);
  function toTodo(text: string) {
    const title = text.trim().split(/\r?\n/)[0].slice(0, 80);
    setTodo({ title, notes: title === text.trim() ? "" : text });
  }
  return (
    <section className="lf desk-tools">
      <h1>工具集</h1>
      <div className="lf-tabs" role="group" aria-label="工具">
        {["临时剪贴板", "桌面便签", "倒计时"].map((s, i) => (
          <button key={s} aria-pressed={i === tab} onClick={() => setTab(i)}>
            {s}
          </button>
        ))}
      </div>
      <div hidden={tab !== 0}>
        <Shelf toTodo={toTodo} />
      </div>
      {tab === 1 && <StickyList toTodo={toTodo} />}
      {tab === 2 && timer}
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
