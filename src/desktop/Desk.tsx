import { useEffect, useState } from "react";
import { api, message } from "../api";
import type { Item, Project, Subproject, TodayBoard, NoteNode, MorningResult } from "../types";
import { dailyState } from "../types";
import { useCountdown } from "../countdown";
import { emptyDraft } from "../Todos";
import { Dialog, Field, showToast, when } from "../widgets";

type Data = { items: Item[]; subs: Subproject[]; board: TodayBoard };
type Mode = "quick" | "rush" | "pick" | "search" | "add" | null;
type Pause = { id: number; created: string; memo: string };
type Plans = Record<string, { hidden: boolean }>;
const key = (p: Project) => p.id + ":" + p.createdAt;
function read<T>(k: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(k) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}
function write(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    showToast("本机偏好保存失败", "error");
  }
}
const active = (t: Item) => t.status === "open" || t.status === "doing";
const action = (t: Item) => t.kind === "task" || t.kind === "todo";
const changed = () => window.dispatchEvent(new Event("desk-changed"));
const fail = (e: unknown) => showToast(message(e), "error");
function dayOf(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
function due(t: Item, day: string) {
  return [t.dueAt, t.followUpAt].some((v) => v && dayOf(v) <= day);
}
export function priorities(items: Item[], day: string) {
  const rank = (t: Item) =>
    (due(t, day) ? 0 : 8) + (t.important ? 0 : 4) + (t.urgent ? 0 : 2) + (t.status === "doing" ? 0 : 1);
  const time = (t: Item) => Math.min(...[t.dueAt, t.followUpAt].map((x) => (x ? Date.parse(x) : Infinity)));
  return items
    .filter((t) => active(t) && action(t))
    .sort((a, b) => rank(a) - rank(b) || time(a) - time(b) || a.id - b.id);
}
function FocusButton() {
  const { status, start, pause, resume, durationMinutes, remainingSeconds } = useCountdown();
  if (status === "running")
    return (
      <button onClick={pause}>
        暂停 · {Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, "0")}
      </button>
    );
  if (status === "paused") return <button onClick={resume}>继续计时</button>;
  return <button onClick={start}>专注 {durationMinutes} 分钟</button>;
}

