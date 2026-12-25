import { useState } from "react";
import { api, message } from "../api";
import { Dialog, Field, showToast } from "../widgets";
import { emptyDraft } from "../Todos";
import type { Item, Project, Subproject, WorkLog } from "../types";
import { newSticky, paper } from "./Sticky";

export function activity(items: Item[], logs: WorkLog[], subs: Subproject[]) {
  const byId = new Map(subs.map((s) => [s.id, s]));
  return [
    ...items
      .filter((t) => t.status === "done" && t.completedAt)
      .map((t) => ({
        at: t.completedAt!,
        body: "完成 " + t.title,
        project: t.projectId,
        sub: t.subprojectId,
        name:
          t.subprojectName || (t.subprojectId && byId.get(t.subprojectId)?.name) || t.projectName || "个人",
      })),
    ...logs.map((l) => {
      const s = byId.get(l.subprojectId);
      return {
        at: l.createdAt,
        body: l.body || "进度更新",
        project: s?.projectId,
        sub: l.subprojectId,
        name: s?.name || "项目进展",
      };
    }),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
export type Entry = { id: number; text: string; removed?: boolean; archived?: boolean };
export function parseEntry(text: string) {
  const match = text.match(/(今天|明天)\s*(上午|下午|晚上)?\s*(\d{1,2})(?:[:：](\d\d)|点(半)?)/);
  if (!match) return { title: text, time: "" };
  const h = Number(match[3]),
    m = Number(match[4] ?? (match[5] ? 30 : 0));
  if (h > 23 || m > 59) return { title: text, time: "" };
  const d = new Date();
  d.setDate(d.getDate() + Number(match[1] === "明天"));
  d.setHours(h + (h < 12 && ["下午", "晚上"].includes(match[2]) ? 12 : 0), m, 0, 0);
  return {
    title: text.replace(match[0], "").trim() || text,
    time: new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16),
  };
}
type CaptureProps = {
  entry?: Entry;
  projects: Project[];
  subs: Subproject[];
  close: () => void;
  update: (entries: Entry) => void;
  initial: string;
};
export function Capture({ entry, projects, subs, close, update, initial }: CaptureProps) {
  const [kind, setKind] = useState(initial);
  const [text, setText] = useState(entry?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [color, setColor] = useState(0);
  const parsed = parseEntry(text);
  async function save(f: FormData) {
    if (busy || !(kind === "待办" ? String(f.get("title")) : text).trim()) return;
    setBusy(true);
    setError("");
    try {
      const value = text.trim();
      const ref = String(f.get("ref") || "");
      const sub = subs.find((s) => "s" + s.id === ref);
      if (kind === "收集箱") update({ id: entry?.id ?? Date.now(), text: value });
      else {
        if (kind === "待办") {
          const entered = parseEntry(String(f.get("title")).trim() || value);
          const draft = emptyDraft(entered.title);
          draft.dueAt = String(f.get("time") || "") || entered.time || null;
          draft.notes = String(f.get("notes") || "");
          draft.projectId = sub?.projectId ?? (Number(ref) || null);
          draft.subprojectId = sub?.id ?? null;
          await api.saveItem(draft);
        } else if (kind === "笔记") {
          const title = value.split("\n")[0].slice(0, 60);
          const note = await api.createNote("note", null, title);
          if (title !== value)
            await api.saveNote(
              note.id,
              title,
              value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>"),
            );
        } else if (kind === "桌面便签") {
          await newSticky(value, color);
        } else if (kind === "项目资料") {
          if (!sub) throw Error("请选择子任务");
          const latest = (await api.listSubprojects(sub.projectId)).find((x) => x.id === sub.id);
          if (!latest) throw Error("子任务已不存在");
          if (!latest.modules.includes("notes"))
            await api.setSubprojectModules(sub.id, [...latest.modules, "notes"]);
          await api.setSubprojectNotes(sub.id, [latest.notes, value].filter(Boolean).join("\n"));
        }
        if (entry) update({ ...entry, archived: true });
      }
      window.dispatchEvent(new Event("desk-changed"));
      close();
      showToast("已保存到" + kind);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={entry ? "整理记录" : "快速记录"}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <form
        className="lf-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save(new FormData(e.currentTarget));
        }}
      >
        <Field label="保存到">
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {["收集箱", "待办", "笔记", "桌面便签", "项目资料"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </Field>
        {kind === "待办" ? (
          <>
            <Field label="事项">
              <input
                name="title"
                required
                autoFocus
                defaultValue={parsed.title}
                onChange={(e) => setText(e.target.value)}
              />
            </Field>
            <Field label="截止时间">
              <input name="time" type="datetime-local" defaultValue={parseEntry(entry?.text ?? text).time} />
            </Field>
            <Field label="备注">
              <textarea name="notes" />
            </Field>
          </>
        ) : (
          <textarea
            required
            autoFocus
            placeholder="随手记点什么…　Enter 保存，Shift + Enter 换行"
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && kind === "收集箱") {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
        )}
        {(kind === "待办" || kind === "项目资料") && (
          <Field label="关联项目 / 子任务">
            <select name="ref" required={kind === "项目资料"}>
              <option value="">{kind === "待办" ? "不关联" : "选择子任务"}</option>
              {projects.map((p) => (
                <optgroup key={p.id} label={p.name}>
                  {kind === "待办" && <option value={p.id}>{p.name}</option>}
                  {subs
                    .filter((s) => s.projectId === p.id)
                    .map((s) => (
                      <option key={s.id} value={"s" + s.id}>
                        {p.name} / {s.name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </Field>
        )}
        {kind === "桌面便签" && (
          <div className="choose-paper">
            {paper.map((label, i) => (
              <button
                key={i}
                type="button"
                className={"sticky-paper paper-" + i}
                aria-pressed={color === i}
                onClick={() => setColor(i)}
              >
                {color === i ? "✓ " : ""}
                {label}
              </button>
            ))}
          </div>
        )}
        {kind === "收集箱" && <small>保存在本机，稍后可以转为待办、笔记、便签或项目资料。</small>}
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? "保存中…" : "保存"}
        </button>
      </form>
    </Dialog>
  );
}
