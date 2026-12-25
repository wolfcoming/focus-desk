import { discard } from "./recycle";
import { ProjectBlocked } from "../ProjectBlocked";
import { useState } from "react";
import { api, message } from "../api";
import type { Item, Project, Subproject, ItemDraft } from "../types";
import { Dialog, Field, ErrorText, when, showToast } from "../widgets";

export type TodoPlan = {
  showToday: () => void;
  arranged: (item: Item) => string;
  waitingId?: number | null;
  revision: number;
  waiting: Item[];
  selected?: number;
  starred: number[];
  start: (item:Item)=>void;
  deferred: (item:Item)=>boolean;
  dayFor: (item: Item) => string;
  schedule: (item: Item, day: string) => void;
};
const filters = ["全部", "今天", "明天", "稍后", "等待", "已完成"] as const;
export type Filter = (typeof filters)[number];
function localDay(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
function earliest(item: Item) {
  return [item.dueAt, item.followUpAt]
    .filter((d): d is string => !!d)
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
}
function scheduleLabel(item: Item, today: string, tomorrow: string, plan: TodoPlan) {
  if(plan.deferred(item)) return plan.dayFor(item)===tomorrow?"明天":"稍后";
  const dates = [
    plan.dayFor(item),
    item.dueAt && localDay(new Date(item.dueAt)),
    item.followUpAt && localDay(new Date(item.followUpAt)),
  ]
    .filter(Boolean)
    .sort();
  const first = dates[0];
  return first && first <= today ? "今天" : first === tomorrow ? "明天" : "稍后";
}
export function TodoList({
  filter,
  setFilter,
  todos,
  projects,
  subs,
  plan,
  focus,
  open,
  project,
  link,
  draft,
}: {
  filter: Filter;
  setFilter: (f: Filter) => void;
  todos: Item[];
  projects: Project[];
  subs: Subproject[];
  plan: TodoPlan;
  focus: (item: Item) => void;
  open: (item: Item) => void;
  project: (id: number) => void;
  link: (item: Item) => void;
  draft: (title: string) => ItemDraft;
}) {
  const [waitingProject, setWaitingProject] = useState<number | null>(plan.waitingId ?? null);
  const [creating, setCreating] = useState(false);
  const [parent, setParent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const now = new Date(),
    next = new Date();
  next.setDate(now.getDate() + 1);
  const today = localDay(now),
    tomorrow = localDay(next);
  const bucket = (item: Item) => scheduleLabel(item, today, tomorrow, plan);
  const rows = [...todos, ...plan.waiting]
    .filter((item) => {
      if (item.status === "done") return filter === "已完成";
      if (filter === "全部") return true;
      if (item.kind === "waiting") return filter === "等待";
      return bucket(item) === filter;
    })
    .sort((a, b) => {
      if (filter === "已完成") return (b.completedAt ?? "").localeCompare(a.completedAt ?? "") || b.id - a.id;
      const rank = (t: Item) =>
        t.id === plan.selected ? 0 : t.kind === "waiting" ? 4 : filters.indexOf(bucket(t));
      return (
        rank(a) - rank(b) ||
        (Date.parse(earliest(a) || "") || Infinity) - (Date.parse(earliest(b) || "") || Infinity) ||
        b.id - a.id
      );
    });
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      window.dispatchEvent(new Event("desk-changed"));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  function close() {
    if (!busy) {
      setCreating(false);
      setError("");
    }
  }
  function renderRow(item: Item) {
    const done = item.status === "done",
      waiting = item.kind === "waiting",
      selected = plan.starred.includes(item.id);
    const name = [item.projectName, item.subprojectName].filter(Boolean).join(" · ") || "个人";
    const date = earliest(item);
    const time = date ? new Date(date) : null;
    const label =
      time && localDay(time) === today
        ? "今天 " + time.toTimeString().slice(0, 5)
        : time && localDay(time) === tomorrow
          ? "明天 " + time.toTimeString().slice(0, 5)
          : when(date || null);
    return (
      <article key={item.id} className={"lf-row lf-task" + (done ? " is-done" : "")}>
        <button
          className="lf-check"
          type="button"
          disabled={busy}
          aria-label={(waiting ? "结束等待 " : done ? "重新打开 " : "完成 ") + item.title}
          onClick={() =>
            void run(async () => {
              if (waiting) await api.completeItem(item.id);
              else await api.setTodoDone(item.id, !done);
            })
          }
        >
          {done ? "✓" : ""}
        </button>
        <div className="lf-task-copy">
          <button
            className="lf-task-title"
            onClick={() => {
              if (!waiting) return open(item);
              setFilter("等待");
              setWaitingProject(item.projectId);
            }}
          >
            {item.title}
          </button>
          <div className="lf-task-meta">
            {item.projectId != null ? (
              <button onClick={() => project(item.projectId!)}>
                <i
                  className="lf-dot"
                  style={{ background: ["#6285dd", "#e59a55", "#36a58b", "#ae83cc"][item.projectId % 4] }}
                />
                {name}
              </button>
            ) : (
              <span>{name}</span>
            )}
            {waiting && <span className="lf-wait">等待 · {item.waitingOn || "反馈"}</span>}
            {!waiting && item.dueAt && item.followUpAt && (
              <span>
                {date === item.dueAt ? "提醒 " + when(item.followUpAt) : "截止 " + when(item.dueAt)}
              </span>
            )}
          </div>
        </div>
        <div className="lf-task-extra">
          {!done && !waiting && <button title="现在处理" aria-label={"开始处理 "+item.title} onClick={()=>plan.start(item)}>▷</button>}
          {!done && !waiting && item.projectId == null && <button onClick={() => link(item)}>关联</button>}
          {!waiting && (
            <button
              aria-label={"丢掉 " + item.title}
              title="丢掉这条待办"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await discard(item);
                })
              }
            >
              <svg
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
              >
                <path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6m4-6v6" />
              </svg>
            </button>
          )}
        </div>
        <small className={!done && time && time < now ? "lf-late" : ""}>
          {done
            ? item.completedAt
              ? when(item.completedAt)
              : "已完成"
            : date
              ? (waiting ? "跟进 " : date === item.followUpAt ? "提醒 " : "") + label
              : waiting
                ? "待跟进"
                : bucket(item)}
        </small>
        {!done &&
          (waiting ? (
            <button
              className="quiet lf-reply"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.completeItem(item.id);
                  showToast("已结束等待");
                })
              }
            >
              已回复
            </button>
          ) : (
            <div className="todo-row-actions">
              <button
                type="button"
                className="quiet lf-star"
                title={selected ? "查看今日重点" : "设为今日重点"}
                aria-label="设为今日重点"
                onClick={() => (selected ? plan.showToday() : focus(item))}
              >
                {selected ? (
                  <span>★ 重点</span>
                ) : (
                  <svg
                    viewBox="0 0 24 24"
                    width="17"
                    height="17"
                    stroke="currentColor"
                    strokeLinejoin="round"
                    strokeWidth="1.6"
                    fill="none"
                  >
                    <path d="M12 2l3 6.6 7 1-5.2 5 1.3 7-6.1-3.4-6.1 3.4 1.3-7-5.2-5 7-1z" />
                  </svg>
                )}
              </button>
            </div>
          ))}
      </article>
    );
  }
  return (
    <div className="lf lf-tasks">
      <div className="lf-line">
        <h1>待办</h1>
        <button
          className="primary"
          onClick={() => {
            setParent("");
            setError("");
            setCreating(true);
          }}
        >
          ＋ 新待办
        </button>
      </div>
      <div className="lf-filters" role="group" aria-label="筛选待办">
        {filters.map((f) => (
          <button
            key={f}
            aria-pressed={filter === f}
            onClick={() => {
              setWaitingProject(null);
              setFilter(f);
            }}
          >
            {f}
          </button>
        ))}
      </div>
      {!creating && <ErrorText text={error} />}
      {filter === "等待" && projects.length > 0 && (
        <select
          aria-label="按项目管理等待事项"
          style={{ maxWidth: 280, marginBlock: 12 }}
          value={waitingProject ?? ""}
          onChange={(e) => setWaitingProject(Number(e.target.value) || null)}
        >
          <option value="">全部等待 · 选择项目管理</option>
          {projects.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
      {filter === "等待" && waitingProject ? (
        <ProjectBlocked key={waitingProject} projectId={waitingProject} revision={plan.revision} />
      ) : rows.length ? (
        rows.map(renderRow)
      ) : (
        <p className="lf-empty">
          {filter === "已完成" ? "还没有完成记录" : filter === "等待" ? "没有等待反馈的事项" : "暂无待办"}
        </p>
      )}
      {creating && (
        <Dialog title="新待办" onClose={close}>
          <form
            className="lf-form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const title = String(f.get("title")).trim();
              if (!title) {
                setError("请填写待办标题");
                return;
              }
              void run(async () => {
                const item = await api.saveItem({
                  ...draft(title),
                  projectId: Number(parent) || null,
                  subprojectId: Number(f.get("sub")) || null,
                  notes: String(f.get("notes")),
                  dueAt: String(f.get("due")) || null,
                  followUpAt: String(f.get("remind")) || null,
                });
                const day = String(f.get("day"));
                if (day) plan.schedule(item, day);
                setCreating(false);
                setFilter("全部");
                showToast("已添加待办");
              });
            }}
          >
            <Field label="事项">
              <input name="title" required autoFocus aria-label="待办标题" placeholder="需要做什么？" />
            </Field>
            <Field label="安排">
              <select name="day" defaultValue={filter === "今天" ? today : filter === "明天" ? tomorrow : ""}>
                <option value="">稍后</option>
                <option value={today}>今天</option>
                <option value={tomorrow}>明天</option>
              </select>
            </Field>
            <Field label="关联项目">
              <select value={parent} onChange={(e) => setParent(e.target.value)}>
                <option value="">个人 · 不关联</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            {parent && (
              <Field label="子任务">
                <select key={parent} name="sub">
                  <option value="">整个项目</option>
                  {subs
                    .filter((x) => x.projectId === Number(parent) && x.status !== "done")
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
              </Field>
            )}
            <Field label="截止时间（可选）">
              <input name="due" type="datetime-local" />
            </Field>
            <Field label="提醒时间（可选）">
              <input name="remind" type="datetime-local" />
            </Field>
            <Field label="备注">
              <textarea name="notes" rows={2} />
            </Field>
            <ErrorText text={error} />
            <div className="actions">
              <button type="button" onClick={close}>
                取消
              </button>
              <button className="primary" disabled={busy}>
                保存
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