export function useDesk(
  revision: number,
  projects: Project[],
  navigate: {
    today: () => void;
    waiting: (id: number | null) => void;
    todo: (id: number) => void;
    project: (id: number, sub?: number | null) => void;
    note: (id: number) => void;

    create: () => void;
  },
) {
  const [data, setData] = useState<Data>();
  const [mode, setMode] = useState<Mode>(null);
  const [query, setQuery] = useState("");
  const [notes, setNotes] = useState<NoteNode[]>([]);
  const [morning, setMorning] = useState<MorningResult>();
  const [replace, setReplace] = useState<{ next: Item; last: Item } | null>(null);
  const [planned, setPlanned] = useState(() =>
    read<{ day: string; ids: number[] }>("lf.day", { day: "", ids: [] }),
  );
  const [scheduleDays, setScheduleDays] = useState(() => read<Record<string, string>>("lf.schedule", {}));
  const [busy, setBusy] = useState(false);
  const [plans, setPlans] = useState(() => read<Plans>("lf.plans", {}));
  const [stack, setStack] = useState(() => read<Pause[]>("lf.pauses", []));
  const [target, setTarget] = useState<number | null>(null);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    let valid = true;
    Promise.all([api.listItems(null), api.today(), api.listSubprojects(null)])
      .then(([items, board, subs]) => {
        if (valid) {
          setData({ items, board, subs });
          setLoadError("");
        }
      })
      .catch((e) => {
        if (valid) setLoadError(message(e));
      });
    return () => {
      valid = false;
    };
  }, [revision]);
  useEffect(() => {
    let day = dayOf(new Date().toISOString());
    function check() {
      const next = dayOf(new Date().toISOString());
      if (next !== day) {
        day = next;
        changed();
      }
    }
    const timer = setInterval(check, 30000);
    window.addEventListener("focus", check);
    function shortcut(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector('[role="dialog"]')
      ) {
        e.preventDefault();
        setTarget(null);
        setMode("quick");
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("keydown", shortcut);
    };
  }, []);
  useEffect(() => {
    if (mode !== "search") return;
    let valid = true;
    api
      .listNotes()
      .then((n) => {
        if (valid) setNotes(n);
      })
      .catch(fail);
    return () => {
      valid = false;
    };
  }, [mode]);
  const { items = [], board, subs = [] } = data ?? {};
  const day = board?.day ?? "";
  const pausedSubs = new Set(subs.filter((x) => x.status === "paused").map((x) => x.id));
  const eligible = items.filter(
    (t) => t.kind !== "task" || !t.subprojectId || !pausedSubs.has(t.subprojectId),
  );
  const ordered = priorities(eligible, day);
  const scheduleKey = (t: Item) => t.id + ":" + t.createdAt;
  function schedule(t: Item, date: string) {
    const next: Record<string, string> = {};
    for (const [k, v] of Object.entries(scheduleDays)) if (v >= day) next[k] = v;
    if (date) next[scheduleKey(t)] = date;
    else delete next[scheduleKey(t)];
    if (planned.ids.includes(t.id)) {
      const remaining = { ...planned, ids: planned.ids.filter((id) => id !== t.id) };
      setPlanned(remaining);
      write("lf.day", remaining);
    }
    write("lf.schedule", next);
    setScheduleDays(next);
  }
  const scheduled = (t: Item) =>
    (planned.day === day && planned.ids.includes(t.id)) || scheduleDays[scheduleKey(t)] === day;
  const waiting = items.filter((t) => t.kind === "waiting" && active(t));
  const paused = stack.flatMap((p) => {
    const item = ordered.find((t) => t.id === p.id && t.createdAt === p.created);
    return item ? [{ item, memo: p.memo }] : [];
  });
  const slots = board?.slots.filter((t) => ordered.some((x) => x.id === t.id)) ?? [];
  useEffect(() => {
    if (!data || !stack.length) return;
    const next = stack.filter(
      (p) =>
        // A just-created interruption may not be present until the next refresh.
        !data.items.some((t) => t.id === p.id && t.createdAt === p.created && (!active(t) || !action(t))),
    );
    if (next.length !== stack.length) {
      setStack(next);
      write("lf.pauses", next);
    }
  }, [data, stack]);
  const focus =
    paused[0]?.item ??
    slots[0] ??
    ordered.find((t) => due(t, day)) ??
    ordered.find(scheduled) ??
    ordered.find((t) => board?.suggestions.some((s) => s.item.id === t.id)) ??
    ordered.find(
      (t) =>
        t.important ||
        t.urgent ||
        t.status === "doing" ||
        (!t.dueAt && !t.followUpAt && !(scheduleDays[scheduleKey(t)] > day)),
    );
  const visible = projects.filter((p) => p.status !== "archived");
  function togglePin(p: Project) {
    const id = key(p);
    const next = { ...plans, [id]: { ...plans[id], hidden: !plans[id]?.hidden } };
    setPlans(next);
    write("lf.plans", next);
  }
  function pause(next: Pause[]) {
    setStack(next);
    write("lf.pauses", next);
  }
  function open(m: Mode, id: number | null = null) {
    setTarget(id);
    setQuery("");
    setMorning(undefined);
    setMode(m);
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      changed();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  function select(t: Item, confirmed?: number) {
    void run(async () => {
      const current = (await api.today()).slots.filter((x) => active(x) && x.id !== t.id);
      if (current.length >= 3 && current[2].id !== confirmed) {
        setReplace({ next: t, last: current[2] });
        return;
      }
      await api.setToday([t.id, ...current.slice(0, 2).map((x) => x.id)]);
      pause([]);
      setReplace(null);
      open(null);
      navigate.today();
    });
  }
  function visit(t: Item) {
    open(null);
    if (t.kind === "waiting") navigate.waiting(t.projectId);
    else if (t.kind === "todo") navigate.todo(t.id);
    else if (t.projectId != null) navigate.project(t.projectId, t.subprojectId);
  }
  function complete(t: Item) {
    void run(async () => {
      await api.completeItem(t.id);
      const next = stack.filter((x) => x.id !== t.id);
      if (stack.length) pause(next);
      showToast(
        paused[0]?.item.id === t.id && paused[1] ? "已完成，继续「" + paused[1].item.title + "」" : "已完成",
      );
    });
  }
  function row(t: Item, picking = false) {
    const wait = t.kind === "waiting";
    return (
      <div className="lf-row" key={t.id}>
        {!picking && (
          <button
            className="lf-check"
            disabled={busy}
            aria-label={"完成 " + t.title}
            onClick={() => complete(t)}
          />
        )}
        <button className="lf-text" onClick={() => (picking ? select(t) : visit(t))}>
          {t.title}
          <small>
            {[t.projectName, t.subprojectName, wait ? t.waitingOn : null].filter(Boolean).join(" · ")}
          </small>
        </button>
        <small>{t.dueAt || t.followUpAt ? when(t.dueAt || t.followUpAt) : t.quadrant}</small>
        {wait ? (
          <button
            className="quiet"
            onClick={() =>
              void run(async () => {
                await api.bumpFollowUp(t.id, 1);
              })
            }
          >
            明天跟进
          </button>
        ) : (
          <button className="quiet" disabled={busy} aria-label="设为今日重点" onClick={() => select(t)}>
            {picking ? "设为重点" : focus?.id === t.id ? "★" : "☆"}
          </button>
        )}
      </div>
    );
  }
  function section(name: string, rows: Item[]) {
    return rows.length ? (
      <>
        <h2>{name}</h2>
        {rows.map((t) => row(t))}
      </>
    ) : null;
  }
  function today() {
    if (!board) return loadError ? <button onClick={changed}>重试</button> : <p>正在读取今天的安排…</p>;
    const rest = ordered.filter(
      (t) =>
        t.id !== focus?.id &&
        !paused.some((p) => p.item.id === t.id) &&
        (slots.some((x) => x.id === t.id) || scheduled(t) || due(t, day) || t.urgent),
    );
    const done = items.filter((t) => t.status === "done" && dayOf(t.completedAt) === day);
    return (
      <div className="lf">
        <div className="lf-line">
          <h1>
            今天{" "}
            <small>
              {new Date().toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" })}
            </small>
          </h1>
          <button onClick={() => open("rush")}>
            <svg
              viewBox="0 0 24 24"
              width="16"
              height="16"
              style={{ verticalAlign: "middle" }}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <path d="M14 2 4 14h7l-1 8 10-13h-7z" />
            </svg>{" "}
            临时插单
          </button>
        </div>
        <div className="lf-hero">
          <b>{paused.length > 1 ? "临时插单" : paused.length || slots.length ? "今日重点" : "建议先做"}</b>
          {focus?.projectId && (
            <button className="quiet" onClick={() => navigate.project(focus.projectId!, focus.subprojectId)}>
              {focus.projectName} ↗
            </button>
          )}
          <h2>{focus?.title ?? "今天想解决什么？"}</h2>
          {focus && (
            <p>
              {focus.important ? "重要　" : ""}
              {focus.dueAt
                ? when(focus.dueAt) + " 截止　"
                : focus.followUpAt
                  ? when(focus.followUpAt) + " 提醒　"
                  : ""}
              {paused[0]?.memo ||
                focus.notes ||
                board.suggestions.find((x) => x.item.id === focus.id)?.reason}
            </p>
          )}
          <div className="actions">
            {focus && (
              <>
                <button className="primary" disabled={busy} onClick={() => complete(focus)}>
                  ✓　完成
                </button>
                <FocusButton />
                <button className="quiet" onClick={() => visit(focus)}>
                  详情
                </button>
              </>
            )}
            <button onClick={() => open("pick")}>{focus ? "换一件" : "从待办挑选"}</button>
          </div>
        </div>
        {paused.length > 1 && (
          <>
            <h2>稍后接着做</h2>
            {paused.slice(1).map(({ item, memo }) => (
              <div key={item.id}>
                {row(item)}
                {memo && <small>{memo}</small>}
              </div>
            ))}
          </>
        )}
        <div className="lf-line">
          <h2>今天还要做</h2>
          <button className="quiet" onClick={() => open("add")}>
            ＋ 添加
          </button>
        </div>
        {rest.length ? rest.map((t) => row(t)) : <small>没有其他紧急或到期事项</small>}
        {section(
          "等待跟进",
          waiting.filter((t) => !t.followUpAt || due(t, day)),
        )}
        {!!board.dailies.length && (
          <>
            <h2>日常</h2>
            {board.dailies.map(({ item, state }) => (
              <div className="lf-row" key={item.id}>
                <button className="lf-text" onClick={() => visit(item)}>
                  {item.title}
                </button>
                <small>
                  {item.windowStart}　{dailyState[state] ?? state}
                </small>
                {state !== "done" && (
                  <button disabled={busy} onClick={() => complete(item)}>
                    做完了
                  </button>
                )}
              </div>
            ))}
          </>
        )}
        <details>
          <summary>今天已完成　{done.length}</summary>
          {done.map((t) => (
            <p key={t.id}>✓　{t.title}</p>
          ))}
        </details>
      </div>
    );
  }
  function overview() {
    return (
      <div className="lf lf-project-index">
        <div className="lf-line">
          <h1>项目</h1>
          <button className="primary" onClick={navigate.create}>
            ＋ 新项目
          </button>
        </div>
        {visible.map((p) => {
          const count = subs.filter(
            (x) => x.projectId === p.id && x.status !== "done" && x.progress !== "done",
          ).length;
          const pinned = !plans[key(p)]?.hidden;
          return (
            <div key={p.id} className="lf-folder">
              <button className="lf-grid" onClick={() => navigate.project(p.id)}>
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                >
                  <path d="M2 5h8l2 3h10v12H2zM2 10h20" />
                </svg>
                <span>{p.name}</span>
                <small>{count ? count + " 项未完成" : ""}</small>
              </button>
              <button
                className="quiet"
                title={pinned ? "从常用项目移除" : "加入常用项目"}
                aria-pressed={pinned}
                onClick={() => togglePin(p)}
              >
                {pinned ? "★" : "☆"}
              </button>
            </div>
          );
        })}
        {!visible.length && <p className="lf-empty">还没有项目</p>}
      </div>
    );
  }
  function dialogs() {
    if (replace)
      return (
        <Dialog title="今日三件已满" onClose={() => setReplace(null)}>
          <p>
            把「{replace.next.title}」设为重点，会将「{replace.last.title}」移出今日三件。原任务仍然保留。
          </p>
          <div className="actions">
            <button onClick={() => setReplace(null)}>取消</button>
            <button className="primary" disabled={busy} onClick={() => select(replace.next, replace.last.id)}>
              确认替换
            </button>
          </div>
        </Dialog>
      );
    if (!mode) return null;
    const close = () => {
      if (!busy) open(null);
    };
    if (mode === "search" || mode === "pick") {
      const search = mode === "search";
      const matches = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
      return (
        <Dialog title={search ? "搜索" : "选择今日重点"} onClose={close}>
          <input
            autoFocus
            value={query}
            placeholder={search ? "项目、任务、待办或笔记" : "搜索待办或任务"}
            onChange={(e) => setQuery(e.target.value)}
          />
          {!search && (
            <div>
              <button
                className="quiet"
                disabled={busy}
                onClick={() => void run(async () => setMorning(await api.morning()))}
              >
                {busy ? "处理中…" : "生成今日建议"}
              </button>
              {morning && <small>{morning.note}</small>}
              {morning?.picks.map((pick) => {
                const item = ordered.find((t) => t.id === pick.id);
                return (
                  item && (
                    <button className="quiet" key={pick.id} onClick={() => select(item)}>
                      {item.title} · {pick.reason}
                    </button>
                  )
                );
              })}
              {!!slots.length && (
                <details>
                  <summary>管理今日三件</summary>
                  {slots.map((t) => (
                    <div className="lf-row" key={t.id}>
                      {t.title}
                      <button
                        className="quiet"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const latest = await api.today();
                            await api.setToday(latest.slots.filter((x) => x.id !== t.id).map((x) => x.id));
                          })
                        }
                      >
                        移出
                      </button>
                    </div>
                  ))}
                </details>
              )}
            </div>
          )}
          <div className="lf-results">
            {search &&
              visible
                .filter((p) => matches(p.name))
                .map((p) => (
                  <button
                    key={p.id}
                    onClick={() => {
                      close();
                      navigate.project(p.id);
                    }}
                  >
                    项目　{p.name}
                  </button>
                ))}
            {search &&
              subs
                .filter((x) => matches(x.name))
                .map((x) => (
                  <button
                    key={x.id}
                    onClick={() => {
                      close();
                      navigate.project(x.projectId, x.id);
                    }}
                  >
                    子任务　{x.name}
                  </button>
                ))}
            {(search ? items.filter((t) => action(t) || t.kind === "waiting") : ordered)
              .filter((t) => matches(t.title + " " + t.notes))
              .map((t) =>
                search ? (
                  <button key={t.id} onClick={() => visit(t)}>
                    {t.status === "done" ? "✓ " : ""}
                    {t.title}　{t.projectName}
                  </button>
                ) : (
                  row(t, true)
                ),
              )}
            {search &&
              notes
                .filter((n) => n.kind === "note" && matches(n.title + " " + n.body))
                .map((n) => (
                  <button
                    key={n.id}
                    onClick={() => {
                      close();
                      navigate.note(n.id);
                    }}
                  >
                    笔记　{n.title}
                  </button>
                ))}
          </div>
        </Dialog>
      );
    }
    const rush = mode === "rush";
    return (
      <Dialog title={rush ? "临时插单" : mode === "add" ? "添加今日待办" : "快速记录"} onClose={close}>
        <form
          className="lf-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const name = String(f.get("title")).trim();
            if (!name) return;
            void run(async () => {
              const draft = emptyDraft(name);
              draft.projectId = Number(f.get("project")) || null;
              draft.notes = String(f.get("notes"));
              const dt = String(f.get("time"));
              draft.dueAt = dt || null;
              const item = await api.saveItem(draft);
              if (mode === "add") schedule(item, day);
              if (rush) {
                const entry = (t: Item, memo: string) => ({ id: t.id, created: t.createdAt, memo });
                pause([
                  entry(item, ""),
                  ...(focus ? [entry(focus, String(f.get("pause") || ""))] : []),
                  ...paused.slice(1).map((x) => entry(x.item, x.memo)),
                ]);
              }
              open(null);
              if (rush) navigate.today();
              else showToast("已保存待办");
            });
          }}
        >
          <Field label="事项">
            <input required autoFocus name="title" placeholder="需要做什么？" />
          </Field>
          {rush && focus && (
            <Field label={"「" + focus.title + "」停在哪里？"}>
              <input name="pause" defaultValue={paused[0]?.memo} placeholder="完成插单后自动回来" />
            </Field>
          )}
          <Field label="关联项目">
            <select name="project" defaultValue={target ?? ""}>
              <option value="">不关联</option>
              {visible.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="截止时间">
            <input type="datetime-local" name="time" />
          </Field>
          <Field label="备注">
            <textarea name="notes" />
          </Field>
          <button disabled={busy} className="primary">
            {rush ? "先处理这件" : "保存"}
          </button>
        </form>
      </Dialog>
    );
  }
  return {
    open,
    select,
    today,
    overview,
    dialogs,
    loadError,
    todoPlan: {
      revision,
      showToday: navigate.today,
      arranged: (t: Item) =>
        scheduled(t) ? day : scheduleDays[scheduleKey(t)] >= day ? scheduleDays[scheduleKey(t)] : "",
      waiting,
      selected: paused[0]?.item.id ?? slots[0]?.id,
      dayFor: (t: Item) =>
        scheduled(t) || slots.some((x) => x.id === t.id) || paused.some((x) => x.item.id === t.id)
          ? day
          : scheduleDays[scheduleKey(t)] >= day
            ? scheduleDays[scheduleKey(t)]
            : "",
      schedule,
    },
    pinned: visible.filter((p) => !plans[key(p)]?.hidden),
    count: ordered.filter((t) => t.kind === "todo").length,
  };
}
