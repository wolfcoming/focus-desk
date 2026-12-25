import { recover, removed, type Removed } from "./recycle";
import { useEffect, useMemo, useState } from "react";
import { api, message } from "../api";
import type { Item, Project, Subproject, TodayBoard, NoteNode, MorningResult } from "../types";
import { dailyState } from "../types";
import { useCountdown } from "../countdown";
import { emptyDraft } from "../Todos";
import { Dialog, Field, showToast, when } from "../widgets";

import { activity, Capture, type Entry } from "./Studio";
import { allNotes, open as openSticky } from "./Sticky";
import type { WorkLog } from "../types";
type Data = { logs: WorkLog[]; items: Item[]; subs: Subproject[]; board: TodayBoard };
type Mode = "goal" | "end" | "generate" | "pause" | "quick" | "rush" | "pick" | "search" | "add" | null;
type Pause = { id: number; created: string; memo: string; parked?: boolean; rush?: boolean };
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
    report: () => void;
    inbox: () => void;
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
    Promise.all([api.listItems(null), api.today(), api.listSubprojects(null), api.listWorkLogs(null)])
      .then(([items, board, subs, logs]) => {
        if (valid) {
          setData({ items, board, subs, logs });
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
        ["k", "p"].includes(e.key.toLowerCase()) &&
        !document.querySelector('[role="dialog"]')
      ) {
        e.preventDefault();
        setTarget(null);
        open(e.key.toLowerCase() === "k" ? "quick" : "search");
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
  const [entries, setEntries] = useState(() => read<Entry[]>("lf.inbox", []));
  const [source, setSource] = useState<Entry>();
  const [destination, setDestination] = useState("收集箱");
  const [goals, setGoals] = useState(() => read<Record<string, string>>("lf.goals", {}));
  const [reports, setReports] = useState(() => read<Record<string, string>>("lf.reports", {}));
  const [reportDay, setReportDay] = useState("");
  const [deferred, setDeferred] = useState(() => read<Record<string, string>>("lf.deferred", {}));
  const goal = goals[day];
  const events = useMemo(() => activity(data?.items ?? [], data?.logs ?? [], data?.subs ?? []), [data]);
  const todayEvents = events.filter((e) => dayOf(e.at) === day);
  const live = entries.filter((x) => !x.removed && !x.archived);
  function updateEntry(x: Entry) {
    const next = [x, ...entries.filter((y) => y.id !== x.id)];
    localStorage.setItem("lf.inbox", JSON.stringify(next));
    setEntries(next);
  }
  function organize(x: Entry, dest = "收集箱") {
    open("quick");
    setSource(x);
    setDestination(dest);
  }
  function entryRow(x: Entry) {
    return (
      <div className="lf-row" key={x.id}>
        <button className="lf-text" onClick={() => organize(x)}>
          {x.text}
          <small>{when(new Date(x.id).toISOString())}</small>
        </button>
        {!x.archived && (
          <>
            <button className="quiet" onClick={() => organize(x, "待办")}>
              转为待办
            </button>
            <button onClick={() => organize(x, "笔记")}>整理</button>
          </>
        )}
        <button className="quiet" onClick={() => updateEntry({ ...x, archived: !x.archived })}>
          {x.archived ? "恢复" : "归档"}
        </button>
        <button className="quiet" onClick={() => updateEntry({ ...x, removed: true })}>
          删除
        </button>
      </div>
    );
  }
  function inbox() {
    return (
      <div className="lf">
        <div className="lf-line">
          <h1>收集箱</h1>
          <button className="primary" onClick={() => open("quick")}>
            ＋ 快速记录
          </button>
        </div>
        <p className="studio-hint">先记下来，有空再整理。收集箱仅保存在本机。</p>
        {live.map(entryRow)}
        {!live.length && <p className="lf-empty">暂无待整理的记录</p>}
        <details>
          <summary>已归档 · 转换后的原文</summary>
          {entries.filter((x) => x.archived && !x.removed).map(entryRow)}
        </details>
      </div>
    );
  }
  const [purge, setPurge] = useState<Removed | Entry>();
  function localSettings() {
    const trash = removed();
    return (
      <section className="lf block-local">
        <h2>本机工作台</h2>
        <p className="studio-hint">收集箱、今日目标、工作安排和日报草稿只保存在此设备。</p>
        <button
          onClick={() => {
            const a = document.createElement("a");
            a.download = "拾序-" + day + ".json";
            a.href = URL.createObjectURL(
              new Blob(
                [JSON.stringify({ entries, goals, reports, scheduleDays, stack, deferred }, null, 2)],
                { type: "application/json" },
              ),
            );
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          }}
        >
          导出工作台数据
        </button>
        <h2>本机回收站</h2>
        <small>恢复时会新建待办或笔记，保留原内容。项目、子任务和笔记文件夹的删除不在此范围内。</small>
        {trash.map((x) => (
          <div className="lf-row" key={x.key}>
            <span className="lf-text">
              {x.kind === "sticky"
                ? "便签 · " + x.item.body
                : (x.kind === "todo" ? "待办" : "笔记") + " · " + x.item.title}
            </span>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await recover(x);
                  showToast("已恢复");
                })
              }
            >
              恢复
            </button>
            <button className="quiet" onClick={() => setPurge(x)}>
              彻底删除
            </button>
          </div>
        ))}
        {purge && (
          <Dialog title="彻底删除这条记录？" onClose={() => setPurge(undefined)}>
            <p>清除本机副本后将无法恢复。</p>
            <div className="actions">
              <button onClick={() => setPurge(undefined)}>取消</button>
              <button
                className="danger"
                onClick={() => {
                  if ("key" in purge) localStorage.removeItem(purge.key);
                  else {
                    const left = entries.filter((x) => x.id !== purge.id);
                    write("lf.inbox", left);
                    setEntries(left);
                  }
                  setPurge(undefined);
                }}
              >
                确认删除
              </button>
            </div>
          </Dialog>
        )}
        {entries
          .filter((x) => x.removed)
          .map((x) => (
            <div className="lf-row" key={x.id}>
              <span className="lf-text">{x.text}</span>
              <button onClick={() => updateEntry({ ...x, removed: false, archived: false })}>恢复</button>
              <button className="quiet" onClick={() => setPurge(x)}>
                彻底删除
              </button>
            </div>
          ))}
        {!trash.length && !entries.some((x) => x.removed) && <small>暂无已删除的记录</small>}
      </section>
    );
  }
  function timeline(list: typeof events) {
    return list.length ? (
      list.map((e, i) => (
        <div key={i} className="studio-event">
          <div className="lf-line">
            <button
              className="quiet"
              disabled={!e.project}
              onClick={() => e.project && navigate.project(e.project, e.sub)}
            >
              {projects.find((p) => p.id === e.project)?.name || e.name}
            </button>
            <small>
              {new Date(e.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
            </small>
          </div>
          <p>{e.body}</p>
        </div>
      ))
    ) : (
      <small>完成待办、记录进展后会显示在这里。</small>
    );
  }
  const tomorrowDate = new Date(day + "T12:00:00");
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrow = day ? dayOf(tomorrowDate.toISOString()) : "";
  const done = items.filter((t) => t.status === "done" && dayOf(t.completedAt) === day);
  function generate(scheduleMap = scheduleDays) {
    const lines = (list: string[]) => list.map((x) => "· " + x).join("\n") || "暂无";
    return [
      day + " 工作总结",
      "今日目标\n" + (goal || "未设置"),
      "完成事项\n" +
        lines([
          ...done.map((t) => t.title),
          ...(board?.dailies.filter((x) => x.state === "done").map((x) => x.item.title) ?? []),
        ]),
      "项目进展\n" +
        lines(
          todayEvents
            .filter((x) => x.project)
            .map((x) =>
              [...new Set([projects.find((p) => p.id === x.project)?.name, x.sub && x.name]), x.body]
                .filter(Boolean)
                .join(" · "),
            ),
        ),
      "明日计划\n" +
        lines(
          ordered
            .filter((x) => scheduleMap[scheduleKey(x)] === tomorrow || dayOf(x.dueAt) === tomorrow)
            .map((t) => t.title),
        ),
    ].join("\n\n");
  }
  function saveReport(k: string, value: string) {
    const next = { ...reports, [k]: value };
    write("lf.reports", next);
    setReports(next);
  }
  function report() {
    const k = reportDay || day;
    if (!day) return <p>正在读取工作记录…</p>;
    const content = reports[k] ?? generate();
    return (
      <div className="lf">
        <div className="lf-line">
          <h1>工作总结</h1>
          <select
            aria-label="日报日期"
            style={{ width: "auto" }}
            value={k}
            onChange={(e) => setReportDay(e.target.value === day ? "" : e.target.value)}
          >
            {[
              day,
              ...Object.keys(reports)
                .filter((x) => x !== day)
                .sort()
                .reverse(),
            ].map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
          <button onClick={() => open("end")}>结束今天</button>
        </div>
        <div className="studio-split">
          <div>
            <textarea
              aria-label="工作日报"
              className="studio-report"
              value={content}
              onChange={(e) => saveReport(k, e.target.value)}
            />
            <div className="actions">
              {k === day && (
                <button className="quiet" onClick={() => open("generate")}>
                  重新生成
                </button>
              )}
              <button
                onClick={() => {
                  saveReport(k, content);
                  showToast("日报已保存到本机");
                }}
              >
                保存日报
              </button>
              <button
                className="primary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(content);
                    showToast("已复制日报");
                  } catch {
                    document.querySelector<HTMLTextAreaElement>(".studio-report")?.select();
                    showToast("已选中日报，请手动复制");
                  }
                }}
              >
                复制日报
              </button>
            </div>
          </div>
          <div className="studio-side">
            <h2>工作记录</h2>
            {timeline(events.filter((x) => dayOf(x.at) === k))}
          </div>
        </div>
      </div>
    );
  }
  const pausedSubs = new Set(subs.filter((x) => x.status === "paused").map((x) => x.id));
  const eligible = items.filter(
    (t) => t.kind !== "task" || !t.subprojectId || !pausedSubs.has(t.subprojectId),
  );
  const ordered = priorities(eligible, day);
  const scheduleKey = (t: Item) => t.id + ":" + t.createdAt;
  function clearDeferral(t: Item) {
    if (deferred[scheduleKey(t)] !== day) return;
    const next = { ...deferred };
    delete next[scheduleKey(t)];
    setDeferred(next);
    write("lf.deferred", next);
  }
  function schedule(t: Item, date: string) {
    if (date === day) clearDeferral(t);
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
    return item ? [{ item, memo: p.memo, parked: p.parked, rush: p.rush }] : [];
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
  const held = paused.slice(paused[0]?.parked ? 0 : 1);
  const onHold = (x: Item) => held.some((h) => h.item.id === x.id);
  const candidates = ordered.filter(
    (x) =>
      !onHold(x) &&
      deferred[scheduleKey(x)] !== day &&
      (!scheduleDays[scheduleKey(x)] || scheduleDays[scheduleKey(x)] <= day || due(x, day)),
  );
  const focus = paused[0]?.parked
    ? undefined
    : (paused[0]?.item ??
      slots.find((x) => !onHold(x)) ??
      candidates.find((x) => due(x, day)) ??
      candidates.find(scheduled) ??
      candidates.find((x) => board?.suggestions.some((y) => y.item.id === x.id)) ??
      candidates.find((t) => t.important || t.urgent || t.status === "doing" || (!t.dueAt && !t.followUpAt)));
  const important = board?.slots.filter((t) => slots.some((x) => x.id === t.id) || t.status === "done") ?? [];
  const arrangedToday = ordered.filter(
    (t) =>
      deferred[scheduleKey(t)] !== day &&
      (scheduled(t) ||
        due(t, day) ||
        t.urgent ||
        slots.some((x) => x.id === t.id) ||
        paused.some((x) => x.item.id === t.id) ||
        focus?.id === t.id),
  );
  function resume(t: Item) {
    clearDeferral(t);
    const target = paused.find((p) => p.item.id === t.id);
    const others = paused
      .filter((p) => p.item.id !== t.id)
      .map((p) => ({ id: p.item.id, created: p.item.createdAt, memo: p.memo, rush: p.rush }));
    if (focus && focus.id !== t.id && !others.some((x) => x.id === focus.id))
      others.unshift({ id: focus.id, created: focus.createdAt, memo: focus.notes || "", rush: false });
    pause([{ id: t.id, created: t.createdAt, memo: target?.memo ?? "", rush: target?.rush }, ...others]);
  }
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
    setSource(undefined);
    setDestination("收集箱");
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
      const current = (await api.today()).slots.filter(
        (x) => (active(x) || x.status === "done") && x.id !== t.id,
      );
      if (current.length >= 3 && current[2].id !== confirmed) {
        setReplace({ next: t, last: current[2] });
        return;
      }
      await api.setToday([t.id, ...current.slice(0, 2).map((x) => x.id)]);
      resume(t);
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
        ) : !picking ? (
          <button
            className="quiet"
            aria-label={focus?.id === t.id ? "暂停工作" : "开始处理"}
            onClick={() => (focus?.id === t.id ? open("pause") : resume(t))}
          >
            {focus?.id === t.id ? "进行中 Ⅱ" : "▷"}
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
    const rest = arrangedToday.filter(
      (t) => !important.some((x) => x.id === t.id) && !onHold(t) && t.id !== focus?.id,
    );
    return (
      <div className="lf">
        <div className="lf-line">
          <h1>
            今天{" "}
            <small>
              {new Date().toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" })}
            </small>
          </h1>
          <button onClick={() => open("end")}>☾　结束今天</button>
        </div>
        <button className="quiet studio-goal" onClick={() => open("goal")}>
          ⚐　{goal || "今天想解决什么？写下今日目标"}　✎
        </button>
        <div className="lf-hero">
          <b>
            {!focus
              ? "准备开始"
              : paused[0]?.rush
                ? "临时插单"
                : paused.length || slots.length
                  ? "正在处理"
                  : "建议先做"}
          </b>
          {focus?.projectId && (
            <button className="quiet" onClick={() => navigate.project(focus.projectId!, focus.subprojectId)}>
              {[focus.projectName, focus.subprojectName].filter(Boolean).join(" / ")} ↗
            </button>
          )}
          <h2>{focus?.title ?? "接下来想做什么？"}</h2>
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
                <button onClick={() => open("pause")}>Ⅱ　暂停</button>
                <FocusButton />
                <button className="quiet" onClick={() => visit(focus)}>
                  详情
                </button>
              </>
            )}
            <button onClick={() => open("rush")}>ϟ　临时插单</button>
            <button className="quiet" onClick={() => open("pick")}>
              {focus ? "换一件" : "从待办挑选"}
            </button>
          </div>
        </div>
        <div className="studio-split">
          <div>
            <div className="lf-line">
              <h2>
                今日重点　
                <small>
                  {important.filter((t) => t.status === "done").length} / {important.length}
                </small>
              </h2>
              <button className="quiet" onClick={() => open("pick")}>
                ＋ 选择
              </button>
            </div>
            {important.length ? (
              important.map((t) =>
                t.status === "done" ? (
                  <div className="lf-row" key={t.id}>
                    <small>
                      ✓　<del>{t.title}</del>
                    </small>
                  </div>
                ) : (
                  row(t)
                ),
              )
            ) : (
              <small>选择最多三件今天最重要的事。</small>
            )}
            <div className="lf-line">
              <h2>其他安排</h2>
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
          <div className="studio-side">
            <h2>
              暂时搁置　<small>{held.length}</small>
            </h2>
            {held.map(({ item, memo }) => (
              <div className="studio-hold" key={item.id}>
                <strong>{item.title}</strong>
                <p>{memo || item.projectName}</p>
                <button className="quiet" onClick={() => resume(item)}>
                  ▷　继续处理
                </button>
              </div>
            ))}
            {!held.length && <small>暂停时记下进度，随时从这里继续。</small>}
            <div className="lf-line">
              <h2>今日进展</h2>
              <button className="quiet" onClick={navigate.report}>
                全部 →
              </button>
            </div>
            {timeline(todayEvents.slice(0, 5))}
          </div>
        </div>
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
                <span>
                  {p.name}
                  <small className="studio-preview">
                    {(() => {
                      const last = events.find((e) => e.project === p.id);
                      return last ? [last.sub && last.name, last.body].filter(Boolean).join(" · ") : "";
                    })()}
                  </small>
                </span>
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
    if (mode === "quick")
      return (
        <Capture
          entry={source}
          initial={destination}
          update={updateEntry}
          projects={visible}
          subs={subs}
          close={() => open(null)}
        />
      );
    if (mode === "generate")
      return (
        <Dialog title="重新生成日报" onClose={close}>
          <p>将用最新工作记录替换今天的日报草稿。</p>
          <div className="actions">
            <button onClick={close}>取消</button>
            <button
              className="primary"
              onClick={() => {
                saveReport(day, generate());
                close();
              }}
            >
              确认生成
            </button>
          </div>
        </Dialog>
      );
    if (mode === "goal" || mode === "pause")
      return (
        <Dialog title={mode === "goal" ? "今日目标" : "暂停工作"} onClose={close}>
          <form
            className="lf-form"
            onSubmit={(e) => {
              e.preventDefault();
              const text = String(new FormData(e.currentTarget).get("text")).trim();
              if (mode === "goal") {
                const next = { ...goals, [day]: text };
                write("lf.goals", next);
                setGoals(next);
              } else if (focus)
                pause([
                  { id: focus.id, created: focus.createdAt, memo: text, parked: true },
                  ...stack.filter((p) => p.id !== focus.id),
                ]);
              close();
            }}
          >
            <Field label={mode === "goal" ? "今天最想解决什么？" : "「" + focus?.title + "」停在哪里？"}>
              <textarea
                name="text"
                autoFocus
                defaultValue={mode === "goal" ? goal : paused[0]?.memo || focus?.notes}
              />
            </Field>
            <button className="primary">{mode === "goal" ? "保存" : "暂时搁置"}</button>
          </form>
        </Dialog>
      );
    if (mode === "end")
      return (
        <Dialog title="结束今天" onClose={close}>
          <form
            className="lf-form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(async () => {
                const moves = arrangedToday.filter(
                  (t) => f.get(String(t.id)) && f.get(String(t.id)) !== "keep",
                );
                const ids = new Set(moves.map((t) => t.id));
                const scheduleNext = { ...scheduleDays },
                  later: Record<string, string> = {};
                for (const t of moves) {
                  const k = scheduleKey(t);
                  if (f.get(String(t.id)) === "tomorrow") scheduleNext[k] = tomorrow;
                  else delete scheduleNext[k];
                  later[k] = day;
                }
                const latest = await api.today();
                if (latest.day !== day) throw Error("日期已变化，请刷新后重试");
                if (latest.slots.some((t) => ids.has(t.id)))
                  await api.setToday(latest.slots.filter((t) => !ids.has(t.id)).map((t) => t.id));
                const legacy = { ...planned, ids: planned.ids.filter((id) => !ids.has(id)) };
                write("lf.day", legacy);
                setPlanned(legacy);
                write("lf.schedule", scheduleNext);
                setScheduleDays(scheduleNext);
                Object.assign(
                  later,
                  Object.fromEntries(Object.entries(deferred).filter(([, v]) => v === day)),
                );
                write("lf.deferred", later);
                setDeferred(later);
                pause(stack.filter((x) => !ids.has(x.id)));
                if (reports[day] === undefined) saveReport(day, generate(scheduleNext));
                else showToast("已保留日报草稿，可点击重新生成更新内容");
                setReportDay("");
                open(null);
                navigate.report();
              });
            }}
          >
            <p>今天完成了 {done.length} 件事。调整本机安排不会变更截止时间和提醒。</p>
            {arrangedToday.map((t) => (
              <div className="lf-row" key={t.id}>
                <span className="lf-text">{t.title}</span>
                <select style={{ width: "auto" }} name={String(t.id)} aria-label={t.title}>
                  <option value="tomorrow">明天</option>
                  <option value="later">稍后</option>
                  <option value="keep">保留在今天</option>
                </select>
              </div>
            ))}
            <button disabled={busy} className="primary">
              确认并查看日报
            </button>
          </form>
        </Dialog>
      );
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
              {!!important.length && (
                <details>
                  <summary>管理今日三件</summary>
                  {important.map((t) => (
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
              live
                .filter((x) => matches(x.text))
                .map((x) => (
                  <button
                    key={"in" + x.id}
                    onClick={() => {
                      navigate.inbox();
                      organize(x);
                    }}
                  >
                    收集箱　{x.text}
                  </button>
                ))}
            {search &&
              allNotes()
                .filter((x) => matches(x.body))
                .map((x) => (
                  <button
                    key={x.id}
                    onClick={() => {
                      close();
                      void openSticky(x.id).catch(fail);
                    }}
                  >
                    便签　{x.body}
                  </button>
                ))}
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
                .filter((x) => matches(x.name + " " + x.notes))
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
                  { ...entry(item, ""), rush: true },
                  ...(focus ? [entry(focus, String(f.get("pause") || ""))] : []),
                  ...held.map((x) => ({ ...entry(x.item, x.memo), rush: x.rush })),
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
    inbox,
    report,
    localSettings,
    inboxCount: live.length,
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
      selected: slots[0]?.id,
      starred: slots.map((t) => t.id),
      start: (t: Item) => {
        resume(t);
        navigate.today();
      },
      deferred: (t: Item) => deferred[scheduleKey(t)] === day,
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
