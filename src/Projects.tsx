import { type ReactNode, useLayoutEffect, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from "react";
import { discard } from "./desktop/recycle";
import { isAndroid } from "./android/platform";
import { api, message } from "./api";
import { ProjectBlocked } from "./ProjectBlocked";
import type { IdeaTag, Item, Project, QuotaDay, QuotaView, Subproject, SubprojectAttachment, SubprojectModuleId, WorkLog } from "./types";
import { IDEA_TAG_COLORS, parseQuadrant, quadrantValue, QUADRANT_OPTIONS, subStatus } from "./types";
import { Chevron, DateTimeField, DayChecks, Dialog, Empty, ErrorText, Field, PercentSlider, TimeField, when } from "./widgets";

const SUB_MODULE_CATALOG: {
  id: SubprojectModuleId;
  label: string;
  kinds: Array<"regular" | "periodic">;
}[] = [
  { id: "progress", label: "进度", kinds: ["regular"] },
  { id: "key_progress", label: "关键进展", kinds: ["regular"] },
  { id: "daily_quota", label: "今日份量", kinds: ["regular", "periodic"] },
  { id: "ideas", label: "灵感标签板", kinds: ["regular", "periodic"] },
  { id: "todos", label: "待办", kinds: ["regular", "periodic"] },
  { id: "notes", label: "备注", kinds: ["regular", "periodic"] },
  { id: "attachments", label: "附件", kinds: ["regular", "periodic"] },
  { id: "retrospect", label: "复盘", kinds: ["regular", "periodic"] },
];

function SubOptions({ children }: { children: ReactNode }) {
  if (isAndroid()) return <>{children}</>;
  return <details className="lf-options"><summary>描述、优先级和截止时间</summary>{children}</details>;
}

const MODULE_HINTS: Record<SubprojectModuleId, string> = {
  progress: "调整完成百分比，并记下这次做了什么。",
  key_progress: "按时间串起重要节点，回看每一步的成果。",
  daily_quota: "设置每日目标和单位，逐次打卡，查看最近几天的完成量。",
  ideas: "把零散想法写成不同颜色的便签，拖动排布。",
  todos: "把子任务拆成可以逐条勾选的行动。",
  notes: "集中保存背景信息、会议纪要和需要反复查阅的细节。",
  attachments: "收集网页链接和本地文件路径，随时打开参考资料。",
  retrospect: "记录结果、遇到的问题和下次想尝试的做法。",
};

const QUOTA_STAR_LIMIT = 10;

function QuotaStarIcon({ filled }: { filled: boolean }) {
  return (
    <svg className="quota-star-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 3.6 14.6 9l6 .5-4.6 3.9 1.5 5.8L12 16.6 6.5 19.2 8 13.4 3.4 9.5l6-.5L12 3.6Z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function formatQuotaDayLabel(dayKey: string, todayKey: string) {
  if (dayKey === todayKey) return "今天";
  const today = new Date(`${todayKey}T12:00:00`);
  const day = new Date(`${dayKey}T12:00:00`);
  const diff = Math.round((today.getTime() - day.getTime()) / 86400000);
  if (diff === 1) return "昨天";
  if (diff === 2) return "前天";
  const [, month, date] = dayKey.split("-");
  return `${Number(month)}月${Number(date)}日`;
}

function defaultSubModules(kind: string): SubprojectModuleId[] {
  return kind === "periodic"
    ? ["ideas", "todos"]
    : ["progress", "key_progress", "ideas", "todos"];
}

function subModules(sub: Subproject): SubprojectModuleId[] {
  const kind = sub.kind === "periodic" ? "periodic" : "regular";
  if (!Array.isArray(sub.modules)) return defaultSubModules(kind);
  const allowed = new Set(
    SUB_MODULE_CATALOG.filter((item) => item.kinds.includes(kind)).map((item) => item.id),
  );
  const seen = new Set<string>();
  const out: SubprojectModuleId[] = [];
  for (const raw of sub.modules) {
    if (!allowed.has(raw as SubprojectModuleId) || seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw as SubprojectModuleId);
  }
  return out;
}

type TodoDetailForm = {
  title: string;
  notes: string;
  projectId: string;
  subId: string;
  dueAt: string | null;
  remindAt: string | null;
};

function detailFromTodo(item: Item): TodoDetailForm {
  return {
    title: item.title,
    notes: item.notes,
    projectId: item.projectId != null ? String(item.projectId) : "",
    subId: item.subprojectId != null ? String(item.subprojectId) : "",
    dueAt: item.dueAt,
    remindAt: item.followUpAt,
  };
}

function ideaBoardPercent(board: HTMLElement, clientX: number, clientY: number) {
  const rect = board.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return { x: 20, y: 20 };
  const x = ((clientX - rect.left) / rect.width) * 100;
  const y = ((clientY - rect.top) / rect.height) * 100;
  return {
    x: Math.min(98, Math.max(2, x)),
    y: Math.min(98, Math.max(2, y)),
  };
}

const emptyProjectForm = { name: "", outcome: "" };
const emptySubForm = {
  kind: "regular",
  name: "",
  description: "",
  quadrant: "iu",
  dueAt: "",
  repeatDays: "1,2,3,4,5",
  remind: false,
  remindAt: "09:00",
};

const progressLabel: Record<string, string> = {
  not_started: "未开始",
  doing: "进行中",
  done: "已完成",
};

function logStamp(log: WorkLog) {
  const label = progressLabel[log.progress] ?? log.progress;
  const percent = log.progress === "doing" && log.progressPercent != null ? ` ${log.progressPercent}%` : "";
  return `${when(log.createdAt)} · ${label}${percent}`;
}

function progressOf(sub: Subproject) {
  if (sub.progress === "not_started" || sub.progress === "doing" || sub.progress === "done") return sub.progress;
  if (sub.status === "done") return "done";
  if (sub.status === "active") return "doing";
  return "not_started";
}

function repeatLabel(value: string | null) {
  const names: Record<string, string> = { "1": "一", "2": "二", "3": "三", "4": "四", "5": "五", "6": "六", "7": "日" };
  const days = (value ?? "").split(",").map((day) => names[day.trim()]).filter(Boolean);
  return days.length ? `周${days.join("、")}` : "未选重复日";
}

function subMetaTags(sub: Subproject) {
  if (sub.kind === "periodic") {
    const tags = [
      sub.status === "paused" ? { tone: "paused", label: "暂停" } : null,
      { tone: "periodic", label: "周期性" },
      { tone: "periodic", label: repeatLabel(sub.repeatDays) },
      { tone: "periodic", label: sub.remindAt ? `${sub.remindAt} 提醒` : "不定时提醒" },
    ];
    return tags.filter(Boolean) as { tone: string; label: string }[];
  }
  const tone = sub.status === "paused"
    ? "paused"
    : (sub.progress === "doing" || sub.progress === "done" || sub.progress === "not_started" ? sub.progress : "not_started");
  const progress = sub.status === "paused"
    ? "暂停"
    : (progressLabel[sub.progress] ?? subStatus[sub.status]);
  const percent = sub.status !== "paused" && sub.progress === "doing" && sub.progressPercent != null ? ` ${sub.progressPercent}%` : "";
  const quadrant = sub.quadrant ?? (sub.important == null ? "" : sub.important ? "重要" : "不重要");
  const tags = [
    { tone, label: `${progress}${percent}` },
    quadrant ? { tone, label: quadrant } : null,
    sub.dueAt ? { tone, label: `截止 ${when(sub.dueAt)}` } : null,
  ];
  return tags.filter(Boolean) as { tone: string; label: string }[];
}

function TrashIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M6.5 2a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1V3h3.5a.5.5 0 0 1 0 1H13v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4h-.5a.5.5 0 0 1 0-1H6.5V2zm1 1h1V2h-1v1zM4 4v9a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V4H4zm2.5 2a.5.5 0 0 1 .5.5v5a.5.5 0 0 1-1 0v-5a.5.5 0 0 1 .5-.5zm3 0a.5.5 0 0 1 .5.5v5a.5.5 0 0 1-1 0v-5a.5.5 0 0 1 .5-.5z"
      />
    </svg>
  );
}

function subDetailFacts(sub: Subproject) {
  if (sub.kind === "periodic") {
    return [
      repeatLabel(sub.repeatDays),
      sub.remindAt ? `${sub.remindAt} 提醒` : "不定时提醒",
    ];
  }
  const quadrant = QUADRANT_OPTIONS.find((option) => option.value === quadrantValue(sub.important, sub.urgent))?.label
    ?? sub.quadrant
    ?? "未设象限";
  return [
    quadrant,
    sub.dueAt ? `截止 ${when(sub.dueAt)}` : "未设截止",
  ];
}

export function ProjectOverlays({
  createOpen,
  deleteTarget,
  onCloseCreate,
  onCloseDelete,
  onCreated,
  onDeleted,
}: {
  createOpen: boolean;
  deleteTarget: Project | null;
  onCloseCreate: () => void;
  onCloseDelete: () => void;
  onCreated: (project: Project) => void;
  onDeleted: (id: number) => void;
}) {
  const [form, setForm] = useState(emptyProjectForm);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!createOpen) return;
    setForm(emptyProjectForm);
    setError("");
  }, [createOpen]);

  useEffect(() => {
    if (deleteTarget) setError("");
  }, [deleteTarget]);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const created = await api.createProject({
        name: form.name,
        outcome: form.outcome,
        status: "active",
      });
      window.dispatchEvent(new Event("desk-changed"));
      onCreated(created);
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!deleteTarget || busy) return;
    setBusy(true);
    try {
      await api.deleteProject(deleteTarget.id);
      window.dispatchEvent(new Event("desk-changed"));
      onDeleted(deleteTarget.id);
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {createOpen && (
        <Dialog title="新建项目" onClose={onCloseCreate}>
          <form className="stack" onSubmit={(event) => void create(event)}>
            <Field label="名称"><input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
            <Field label="项目描述"><textarea rows={3} value={form.outcome} onChange={(event) => setForm({ ...form, outcome: event.target.value })} /></Field>
            <ErrorText text={error} />
            <div className="actions">
              <button type="button" className="quiet" onClick={onCloseCreate}>取消</button>
              <button className="primary" type="submit" disabled={busy}>{busy ? "正在建立…" : "建立"}</button>
            </div>
          </form>
        </Dialog>
      )}
      {deleteTarget && (
        <Dialog title="删除大项目" onClose={onCloseDelete}>
          <p>删除「{deleteTarget.name}」后，它下面的子任务和任务也会一起去掉，不能恢复。</p>
          <ErrorText text={error} />
          <div className="actions">
            <button type="button" className="quiet" onClick={onCloseDelete}>取消</button>
            <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>{busy ? "正在删除…" : "删除"}</button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function Projects({
  revision,
  selectedId,
  projectTick,
  focusSubId = null,
  onFocusedSub,
  onAskDelete,
  onRequestOpenSub,
  onRequestCloseSub,
  openTodoId = null,
  onRequestOpenTodo,
  onRequestCloseTodo,
  quotaHistoryOpen: quotaHistoryOpenProp,
  onRequestOpenQuotaHistory,
  onRequestCloseQuotaHistory,
  chromeBack = true,
}: {
  revision: number;
  selectedId: number | null;
  projectTick: number;
  focusSubId?: number | null;
  onFocusedSub?: () => void;
  onAskDelete: (project: Project) => void;
  onRequestOpenSub?: (subId: number) => void;
  onRequestCloseSub?: () => void;
  openTodoId?: number | null;
  onRequestOpenTodo?: (id: number) => void;
  onRequestCloseTodo?: () => void;
  quotaHistoryOpen?: boolean;
  onRequestOpenQuotaHistory?: () => void;
  onRequestCloseQuotaHistory?: () => void;
  chromeBack?: boolean;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [subs, setSubs] = useState<Subproject[]>([]);
  const [logs, setLogs] = useState<WorkLog[]>([]);
  const [todos, setTodos] = useState<Item[]>([]);
  const [ideaTags, setIdeaTags] = useState<IdeaTag[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const desktop = !isAndroid();
  const [folded, setFolded] = useState<Record<string,boolean>>(() => desktop ? JSON.parse(localStorage.getItem("lf.fold") || "{}") : {});
  const [nextIds, setNextIds] = useState<Record<number,number>>(() => desktop ? JSON.parse(localStorage.getItem("lf.next") || "{}") : {});
  const [initialModules, setInitialModules] = useState<SubprojectModuleId[]>([]);
  const [dropTarget, setDropTarget] = useState<SubprojectModuleId | null>(null);
  const [editProgress, setEditProgress] = useState(false);
  const listPosition = useRef(0);
  const addedModule = useRef<SubprojectModuleId | null>(null);
  const [createSub, setCreateSub] = useState(false);
  const [internalOpenSubId, setInternalOpenSubId] = useState<number | null>(null);
  const controlledSub = onRequestOpenSub != null;
  const openSubId = controlledSub ? (focusSubId ?? null) : internalOpenSubId;
  const [progressForm, setProgressForm] = useState({ progress: "doing", progressPercent: "", log: "" });
  const [nameDraft, setNameDraft] = useState("");
  const [descriptionDraft, setDescriptionDraft] = useState("");
  const [quadrantDraft, setQuadrantDraft] = useState("");
  const [dueAtDraft, setDueAtDraft] = useState("");
  const [remindDraft, setRemindDraft] = useState({ enabled: false, time: "09:00" });
  const [repeatDaysDraft, setRepeatDaysDraft] = useState("1,2,3,4,5");
  const [updateDraft, setUpdateDraft] = useState("");
  const [editingLogId, setEditingLogId] = useState<number | null>(null);
  const [editingLogBody, setEditingLogBody] = useState("");
  const [deleteSub, setDeleteSub] = useState<Subproject | null>(null);
  const [subForm, setSubForm] = useState(emptySubForm);
  const [doneOpen, setDoneOpen] = useState(false);
  const [todoDoneOpen, setTodoDoneOpen] = useState(true);
  const [internalOpenTodoId, setInternalOpenTodoId] = useState<number | null>(null);
  const controlledTodo = onRequestOpenTodo != null;
  const activeTodoId = controlledTodo ? (openTodoId ?? null) : internalOpenTodoId;
  const [todoDetail, setTodoDetail] = useState<TodoDetailForm | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const [keyProgressOpen, setKeyProgressOpen] = useState(false);
  const [subTodoTitle, setSubTodoTitle] = useState("");
  const [placingIdea, setPlacingIdea] = useState<{ color: string } | null>(null);
  const [placingPos, setPlacingPos] = useState({ x: 50, y: 40 });
  const [draggingIdeaId, setDraggingIdeaId] = useState<number | null>(null);
  const [focusIdeaId, setFocusIdeaId] = useState<number | null>(null);
  const ideaBoardRef = useRef<HTMLDivElement | null>(null);
  const ideaInputRefs = useRef<Map<number, HTMLTextAreaElement>>(new Map());
  const ideaDragRef = useRef<{
    id: number;
    originX: number;
    originY: number;
    startClientX: number;
    startClientY: number;
    moved: boolean;
  } | null>(null);
  const ideaTagsRef = useRef(ideaTags);
  ideaTagsRef.current = ideaTags;
  const ideaSavedBodyRef = useRef<Map<number, string>>(new Map());
  const [editingInfo, setEditingInfo] = useState(false);
  const [editingProject, setEditingProject] = useState(false);
  const [projectNameDraft, setProjectNameDraft] = useState("");
  const [projectOutcomeDraft, setProjectOutcomeDraft] = useState("");
  const [modulePickerOpen, setModulePickerOpen] = useState(false);
  const [previewModuleId, setPreviewModuleId] = useState<SubprojectModuleId | null>(null);
  const [notesDraft, setNotesDraft] = useState("");
  const [retrospectDraft, setRetrospectDraft] = useState("");
  const [editingNotes, setEditingNotes] = useState(false);
  const [editingRetrospect, setEditingRetrospect] = useState(false);
  const [attachments, setAttachments] = useState<SubprojectAttachment[]>([]);
  const [attachmentForm, setAttachmentForm] = useState({ title: "", target: "" });
  const [addingAttachment, setAddingAttachment] = useState(false);
  const [quota, setQuota] = useState<QuotaView | null>(null);
  const [quotaEditing, setQuotaEditing] = useState(false);
  const [quotaTargetDraft, setQuotaTargetDraft] = useState("8");
  const [quotaUnitDraft, setQuotaUnitDraft] = useState("");
  const [internalQuotaHistoryOpen, setInternalQuotaHistoryOpen] = useState(false);
  const controlledQuotaHistory = onRequestOpenQuotaHistory != null;
  const quotaHistoryOpen = controlledQuotaHistory
    ? (quotaHistoryOpenProp ?? false)
    : internalQuotaHistoryOpen;
  const [quotaRecords, setQuotaRecords] = useState<QuotaDay[]>([]);
  const [quotaHasMore, setQuotaHasMore] = useState(false);

  function openQuotaHistoryPage() {
    if (onRequestOpenQuotaHistory) onRequestOpenQuotaHistory();
    else setInternalQuotaHistoryOpen(true);
  }

  function closeQuotaHistoryPage() {
    if (onRequestCloseQuotaHistory) onRequestCloseQuotaHistory();
    else setInternalQuotaHistoryOpen(false);
  }

  async function load() {
    const [nextProjects, nextSubs, nextLogs, nextTodos] = await Promise.all([
      api.listProjects(),
      api.listSubprojects(null),
      api.listWorkLogs(selectedId),
      api.listItems("todo"),
    ]);
    setProjects(nextProjects);
    setSubs(nextSubs);
    setLogs(nextLogs);
    setTodos(nextTodos.filter((item) => item.status === "open" || item.status === "done"));
  }

  useEffect(() => {
    void load().catch((reason) => setError(message(reason)));
  }, [revision, selectedId]);

  useEffect(() => {
    if (activeTodoId == null) {
      setTodoDetail(null);
      return;
    }
    const currentTodo = todos.find((item) => item.id === activeTodoId);
    if (!currentTodo) {
      if (!controlledTodo) setInternalOpenTodoId(null);
      setTodoDetail(null);
      return;
    }
    setTodoDetail(detailFromTodo(currentTodo));
  }, [todos, activeTodoId, controlledTodo]);

  // 切项目 / 点侧栏回到项目总览时关掉子任务；不要在 focusSubId 被消费清空时误关详情
  useEffect(() => {
    if (controlledSub) return;
    if (focusSubId != null) return;
    setInternalOpenSubId(null);
  }, [selectedId, projectTick, controlledSub]);

  useEffect(() => {
    if (!controlledTodo) {
      setInternalOpenTodoId(null);
      setTodoDetail(null);
    }
  }, [selectedId, projectTick, controlledTodo]);

  useEffect(() => {
    if (focusSubId == null) return;
    const target = subs.find((sub) => sub.id === focusSubId);
    if (!target || target.projectId !== selectedId) return;
    if (controlledSub) {
      syncInfoDrafts(target);
      onFocusedSub?.();
      return;
    }
    openSub(target);
    onFocusedSub?.();
  }, [focusSubId, subs, projectTick, controlledSub]);

  useEffect(() => {
    const currentOpen = subs.find((sub) => sub.id === openSubId);
    if (!currentOpen || editingInfo) return;
    setNameDraft(currentOpen.name);
    setDescriptionDraft(currentOpen.description ?? "");
    if (currentOpen.kind === "periodic") {
      setRepeatDaysDraft(currentOpen.repeatDays || "1,2,3,4,5");
      setRemindDraft({ enabled: currentOpen.remindAt != null, time: currentOpen.remindAt ?? "09:00" });
    } else {
      setQuadrantDraft(quadrantValue(currentOpen.important, currentOpen.urgent));
      setDueAtDraft(currentOpen.dueAt ?? "");
    }
  }, [subs, openSubId, editingInfo]);

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      await load();
      window.dispatchEvent(new Event("desk-changed"));
      setError("");
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  const current = projects.find((project) => project.id === selectedId) ?? null;

  function openCreate() {
    setSubForm(emptySubForm);
    setError("");
    setInitialModules(["progress","key_progress","todos"]);
    setCreateSub(true);
  }

  function syncInfoDrafts(sub: Subproject) {
    setNameDraft(sub.name);
    setDescriptionDraft(sub.description ?? "");
    setRepeatDaysDraft(sub.repeatDays || "1,2,3,4,5");
    setRemindDraft({ enabled: sub.remindAt != null, time: sub.remindAt ?? "09:00" });
    setQuadrantDraft(quadrantValue(sub.important, sub.urgent));
    setDueAtDraft(sub.dueAt ?? "");
  }

  function openSub(sub: Subproject) {
    addedModule.current = null;
    setEditProgress(false);
    if (desktop) setTodoDoneOpen(false);
    setError("");
    if (!controlledTodo) {
      setInternalOpenTodoId(null);
      setTodoDetail(null);
    }
    setLogsOpen(false);
    setPlacingIdea(null);
    setDraggingIdeaId(null);
    setFocusIdeaId(null);
    ideaDragRef.current = null;
    setSubTodoTitle("");
    setEditingInfo(false);
    setModulePickerOpen(false);
    setPreviewModuleId(null);
    syncInfoDrafts(sub);
    setUpdateDraft("");
    setEditingLogId(null);
    setEditingLogBody("");
    const progress = progressOf(sub);
    setProgressForm({
      progress,
      progressPercent: progress === "doing"
        ? String(sub.progressPercent ?? 0)
        : sub.progressPercent == null ? "" : String(sub.progressPercent),
      log: "",
    });
    if (onRequestOpenSub) {
      onRequestOpenSub(sub.id);
      return;
    }
    setInternalOpenSubId(sub.id);
  }

  function beginEditInfo() {
    if (!opened) return;
    syncInfoDrafts(opened);
    setEditingInfo(true);
  }

  function cancelEditInfo() {
    if (!opened) return;
    syncInfoDrafts(opened);
    setEditingInfo(false);
  }

  useEffect(() => {
    listPosition.current = 0;
    setEditingProject(false);
    setDoneOpen(false);
    setLogsOpen(false);
    setPlacingIdea(null);
    setDraggingIdeaId(null);
    setFocusIdeaId(null);
    setModulePickerOpen(false);
    setPreviewModuleId(null);
    setInternalQuotaHistoryOpen(false);
    ideaDragRef.current = null;
  }, [selectedId]);

  useEffect(() => {
    if (openSubId == null) {
      setIdeaTags([]);
      setAttachments([]);
      setAttachmentForm({ title: "", target: "" });
      setNotesDraft("");
      setRetrospectDraft("");
      setEditingNotes(false);
      setEditingRetrospect(false);
      setAddingAttachment(false);
      setQuota(null);
      setQuotaEditing(false);
      setQuotaTargetDraft("8");
      setQuotaUnitDraft("");
      setInternalQuotaHistoryOpen(false);
      setQuotaRecords([]);
      setQuotaHasMore(false);
      setPlacingIdea(null);
      setDraggingIdeaId(null);
      setFocusIdeaId(null);
      setModulePickerOpen(false);
      setPreviewModuleId(null);
      ideaDragRef.current = null;
      ideaSavedBodyRef.current = new Map();
      return;
    }
    let cancelled = false;
    void api.listIdeaTags(openSubId)
      .then((tags) => {
        if (cancelled) return;
        setIdeaTags(tags);
        ideaSavedBodyRef.current = new Map(tags.map((tag) => [tag.id, tag.body]));
      })
      .catch((reason) => {
        if (!cancelled) setError(message(reason));
      });
    void api.listSubprojectAttachments(openSubId)
      .then((rows) => {
        if (!cancelled) setAttachments(rows);
      })
      .catch((reason) => {
        if (!cancelled) setError(message(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [openSubId]);

  const openedHasQuota = useMemo(() => {
    if (openSubId == null) return false;
    const currentOpen = subs.find((sub) => sub.id === openSubId);
    return currentOpen ? subModules(currentOpen).includes("daily_quota") : false;
  }, [openSubId, subs]);

  useEffect(() => {
    if (openSubId == null || !openedHasQuota) {
      setQuota(null);
      setQuotaEditing(false);
      setInternalQuotaHistoryOpen(false);
      setQuotaRecords([]);
      setQuotaHasMore(false);
      return;
    }
    let cancelled = false;
    void Promise.all([api.getQuota(openSubId), api.listQuotaDays(openSubId)])
      .then(([next, records]) => {
        if (cancelled) return;
        setQuota(next);
        setQuotaRecords(records);
        const recentKeys = new Set(next.history.map((day) => day.day));
        setQuotaHasMore(records.some((day) => !recentKeys.has(day.day)));
        if (!quotaEditing) {
          setQuotaTargetDraft(String(next.target));
          setQuotaUnitDraft(next.unit);
        }
      })
      .catch((reason) => {
        if (!cancelled) setError(message(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [openSubId, openedHasQuota]);

  useEffect(() => {
    const currentOpen = subs.find((sub) => sub.id === openSubId);
    if (!currentOpen) return;
    if (!editingNotes) setNotesDraft(currentOpen.notes ?? "");
    if (!editingRetrospect) setRetrospectDraft(currentOpen.retrospect ?? "");
  }, [openSubId, subs, editingNotes, editingRetrospect]);

  useEffect(() => {
    setEditingNotes(false);
    setEditingRetrospect(false);
    setAddingAttachment(false);
  }, [openSubId]);

  useEffect(() => {
    if (!placingIdea) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPlacingIdea(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [placingIdea]);

  useEffect(() => {
    if (focusIdeaId == null) return;
    let cancelled = false;
    const tryFocus = () => {
      if (cancelled) return;
      const input = ideaInputRefs.current.get(focusIdeaId);
      if (!input) {
        requestAnimationFrame(tryFocus);
        return;
      }
      if (document.activeElement !== input) {
        input.focus();
        const len = input.value.length;
        input.setSelectionRange(len, len);
      }
    };
    tryFocus();
    return () => {
      cancelled = true;
    };
  }, [focusIdeaId]);

  function beginIdeaDrag(tag: IdeaTag, event: ReactPointerEvent<HTMLElement>) {
    if (placingIdea || event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button")) return;
    if (focusIdeaId === tag.id && (event.target as HTMLElement).closest("textarea")) return;
    event.preventDefault();
    event.stopPropagation();
    ideaDragRef.current = {
      id: tag.id,
      originX: tag.posX,
      originY: tag.posY,
      startClientX: event.clientX,
      startClientY: event.clientY,
      moved: false,
    };
    setDraggingIdeaId(tag.id);
    const onMove = (moveEvent: PointerEvent) => {
      const drag = ideaDragRef.current;
      const board = ideaBoardRef.current;
      if (!drag || !board) return;
      if (!drag.moved) {
        const dx = Math.abs(moveEvent.clientX - drag.startClientX);
        const dy = Math.abs(moveEvent.clientY - drag.startClientY);
        if (dx > 4 || dy > 4) drag.moved = true;
      }
      const point = ideaBoardPercent(board, moveEvent.clientX, moveEvent.clientY);
      setIdeaTags((tags) => tags.map((item) => (
        item.id === drag.id ? { ...item, posX: point.x, posY: point.y } : item
      )));
    };
    const onUp = (upEvent: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const drag = ideaDragRef.current;
      const board = ideaBoardRef.current;
      ideaDragRef.current = null;
      setDraggingIdeaId(null);
      if (!drag || !board || !drag.moved) return;
      const point = ideaBoardPercent(board, upEvent.clientX, upEvent.clientY);
      void api.moveIdeaTag(drag.id, point.x, point.y)
        .then((next) => {
          setIdeaTags((tags) => tags.map((item) => (item.id === next.id ? next : item)));
        })
        .catch((reason) => {
          setError(message(reason));
          setIdeaTags((tags) => tags.map((item) => (
            item.id === drag.id ? { ...item, posX: drag.originX, posY: drag.originY } : item
          )));
        });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startPlacingIdea(color: string) {
    if (busy) return;
    setFocusIdeaId(null);
    setPlacingIdea({ color });
    setPlacingPos({ x: 50, y: 40 });
  }

  async function placeIdeaAt(clientX: number, clientY: number) {
    if (!placingIdea || openSubId == null || busy) return;
    const board = ideaBoardRef.current;
    if (!board) return;
    const point = ideaBoardPercent(board, clientX, clientY);
    const color = placingIdea.color;
    setBusy(true);
    try {
      const created = await api.addIdeaTag(openSubId, "", color, point.x, point.y);
      ideaSavedBodyRef.current.set(created.id, created.body);
      setIdeaTags((tags) => [...tags, created]);
      setPlacingIdea(null);
      setFocusIdeaId(created.id);
      setError("");
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  function saveIdeaBody(id: number, color: string, body: string) {
    const nextBody = body.trim();
    if (ideaSavedBodyRef.current.get(id) === nextBody) {
      if (body !== nextBody) {
        setIdeaTags((tags) => tags.map((item) => (
          item.id === id ? { ...item, body: nextBody } : item
        )));
      }
      return;
    }
    void api.updateIdeaTag(id, nextBody, color)
      .then((next) => {
        ideaSavedBodyRef.current.set(next.id, next.body);
        setIdeaTags((tags) => tags.map((item) => (item.id === next.id ? next : item)));
      })
      .catch((reason) => setError(message(reason)));
  }

  function saveSubModules(sub: Subproject, next: SubprojectModuleId[]) {
    void run(async () => {
      await api.setSubprojectModules(sub.id, next);
      if (desktop) addedModule.current = next.find(id => !subModules(sub).includes(id)) ?? null;
      setModulePickerOpen(false);
      setPreviewModuleId(null);
    });
  }

  function closeModulePicker() {
    setModulePickerOpen(false);
    setPreviewModuleId(null);
  }

  function renderModulePreview(moduleId: SubprojectModuleId) {
    if (moduleId === "progress") {
      return (
        <>
          <div className="section-head"><h2>进度</h2></div>
          <div className="stack detail-form progress-form">
            <div className="progress-status">
              <Field label="状态">
                <select disabled value="doing" aria-hidden>
                  <option value="doing">进行中</option>
                </select>
              </Field>
              <PercentSlider value={36} onChange={() => {}} onCommit={() => {}} />
            </div>
            <Field label="工作日志，可空">
              <textarea className="log-input" rows={1} disabled placeholder="这次做了什么，可留空" value="" />
            </Field>
          </div>
        </>
      );
    }
    if (moduleId === "key_progress") {
      return (
        <>
          <div className="section-head">
            <h2>关键进展</h2>
            <span className="section-edit">追加</span>
          </div>
          <div className="progress-chain module-preview-chain">
            <div className="progress-chain-item">
              <span className="progress-step">
                <span className="progress-step-time">昨天</span>
                <span className="progress-step-body">确认首页布局</span>
              </span>
            </div>
            <div className="progress-chain-item">
              <span className="progress-arrow" aria-hidden>→</span>
              <span className="progress-step">
                <span className="progress-step-time">今天</span>
                <span className="progress-step-body">交付设计稿</span>
              </span>
            </div>
          </div>
        </>
      );
    }
    if (moduleId === "ideas") {
      return (
        <>
          <div className="section-head">
            <h2>灵感标签板</h2>
            <span className="section-count">3</span>
          </div>
          <div className="idea-board-palette" aria-hidden>
            {IDEA_TAG_COLORS.slice(0, 4).map((option) => (
              <span key={option.value} className={`idea-swatch idea-color-${option.value}`} />
            ))}
          </div>
          <div className="idea-board module-preview-board" aria-hidden>
            <div className="idea-card idea-color-soft" style={{ left: "18%", top: "28%" }}>
              <span className="idea-card-body">首屏突出搜索</span>
            </div>
            <div className="idea-card idea-color-amber" style={{ left: "58%", top: "42%" }}>
              <span className="idea-card-body">试试深色背景</span>
            </div>
            <div className="idea-card idea-color-mint" style={{ left: "35%", top: "73%" }}>
              <span className="idea-card-body">补一版手机稿</span>
            </div>
          </div>
        </>
      );
    }
    if (moduleId === "todos") {
      return (
        <>
          <div className="section-head">
            <h2>待办</h2>
            <span className="section-count">2</span>
          </div>
          <div className="todo-compose">
            <div className="todo-compose-main">
              <input disabled placeholder="给这条子任务加一条待办" value="" />
              <button className="primary" type="button" disabled>添加</button>
            </div>
          </div>
          <div className="list module-preview-list">
            <article className="row">
              <div className="row-open"><h3>整理参考材料</h3></div>
            </article>
            <article className="row">
              <div className="row-open"><h3>回一封确认邮件</h3></div>
            </article>
          </div>
        </>
      );
    }
    if (moduleId === "notes") {
      return (
        <>
          <div className="section-head">
            <h2>备注</h2>
            <span className="section-edit">修改</span>
          </div>
          <div className="module-readonly">周一评审记录：首屏只保留一个主要按钮。手机端先展示产品截图，文案控制在两行内。</div>
        </>
      );
    }
    if (moduleId === "attachments") {
      return (
        <>
          <div className="section-head">
            <h2>附件</h2>
            <span className="section-count">2</span>
            <span className="section-edit">添加</span>
          </div>
          <ul className="attachment-list">
            <li className="attachment-row">
              <div className="attachment-meta">
                <strong>需求文档</strong>
                <span>https://example.com/spec</span>
              </div>
            </li>
            <li className="attachment-row">
              <div className="attachment-meta">
                <strong>本地草稿</strong>
                <span>~/Documents/draft.md</span>
              </div>
            </li>
          </ul>
        </>
      );
    }
    if (moduleId === "daily_quota") {
      return (
        <>
          <div className="section-head">
            <h2>今日份量</h2>
            <span className="section-count">3/8</span>
          </div>
          <p className="quota-summary">已完成 3 杯 · 还剩 5</p>
          <div className="quota-stars" aria-hidden>
            {Array.from({ length: 8 }, (_, index) => (
              <span key={index} className={index < 3 ? "quota-star is-filled" : "quota-star"}>
                <QuotaStarIcon filled={index < 3} />
              </span>
            ))}
          </div>
          <div className="quota-recent" aria-hidden>
            <div className="quota-recent-row"><span>今天</span><strong>3/8</strong></div>
            <div className="quota-recent-row"><span>昨天</span><strong>8/8</strong></div>
            <div className="quota-recent-row"><span>前天</span><strong>5/8</strong></div>
          </div>
        </>
      );
    }
    return (
      <>
        <div className="section-head">
          <h2>复盘</h2>
          <span className="section-edit">填写</span>
        </div>
        <div className="module-readonly">这次先用草图确认了布局，减少了返工。手机端适配比预计多用了一天，下次提前验证小屏效果。</div>
      </>
    );
  }

  async function refreshQuotaMeta(subId: number, next: QuotaView) {
    setQuota(next);
    const records = await api.listQuotaDays(subId);
    setQuotaRecords(records);
    const recentKeys = new Set(next.history.map((day) => day.day));
    setQuotaHasMore(records.some((day) => !recentKeys.has(day.day)));
  }

  async function applyQuotaCount(nextCount: number) {
    if (!opened || !quota) return;
    setBusy(true);
    try {
      const next = await api.setQuotaDayCount(opened.id, quota.today, nextCount);
      await refreshQuotaMeta(opened.id, next);
      setError("");
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  async function saveQuotaConfig() {
    if (!opened) return;
    const target = Number.parseInt(quotaTargetDraft, 10);
    if (!Number.isFinite(target) || target < 1) {
      setError("目标次数至少为 1");
      return;
    }
    setBusy(true);
    try {
      const next = await api.setQuotaConfig(opened.id, target, quotaUnitDraft.trim());
      await refreshQuotaMeta(opened.id, next);
      setQuotaTargetDraft(String(next.target));
      setQuotaUnitDraft(next.unit);
      setQuotaEditing(false);
      setError("");
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  function removeSubModule(sub: Subproject, moduleId: SubprojectModuleId) {
    saveSubModules(sub, subModules(sub).filter((id) => id !== moduleId));
  }

  function addSubModule(sub: Subproject, moduleId: SubprojectModuleId) {
    const currentModules = subModules(sub);
    if (currentModules.includes(moduleId)) {
      closeModulePicker();
      return;
    }
    saveSubModules(sub, [...currentModules, moduleId]);
  }

  const mine = current ? subs.filter((sub) => sub.projectId === current.id) : [];
  const opened = mine.find((sub) => sub.id === openSubId) ?? null;
  useLayoutEffect(() => {
    if (!desktop) return;
    const main = document.querySelector(".lf-body > main");
    if (main) main.scrollTop = openSubId != null || activeTodoId != null ? 0 : listPosition.current;
  }, [desktop, openSubId, activeTodoId, quotaHistoryOpen]);

  const openedModules = opened ? subModules(opened) : [];
  const notStarted = desktop && opened?.progress === "not_started" && opened.kind !== "periodic";
  const facts = !opened ? [] : !desktop ? subDetailFacts(opened)
    : opened.kind === "periodic" ? [repeatLabel(opened.repeatDays), opened.remindAt].filter(Boolean)
    : opened.dueAt ? ["截止 " + when(opened.dueAt)] : [];
  useLayoutEffect(() => {
    const id = addedModule.current;
    if (!id || !openedModules.includes(id)) return;
    addedModule.current = null;
    document.querySelector('.sub-detail [data-module="' + id + '"]')?.scrollIntoView({ block: "nearest" });
  }, [openedModules]);
  const availableModules = opened
    ? SUB_MODULE_CATALOG.filter((item) => {
      const kind = opened.kind === "periodic" ? "periodic" : "regular";
      return item.kinds.includes(kind) && !openedModules.includes(item.id);
    })
    : [];

  const moduleChoices = SUB_MODULE_CATALOG.filter(m =>
    m.kinds.includes(opened?.kind === "periodic" ? "periodic" : "regular"));
  const preview = moduleChoices.find(m => m.id === previewModuleId)
    ?? availableModules[0] ?? moduleChoices[0];
  const installed = openedModules.includes(preview.id);

  function moduleHideButton(moduleId: SubprojectModuleId) {
    if (!opened || desktop) return null;
    return (
      <button
        type="button"
        className="quiet module-hide"
        disabled={busy}
        onClick={() => removeSubModule(opened, moduleId)}
      >
        隐藏模块
      </button>
    );
  }

  const projectTodos = current
    ? todos.filter((item) => item.projectId === current.id && item.subprojectId == null)
    : [];
  const subTodos = opened
    ? todos.filter((item) => item.subprojectId === opened.id)
    : [];
  const openedTodo = activeTodoId != null ? todos.find((item) => item.id === activeTodoId) ?? null : null;
  const todoDetailSubs = (() => {
    const id = Number(todoDetail?.projectId);
    if (!id) return [] as Subproject[];
    return subs.filter((sub) => sub.projectId === id && (progressOf(sub) !== "done" || String(sub.id) === todoDetail?.subId));
  })();
  const activeMine = mine.filter((sub) => progressOf(sub) !== "done");
  const doneMine = mine.filter((sub) => progressOf(sub) === "done");
  const regularMine = mine.filter((sub) => sub.kind !== "periodic");
  const doingCount = regularMine.filter((sub) => progressOf(sub) === "doing").length;
  const doneCount = regularMine.filter((sub) => progressOf(sub) === "done").length;
  const nextFor = (id: number) => {
    const pending = todos.filter(t => t.subprojectId === id && t.status !== "done");
    return pending.find(t => t.id === nextIds[id]) ?? pending[0];
  };
  const historyFor = (id: number) => [
    ...logs.filter(l => l.subprojectId === id).map(l => ({at:l.createdAt, text:l.body.trim() || logStamp(l)})),
    ...todos.filter(t => t.subprojectId === id && t.status === "done" && t.completedAt)
      .map(t => ({at:t.completedAt!, text:"完成 "+t.title})),
  ].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  const openedLogs = opened
    ? logs.filter((log) => log.subprojectId === opened.id && log.kind === "work")
    : [];
  const history = desktop && opened ? historyFor(opened.id) : openedLogs.map(l => ({at:l.createdAt,text:l.body.trim()||logStamp(l)}));
  const keyProgressLogs = opened
    ? logs.filter((log) => log.subprojectId === opened.id && log.kind !== "work")
    : [];

  function pinSubTop(list: Subproject[], id: number) {
    if (!current || list[0]?.id === id) return;
    const ordered = mine.map((item) => item.id).filter((item) => item !== id);
    const insertAt = ordered.indexOf(list[0].id);
    if (insertAt < 0) return;
    ordered.splice(insertAt, 0, id);
    void run(() => api.reorderSubprojects(current.id, ordered));
  }

  const pendingBySub = new Map<number, number>();
  for (const todo of todos) {
    if (todo.subprojectId != null && todo.status !== "done") {
      pendingBySub.set(todo.subprojectId, (pendingBySub.get(todo.subprojectId) ?? 0) + 1);
    }
  }

  function renderSubRows(list: Subproject[], canPin: boolean) {
    if (desktop) return list.map((sub, index) => {
      const periodic = sub.kind === "periodic";
      const state = periodic ? (sub.status === "paused" ? "paused" : "repeat")
        : progressOf(sub) === "doing" && sub.status === "paused" ? "paused" : progressOf(sub);
      const recent = historyFor(sub.id)[0];
      const next = state === "done" ? null : nextFor(sub.id);
      const count = pendingBySub.get(sub.id) ?? 0;
      const date = periodic ? repeatLabel(sub.repeatDays) : sub.dueAt ? when(sub.dueAt) : "";
      return (
        <div key={sub.id} className={"lf-sub lf-state-" + state}>
          <button className="lf-sub-open" onClick={event => {
            listPosition.current = event.currentTarget.closest("main")?.scrollTop ?? 0;
            openSub(sub);
          }}>
            <span className="lf-state" aria-hidden>{state === "done" ? "✓" : periodic ? "↻" : ""}</span>
            <span className="lf-sub-name">{sub.name}
              {recent && <small className="studio-preview">{recent.text}</small>}
              {next && <small className="studio-preview studio-next">下一步　{next.title}</small>}
            </span>
            {count > 0 && <small>{count} 待办</small>}
          </button>
          {canPin && index > 0 && <button className="quiet lf-pin" disabled={busy} onClick={() => pinSubTop(list, sub.id)}>置顶</button>}
          <small>{date}</small>
          <select value={state} aria-label={sub.name + " 状态"} disabled={busy}
            onChange={event => {
              const next = event.target.value;
              void run(() => periodic || next === "paused"
                ? api.setSubprojectStatus(sub.id, next === "repeat" ? "active" : "paused", null)
                : api.setSubprojectProgress(sub.id, next, next === "doing" ? sub.progressPercent : null, "状态更新为"+progressLabel[next]));
            }}>
            {periodic ? <option value="repeat">重复中</option> : <>
              <option value="not_started">未开始</option>
              <option value="doing">{state === "doing" && sub.progressPercent != null ? sub.progressPercent + "%" : "进行中"}</option>
              <option value="done">已完成</option>
            </>}
            {(periodic || state === "doing" || state === "paused") && <option value="paused">已暂停</option>}
          </select>
        </div>
      );
    });
    return (
      <div className="list">
        {list.map((sub, index) => {
          const done = progressOf(sub) === "done";
          return (
            <article className={done ? "row sub-row done" : "row sub-row"} key={sub.id}>
              <button type="button" className="row-open" onClick={() => openSub(sub)}>
                <h3>{sub.name}</h3>
                <div className="sub-meta">
                  {subMetaTags(sub).map((tag) => (
                    <span className={`sub-tag ${tag.tone}`} key={`${tag.tone}-${tag.label}`}>
                      <span className="sub-tag-dot" />
                      {tag.label}
                    </span>
                  ))}
                </div>
              </button>
              <div className="actions row-tools">
                {canPin && index > 0 && (
                  <button
                    type="button"
                    className="quiet pin-top"
                    disabled={busy}
                    aria-label="置顶"
                    onClick={() => pinSubTop(list, sub.id)}
                  >
                    置顶
                  </button>
                )}
                <button
                  type="button"
                  className="quiet row-delete"
                  aria-label="删除"
                  onClick={() => { setError(""); setDeleteSub(sub); }}
                >
                  <TrashIcon />
                </button>
              </div>
            </article>
          );
        })}
      </div>
    );
  }

  function openTodoItem(item: Item) {
    setError("");
    if (onRequestOpenTodo) {
      onRequestOpenTodo(item.id);
      return;
    }
    setInternalOpenTodoId(item.id);
    setTodoDetail(detailFromTodo(item));
  }

  function closeTodoItem() {
    setError("");
    if (onRequestCloseTodo) {
      onRequestCloseTodo();
      return;
    }
    setInternalOpenTodoId(null);
    setTodoDetail(null);
  }

  async function saveTodoDetail() {
    if (activeTodoId == null || !todoDetail) return;
    const nextTitle = todoDetail.title.trim();
    if (!nextTitle || busy) return;
    setBusy(true);
    try {
      await api.saveItem({
        id: activeTodoId,
        kind: "todo",
        title: nextTitle,
        notes: todoDetail.notes.trim(),
        projectId: todoDetail.projectId ? Number(todoDetail.projectId) : null,
        subprojectId: todoDetail.subId ? Number(todoDetail.subId) : null,
        important: null,
        urgent: null,
        dueAt: todoDetail.dueAt,
        estimateMin: null,
        repeatDays: null,
        windowStart: null,
        windowEnd: null,
        graceMin: null,
        interruptAfterGrace: false,
        waitingOn: null,
        followUpAt: todoDetail.remindAt,
      });
      await load();
      window.dispatchEvent(new Event("desk-changed"));
      setError("");
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  function renderTodoRows(items: Item[]) {
    return (
      <div className="list">
        {items.map((item) => {
          const done = item.status === "done";
          return (
            <article className={done ? "row todo-row done" : "row todo-row"} key={item.id}>
              <div className="todo-check">
                <input
                  type="checkbox"
                  checked={done}
                  disabled={busy}
                  aria-label={`完成 ${item.title}`}
                  onChange={(event) => void run(() => api.setTodoDone(item.id, event.target.checked))}
                />
                <div className="todo-body">
                  <button type="button" className="todo-title todo-title-open" onClick={() => openTodoItem(item)}>
                    {item.title}
                  </button>
                  {(item.dueAt || item.followUpAt) && (
                    <span className="meta todo-meta">
                      {item.dueAt && <span>截止 {when(item.dueAt)}</span>}
                      {item.followUpAt && <span>提醒 {when(item.followUpAt)}</span>}
                    </span>
                  )}
                </div>
              </div>
              <div className="actions">
                <button type="button" className="quiet todo-link-btn" disabled={busy} onClick={() => void run(() => discard(item))}>丢掉</button>
              </div>
            </article>
          );
        })}
      </div>
    );
  }

  function renderTodoList(items: Item[], emptyText: string) {
    const openItems = items.filter((item) => item.status !== "done");
    const doneItems = items.filter((item) => item.status === "done");
    if (items.length === 0) {
      return (
        <p className="empty todo-empty">
          <span className="todo-empty-mark" aria-hidden="true" />
          <span>{emptyText}</span>
        </p>
      );
    }
    return (
      <>
        {openItems.length > 0 ? renderTodoRows(openItems) : (
          <p className="empty todo-empty">
            <span className="todo-empty-mark" aria-hidden="true" />
            <span>没有未完成的待办。</span>
          </p>
        )}
        {doneItems.length > 0 && (
          <div className="sub-group">
            <button
              type="button"
              className="sub-group-toggle"
              aria-expanded={todoDoneOpen}
              onClick={() => setTodoDoneOpen((open) => !open)}
            >
              <Chevron open={todoDoneOpen} />
              <span>已完成 · {doneItems.length}</span>
            </button>
            {todoDoneOpen && renderTodoRows(doneItems)}
          </div>
        )}
      </>
    );
  }

  if (openedTodo && todoDetail) {
    const openedDone = openedTodo.status === "done";
    const editableProjects = projects.filter((project) => project.status !== "archived");
    return (
      <section>
        <div className="project-page">
          {chromeBack && (
            <button type="button" className="back" onClick={closeTodoItem}>
              {opened ? `返回 ${opened.name}` : current ? `返回 ${current.name}` : "返回"}
            </button>
          )}
          <header className="project-header">
            <div className="project-header-top">
              <div className="project-heading">
                <h1>{openedTodo.title}</h1>
                <span className="status-chip">{openedDone ? "已完成" : "待办"}</span>
              </div>
              <div className="actions project-header-actions">
                <button
                  type="button"
                  className="quiet"
                  disabled={busy}
                  onClick={() => void run(() => api.setTodoDone(openedTodo.id, !openedDone))}
                >
                  {openedDone ? "重新打开" : "标记完成"}
                </button>
                <button
                  type="button"
                  className="quiet tree-delete"
                  disabled={busy}
                  onClick={() => void run(async () => {
                    await discard(openedTodo);
                    closeTodoItem();
                  })}
                >
                  丢掉
                </button>
              </div>
            </div>
            <ErrorText text={error} />
          </header>

          <section className="project-section">
            <div className="section-head"><h2>配置</h2></div>
            <form
              className="stack detail-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveTodoDetail();
              }}
            >
              <Field label="标题">
                <input
                  value={todoDetail.title}
                  onChange={(event) => setTodoDetail({ ...todoDetail, title: event.target.value })}
                />
              </Field>
              <Field label="备注，可空">
                <textarea
                  rows={3}
                  value={todoDetail.notes}
                  placeholder="补充说明"
                  onChange={(event) => setTodoDetail({ ...todoDetail, notes: event.target.value })}
                />
              </Field>
              <DateTimeField
                label="截止时间，可空"
                value={todoDetail.dueAt ?? ""}
                emptyText="未设置，点这里选择"
                onChange={(value) => setTodoDetail({ ...todoDetail, dueAt: value || null })}
              />
              <DateTimeField
                label="提醒时间，可空"
                value={todoDetail.remindAt ?? ""}
                emptyText="未设置，点这里选择"
                onChange={(value) => setTodoDetail({ ...todoDetail, remindAt: value || null })}
              />
              <Field label="挂靠项目">
                <select
                  value={todoDetail.projectId}
                  onChange={(event) => setTodoDetail({ ...todoDetail, projectId: event.target.value, subId: "" })}
                >
                  <option value="">不挂项目</option>
                  {editableProjects.map((project) => (
                    <option key={project.id} value={project.id}>{project.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="挂靠子任务，可空">
                <select
                  value={todoDetail.subId}
                  disabled={!todoDetail.projectId}
                  onChange={(event) => setTodoDetail({ ...todoDetail, subId: event.target.value })}
                >
                  <option value="">{todoDetail.projectId ? "整个项目" : "先选项目"}</option>
                  {todoDetailSubs.map((sub) => (
                    <option key={sub.id} value={sub.id}>{sub.name}</option>
                  ))}
                </select>
              </Field>
              <div className="actions" style={{ justifyContent: "flex-start" }}>
                <button className="primary" type="submit" disabled={busy || !todoDetail.title.trim()}>
                  {busy ? "正在保存…" : "保存"}
                </button>
              </div>
            </form>
          </section>
        </div>
      </section>
    );
  }

  return (
    <section>
      {!current && (
        <>
          <h1>项目</h1>
          <p className="lead">在左侧选择一个项目，或点「新建项目」。</p>
          <ErrorText text={error} />
          {!error && <Empty text={projects.filter((project) => project.status !== "archived").length === 0 ? "还没有项目。在左侧新建一条。" : "还没有选中项目。"} />}
        </>
      )}
      {current && !opened && (
        <div className="project-page lf-project">
          <header className="project-header">
            <div className="project-header-top">
              <div className="project-heading">
                <h1>{current.name}</h1>
                {!editingProject && (
                  <button
                    type="button"
                    className="project-edit-icon"
                    aria-label="修改项目信息"
                    title="修改项目信息"
                    onClick={() => {
                      setProjectNameDraft(current.name);
                      setProjectOutcomeDraft(current.outcome ?? "");
                      setEditingProject(true);
                      setError("");
                    }}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M4 20h4.5L19 9.5 14.5 5 4 15.5V20z" />
                      <path d="M13.2 6.3l4.5 4.5" />
                    </svg>
                  </button>
                )}
              </div>
              {desktop && !editingProject && <button className="primary" onClick={openCreate}>＋ 新子任务</button>}
            </div>
            {editingProject ? (
              <form
                className="stack detail-form project-info-edit"
                onSubmit={(event) => {
                  event.preventDefault();
                  const nextName = projectNameDraft.trim();
                  if (!nextName) return;
                  void run(async () => {
                    await api.updateProject(current.id, nextName, projectOutcomeDraft.trim());
                    setEditingProject(false);
                  });
                }}
              >
                <Field label="名称">
                  <input
                    autoFocus
                    value={projectNameDraft}
                    onChange={(event) => setProjectNameDraft(event.target.value)}
                  />
                </Field>
                <Field label="项目描述">
                  <textarea
                    rows={3}
                    value={projectOutcomeDraft}
                    placeholder="补充目标或说明，可空"
                    onChange={(event) => setProjectOutcomeDraft(event.target.value)}
                  />
                </Field>
                <div className="actions">
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => {
                      setEditingProject(false);
                      setError("");
                    }}
                  >
                    取消
                  </button>
                  {desktop && <button type="button" className="quiet tree-delete" onClick={() => onAskDelete(current)}>删除项目</button>}
                  <button className="primary" type="submit" disabled={busy || !projectNameDraft.trim()}>
                    保存
                  </button>
                </div>
              </form>
            ) : desktop ? null : (
              <>
                <p className="lead">{current.outcome || "还没有写描述。"}</p>
                <div className="facts">
                  <span>建立于 {when(current.createdAt)}</span>
                  <span>子任务 {mine.length}</span>
                  <span>未完成 {doingCount + regularMine.filter((sub) => progressOf(sub) === "not_started").length}</span>
                  <span>已完成 {doneCount}</span>
                </div>
              </>
            )}
            <ErrorText text={error} />
          </header>


          <section className="project-section">
            {!desktop && <div className="section-head">
              <h2>子任务</h2>
              <span className="section-count">{mine.length}</span>
            </div>}
            {mine.length === 0 ? (
              <Empty text="还没有子任务。" />
            ) : (
              <>
                <div className="sub-group">
                  {!desktop && <div className="sub-group-label">未完成 · {activeMine.length}</div>}
                  {!desktop && activeMine.length === 0 ? <Empty text="没有未完成的子任务。" /> : renderSubRows(activeMine, true)}
                </div>
                {doneMine.length > 0 && (
                  <div className="sub-group">
                    <button
                      type="button"
                      className="sub-group-toggle"
                      aria-expanded={doneOpen}
                      onClick={() => setDoneOpen((open) => !open)}
                    >
                      <Chevron open={doneOpen} />
                      <span>已完成 · {doneMine.length}</span>
                    </button>
                    {doneOpen && renderSubRows(doneMine, false)}
                  </div>
                )}
              </>
            )}
            {!desktop && <button type="button" className="add-inline" onClick={openCreate}>+ 新建子任务</button>}
          </section>

          {!desktop && <section className="project-section">
            <div className="section-head">
              <h2>待办</h2>
              <span className="section-count">{projectTodos.filter((item) => item.status !== "done").length}</span>
            </div>
            {renderTodoList(projectTodos, "还没有挂在本项目的待办。")}
          </section>}

          {!desktop && <ProjectBlocked projectId={current.id} revision={revision} />}
          {isAndroid() && (
            <div className="project-danger-zone">
              <button type="button" className="quiet project-delete" onClick={() => onAskDelete(current)}>
                删除项目
              </button>
            </div>
          )}
        </div>
      )}
      {current && opened && quotaHistoryOpen && (
        <div className="project-page sub-detail quota-history-page">
          {chromeBack && (
            <button
              type="button"
              className="back"
              onClick={closeQuotaHistoryPage}
            >
              返回 {opened.name}
            </button>
          )}
          <header className="project-header">
            <div className="project-header-top">
              <div className="project-heading">
                <h1>份量记录</h1>
              </div>
            </div>
            <p className="lead">「{opened.name}」按天完成情况</p>
          </header>
          <ErrorText text={error} />
          {quotaRecords.length === 0 ? (
            <Empty text="还没有份量记录。" />
          ) : (
            <ul className="quota-record-list">
              {quotaRecords.map((day) => {
                const target = quota?.target ?? 8;
                const unitLabel = (quota?.unit ?? "").trim() || "次";
                const done = day.count >= target;
                return (
                  <li key={day.day} className={done ? "quota-record-row is-done" : "quota-record-row"}>
                    <div className="quota-record-main">
                      <strong>{formatQuotaDayLabel(day.day, quota?.today ?? day.day)}</strong>
                      <span className="meta">{day.day}</span>
                    </div>
                    <span className="quota-record-count">
                      {day.count}/{target} {unitLabel}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      {current && opened && !quotaHistoryOpen && (
        <div className="project-page sub-detail">
          {chromeBack && (
            <button
              type="button"
              className="back"
              onClick={() => {
                if (onRequestCloseSub) onRequestCloseSub();
                else setInternalOpenSubId(null);
              }}
            >
              返回 {current.name}
            </button>
          )}
          <header className="project-header">
            <div className="project-header-top">
              <div className="project-heading">
                <h1>{opened.name}</h1>
                <span
                  className={`status-chip status-${
                    notStarted ? "not_started" : opened.status === "paused"
                      ? "paused"
                      : opened.kind === "periodic"
                        ? "periodic"
                        : progressOf(opened)
                  }`}
                >
                  {notStarted ? "未开始" : opened.status === "paused"
                    ? "暂停"
                    : opened.kind === "periodic"
                      ? "周期性"
                      : (progressLabel[progressOf(opened)] ?? subStatus[opened.status])}
                </span>
              </div>
              <div className="actions project-header-actions">
                {desktop && (<button className="quiet" aria-label="管理模块" title="预览与管理模块" onClick={() => { setError(""); setModulePickerOpen(true); }}>＋ 模块</button>)}
                {opened.kind !== "periodic" && (
                  <button type="button" className="quiet" onClick={() => setLogsOpen(true)}>
                    工作记录{history.length > 0 ? ` · ${history.length}` : ""}
                  </button>
                )}
                {opened.status === "paused" && (
                  <button
                    type="button"
                    onClick={() => {
                      void run(async () => {
                        if (opened.kind === "periodic") {
                          await api.setSubprojectStatus(opened.id, "active", null);
                        } else {
                          const percent = opened.progressPercent;
                          await api.setSubprojectProgress(opened.id, "doing", percent, desktop ? "进度更新至 "+(percent??0)+"%" : null);
                          setProgressForm({
                            progress: "doing",
                            progressPercent: String(percent ?? 0),
                            log: "",
                          });
                        }
                      });
                    }}
                  >
                    {notStarted ? "开始" : "继续进行"}
                  </button>
                )}
                {opened.status === "active" && (
                  <button type="button" className="quiet" onClick={() => void run(() => api.setSubprojectStatus(opened.id, "paused", null))}>
                    暂停
                  </button>
                )}
                {!editingInfo && (
                  <button type="button" className="quiet" onClick={beginEditInfo}>修改</button>
                )}
                {(!desktop || editingInfo) && <button type="button" className="quiet tree-delete" onClick={() => { setError(""); setDeleteSub(opened); }}>删除</button>}
              </div>
            </div>
            {editingInfo ? (
              <form
                className="stack detail-form sub-info-edit"
                onSubmit={(event) => {
                  event.preventDefault();
                  const target = opened;
                  const nextName = nameDraft.trim();
                  const nextDescription = descriptionDraft.trim();
                  if (!nextName) return;
                  if (target.kind === "periodic" && !repeatDaysDraft.split(",").some((day) => day.trim())) {
                    setError("周期性任务要选重复日期");
                    return;
                  }
                  void run(async () => {
                    const nameChanged = nextName !== target.name;
                    const descChanged = nextDescription !== (target.description ?? "").trim();
                    if (nameChanged || descChanged) {
                      await api.updateSubproject(target.id, nextName, nextDescription);
                    }
                    if (target.kind === "periodic") {
                      const nextRepeat = repeatDaysDraft;
                      const prevRepeat = target.repeatDays || "";
                      if (nextRepeat !== prevRepeat) {
                        await api.setSubprojectRepeat(target.id, nextRepeat);
                      }
                      const enabled = remindDraft.enabled;
                      const time = remindDraft.time;
                      const prevEnabled = target.remindAt != null;
                      const prevTime = target.remindAt ?? "09:00";
                      if (enabled !== prevEnabled || (enabled && time !== prevTime)) {
                        await api.setSubprojectReminder(target.id, enabled, enabled ? time : null);
                      }
                    } else {
                      const nextQuadrant = parseQuadrant(quadrantDraft);
                      const prevQuadrant = quadrantValue(target.important, target.urgent);
                      if (nextQuadrant && quadrantDraft !== prevQuadrant) {
                        await api.setSubprojectQuadrant(target.id, nextQuadrant.important, nextQuadrant.urgent);
                      }
                      const nextDue = dueAtDraft || null;
                      const prevDue = target.dueAt || null;
                      if (nextDue !== prevDue) {
                        await api.setSubprojectDue(target.id, nextDue);
                      }
                    }
                  });
                }}
              >
                <Field label="子任务名称">
                  <input value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} />
                </Field>
                <Field label="任务描述">
                  <textarea
                    rows={3}
                    value={descriptionDraft}
                    placeholder="补充说明、验收要点或背景，可空"
                    onChange={(event) => setDescriptionDraft(event.target.value)}
                  />
                </Field>
                {opened.kind === "periodic" ? (
                  <>
                    <Field label="周期性">
                      <DayChecks value={repeatDaysDraft} onChange={setRepeatDaysDraft} />
                    </Field>
                    <label className="check-line">
                      <span>定时提醒</span>
                      <input
                        type="checkbox"
                        checked={remindDraft.enabled}
                        onChange={(event) => setRemindDraft({ ...remindDraft, enabled: event.target.checked })}
                      />
                    </label>
                    {remindDraft.enabled && (
                      <TimeField
                        label="提醒时间"
                        value={remindDraft.time}
                        onChange={(time) => setRemindDraft({ ...remindDraft, time })}
                      />
                    )}
                  </>
                ) : (
                  <>
                    <Field label="四象限">
                      <select value={quadrantDraft} onChange={(event) => setQuadrantDraft(event.target.value)}>
                        <option value="" disabled>选择四象限</option>
                        {QUADRANT_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                      </select>
                    </Field>
                    <DateTimeField
                      label="截止时间，可空"
                      value={dueAtDraft}
                      emptyText="未设置，点这里选择"
                      onChange={setDueAtDraft}
                    />
                  </>
                )}
                <div className="actions" style={{ justifyContent: "flex-start" }}>
                  <button className="primary" type="submit" disabled={busy || !nameDraft.trim()}>
                    {busy ? "正在保存…" : "保存"}
                  </button>
                  <button type="button" className="quiet" onClick={cancelEditInfo}>
                    取消
                  </button>
                </div>
              </form>
            ) : (
              <>
                {opened.description.trim() ? (
                  <p className="project-desc">{opened.description}</p>
                ) : desktop ? null : (
                  <button type="button" className="quiet add-desc" onClick={beginEditInfo}>
                    添加描述
                  </button>
                )}
                <div className="facts">
                  {facts.map((fact) => (
                    <span key={fact}>{fact}</span>
                  ))}
                </div>
              </>
            )}
            <ErrorText text={error} />
          </header>

          {desktop && opened.status !== "done" && subTodos.some(t=>t.status!=="done") && (
            <label className="studio-step">下一步
              <select aria-label="指定下一步" value={nextFor(opened.id)?.id} onChange={e=>{
                const next={...nextIds,[opened.id]:Number(e.target.value)};
                setNextIds(next);
                localStorage.setItem("lf.next",JSON.stringify(next));
              }}>
                {subTodos.filter(t=>t.status!=="done").map(t=><option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
            </label>
          )}
          {desktop && modulePickerOpen && (
            <Dialog title="管理模块" onClose={closeModulePicker}>
              <div className="lf-module-browser">
                <div className="lf-modules" role="group" aria-label="选择模块预览">
                  {moduleChoices.map(m => (
                    <button type="button" key={m.id} aria-pressed={m.id === preview.id}
                      disabled={busy} onClick={() => setPreviewModuleId(m.id)}>
                      {m.label}
                      {openedModules.includes(m.id) && <small aria-label="已添加">✓</small>}
                    </button>
                  ))}
                </div>
                <div className="lf-example">
                  <div className="lf-example-heading" aria-live="polite">
                    <strong>{preview.label}</strong><small>示例预览</small>
                  </div>
                  <p>{MODULE_HINTS[preview.id]}</p>
                  <div className="module-preview" inert key={preview.id}>
                    {renderModulePreview(preview.id)}
                  </div>
                  <ErrorText text={error} />
                </div>
              </div>
              <div className="lf-module-actions">
                <small>{installed ? "已添加，隐藏后仍保留内容" : "示例内容不会写入子任务"}</small>
                <button type="button" className="quiet" onClick={closeModulePicker}>关闭</button>
                <button type="button" className={installed ? "" : "primary"} disabled={busy}
                  onClick={() => installed ? removeSubModule(opened, preview.id) : addSubModule(opened, preview.id)}>
                  {busy ? "保存中…" : installed ? "隐藏模块" : "添加模块"}
                </button>
              </div>
            </Dialog>
          )}
          {openedModules.map((moduleId) => {
            const foldKey = opened.id + ":" + moduleId;
            const collapsed = desktop && !!folded[foldKey];
            const moduleProps = desktop ? {
              "data-folded": collapsed,
              "data-target": dropTarget === moduleId,
            } : {};
            function moveModule(dest?:SubprojectModuleId) {
              if (!opened || !dest || dest===moduleId || busy) return;
              const order=openedModules.filter(id=>id!==moduleId);
              order.splice(openedModules.indexOf(dest),0,moduleId);
              saveSubModules(opened,order);
            }
            function moduleAt(e:ReactPointerEvent<HTMLButtonElement>){
              const el=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>("[data-module]");
              return openedModules.find(id=>id===el?.dataset.module);
            }
            const handle = desktop && <>
              <button type="button" className="quiet studio-grip" title="拖动排序，或按上下方向键移动"
                aria-label={"移动"+SUB_MODULE_CATALOG.find(m=>m.id===moduleId)?.label}
                onKeyDown={e=>{
                  if(e.key!=="ArrowUp" && e.key!=="ArrowDown")return;
                  e.preventDefault();
                  moveModule(openedModules[openedModules.indexOf(moduleId)+(e.key==="ArrowUp"?-1:1)]);
                }}
                onPointerDown={e=>{
                  if(e.button!==0)return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={e=>{
                  if(!e.currentTarget.hasPointerCapture(e.pointerId))return;
                  const main=e.currentTarget.closest("main");
                  if(main && e.clientY>main.getBoundingClientRect().bottom-42)main.scrollTop+=16;
                  if(main && e.clientY<main.getBoundingClientRect().top+42)main.scrollTop-=16;
                  setDropTarget(moduleAt(e)??null);
                }}
                onLostPointerCapture={()=>setDropTarget(null)}
                onPointerUp={e=>{
                  if(e.currentTarget.hasPointerCapture(e.pointerId))moveModule(moduleAt(e));
                  setDropTarget(null);
                }}>⠿</button>
              <button className="quiet studio-fold" type="button" aria-expanded={!collapsed}
                aria-label={(collapsed?"展开":"折叠")+SUB_MODULE_CATALOG.find(m=>m.id===moduleId)?.label}
                onClick={()=>{
                  const next={...folded,[foldKey]:!collapsed};
                  localStorage.setItem("lf.fold",JSON.stringify(next));
                  setFolded(next);
                }}>{collapsed?"›":"⌄"}</button>
            </>;
            if (moduleId === "progress") {
              return (
                <section className="project-section module-section" data-module={moduleId} key={moduleId} {...moduleProps}>
                  <div className="section-head">
                    {handle}
                    <h2>进度</h2>
                    {moduleHideButton("progress")}
                    {desktop && <button className="quiet section-edit" onClick={()=>setEditProgress(!editProgress)}>
                      {editProgress?"收起编辑":progressLabel[progressOf(opened)]+(opened.progressPercent==null?"":" "+opened.progressPercent+"%")+"　修改"}
                    </button>}
                  </div>
                  {desktop && !editProgress && <div className="studio-track"><div style={{width:(progressOf(opened)==="done"?100:opened.progressPercent??0)+"%"}}/></div>}
                  <div className={"stack detail-form progress-form"+(desktop&&!editProgress?" studio-hidden":"")}>
                    <div className="progress-status">
                      <Field label="状态">
                        <select
                          value={progressForm.progress}
                          disabled={busy}
                          onChange={(event) => {
                            const progress = event.target.value;
                            let nextPercent = progressForm.progressPercent;
                            if (progress === "doing" && nextPercent.trim() === "") nextPercent = "0";
                            setProgressForm((prev) => ({
                              ...prev,
                              progress,
                              progressPercent: progress === "doing" && prev.progressPercent.trim() === ""
                                ? "0"
                                : prev.progressPercent,
                            }));
                            const percent = progress === "doing"
                              ? Math.max(0, Math.min(100, Number(nextPercent) || 0))
                              : null;
                            void run(async () => {
                              await api.setSubprojectProgress(opened.id, progress, percent, desktop ? "状态更新为"+progressLabel[progress] : null);
                            });
                          }}
                        >
                          <option value="not_started">未开始</option>
                          <option value="doing">进行中</option>
                          <option value="done">已完成</option>
                        </select>
                      </Field>
                      {progressForm.progress === "doing" && (
                        <PercentSlider
                          value={Number(progressForm.progressPercent) || 0}
                          onChange={(value) => setProgressForm((prev) => ({ ...prev, progressPercent: String(value) }))}
                          onCommit={(value) => {
                            const percent = Math.max(0, Math.min(100, value));
                            setProgressForm((prev) => ({ ...prev, progressPercent: String(percent) }));
                            void run(async () => {
                              await api.setSubprojectProgress(opened.id, "doing", percent, desktop ? "进度更新至 "+(percent??0)+"%" : null);
                            });
                          }}
                        />
                      )}
                    </div>
                    <Field label="工作日志，可空">
                      <div className="log-with-save">
                        <textarea
                          className="log-input"
                          rows={1}
                          placeholder="这次做了什么，可留空"
                          value={progressForm.log}
                          onChange={(event) => setProgressForm((prev) => ({ ...prev, log: event.target.value }))}
                        />
                        {progressForm.log.trim() !== "" && (
                          <button
                            type="button"
                            className="primary"
                            disabled={busy}
                            onClick={() => {
                              const body = progressForm.log.trim();
                              if (!body) return;
                              const progress = progressForm.progress;
                              const percent = progress === "doing"
                                ? Math.max(0, Math.min(100, Number(progressForm.progressPercent) || 0))
                                : null;
                              void run(async () => {
                                await api.setSubprojectProgress(opened.id, progress, percent, body);
                                setProgressForm((prev) => ({ ...prev, log: "" }));
                              });
                            }}
                          >
                            {busy ? "保存中…" : "保存"}
                          </button>
                        )}
                      </div>
                    </Field>
                  </div>
                </section>
              );
            }
            if (moduleId === "key_progress") {
              return (
                <section className="project-section module-section" data-module={moduleId} key={moduleId} {...moduleProps}>
                  <div className="section-head">
                    {handle}
                    <h2>关键进展</h2>
                    {moduleHideButton("key_progress")}
                    <div className="section-tools">
                      <button
                        type="button"
                        className="quiet section-edit"
                        onClick={() => {
                          setUpdateDraft("");
                          setKeyProgressOpen(true);
                        }}
                      >
                        追加
                      </button>
                    </div>
                  </div>
                  <div className="detail-form progress-section">
                  {(() => {
                    const chain = keyProgressLogs.slice().reverse();
                    if (chain.length === 0) {
                      return <Empty text="还没有关键进展。点右上角「追加」写一条。" />;
                    }
                    return (
                      <div className="progress-chain">
                        {chain.map((log, index) => (
                          <div className="progress-chain-item" key={log.id}>
                            {index > 0 && <span className="progress-arrow" aria-hidden>→</span>}
                            {editingLogId === log.id ? (
                              <form
                                className="progress-step progress-step-edit"
                                onSubmit={(event) => {
                                  event.preventDefault();
                                  const body = editingLogBody.trim();
                                  if (!body) return;
                                  void run(async () => {
                                    await api.updateWorkLog(log.id, body);
                                    setEditingLogId(null);
                                    setEditingLogBody("");
                                  });
                                }}
                              >
                                <textarea
                                  className="log-input"
                                  rows={1}
                                  value={editingLogBody}
                                  onChange={(event) => setEditingLogBody(event.target.value)}
                                  aria-label="编辑关键进展"
                                />
                                <div className="actions log-actions">
                                  <button className="primary" type="submit" disabled={busy || !editingLogBody.trim()}>保存</button>
                                  <button type="button" className="quiet" onClick={() => { setEditingLogId(null); setEditingLogBody(""); }}>取消</button>
                                  <button
                                    type="button"
                                    className="quiet tree-delete"
                                    onClick={() => {
                                      void run(async () => {
                                        await api.deleteWorkLog(log.id);
                                        setEditingLogId(null);
                                        setEditingLogBody("");
                                      });
                                    }}
                                  >
                                    删除
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <button
                                type="button"
                                className="progress-step"
                                title={logStamp(log)}
                                onClick={() => {
                                  setEditingLogId(log.id);
                                  setEditingLogBody(log.body);
                                }}
                              >
                                <span className="progress-step-time">{when(log.createdAt)}</span>
                                <span className="progress-step-body">{log.body.trim() || "（无文字）"}</span>
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                  </div>
                </section>
              );
            }
            if (moduleId === "ideas") {
              return (
                <section className="project-section module-section" data-module={moduleId} key={moduleId} {...moduleProps}>
                  <div className="section-head">
                    {handle}
                    <h2>灵感标签板</h2>
                    <span className="section-count">{ideaTags.length}</span>
                    {moduleHideButton("ideas")}
                  </div>
                  <div className="idea-board-palette" role="group" aria-label="添加灵感标签">
                    {IDEA_TAG_COLORS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        className={`idea-swatch idea-color-${option.value}${placingIdea?.color === option.value ? " selected" : ""}`}
                        disabled={busy}
                        title={`添加${option.label}便签`}
                        aria-label={`添加${option.label}便签`}
                        aria-pressed={placingIdea?.color === option.value}
                        onClick={() => startPlacingIdea(option.value)}
                      />
                    ))}
                    {placingIdea && (
                      <span className="idea-board-hint-inline">点板上放下，Esc 取消</span>
                    )}
                  </div>
                  <div
                    ref={ideaBoardRef}
                    className={`idea-board${placingIdea ? " placing" : ""}${draggingIdeaId != null ? " dragging" : ""}`}
                    onPointerMove={(event) => {
                      if (!placingIdea) return;
                      const board = ideaBoardRef.current;
                      if (!board) return;
                      setPlacingPos(ideaBoardPercent(board, event.clientX, event.clientY));
                    }}
                    onPointerDown={(event) => {
                      if (!placingIdea || event.button !== 0) return;
                      if ((event.target as HTMLElement).closest(".idea-card")) return;
                      event.preventDefault();
                      void placeIdeaAt(event.clientX, event.clientY);
                    }}
                  >
                    {ideaTags.length === 0 && !placingIdea && (
                      <div className="idea-board-empty">点上方色块贴一张灵感</div>
                    )}
                    {ideaTags.map((tag) => (
                      <div
                        key={tag.id}
                        className={`idea-card idea-color-${tag.color}${draggingIdeaId === tag.id ? " dragging" : ""}${focusIdeaId === tag.id ? " editing" : ""}`}
                        style={{
                          left: `${tag.posX}%`,
                          top: `${tag.posY}%`,
                          zIndex: draggingIdeaId === tag.id || focusIdeaId === tag.id ? 999 : Math.max(1, tag.zIndex),
                        }}
                        onPointerDown={(event) => beginIdeaDrag(tag, event)}
                        onDoubleClick={(event) => {
                          if ((event.target as HTMLElement).closest("button")) return;
                          setFocusIdeaId(tag.id);
                        }}
                      >
                        <button
                          type="button"
                          className="idea-card-delete"
                          aria-label="删除便签"
                          onClick={() => {
                            void run(async () => {
                              await api.deleteIdeaTag(tag.id);
                              ideaSavedBodyRef.current.delete(tag.id);
                              setIdeaTags((tags) => tags.filter((item) => item.id !== tag.id));
                              if (focusIdeaId === tag.id) setFocusIdeaId(null);
                            });
                          }}
                        >
                          <span aria-hidden>×</span>
                        </button>
                        {focusIdeaId === tag.id ? (
                          <textarea
                            className="idea-card-body"
                            rows={2}
                            placeholder="写点灵感…"
                            value={tag.body}
                            aria-label="灵感内容"
                            ref={(node) => {
                              if (node) ideaInputRefs.current.set(tag.id, node);
                              else ideaInputRefs.current.delete(tag.id);
                            }}
                            onChange={(event) => {
                              const body = event.target.value;
                              setIdeaTags((tags) => tags.map((item) => (
                                item.id === tag.id ? { ...item, body } : item
                              )));
                            }}
                            onBlur={(event) => {
                              const body = event.target.value;
                              setFocusIdeaId(null);
                              saveIdeaBody(tag.id, tag.color, body);
                            }}
                            onPointerDown={(event) => event.stopPropagation()}
                            onKeyDown={(event) => {
                              if (event.key === "Escape") {
                                event.currentTarget.blur();
                              }
                            }}
                          />
                        ) : (
                          <div className={`idea-card-body${tag.body.trim() ? "" : " empty"}`}>
                            {tag.body.trim() || "写点灵感…"}
                          </div>
                        )}
                      </div>
                    ))}
                    {placingIdea && (
                      <div
                        className={`idea-card idea-color-${placingIdea.color} ghost`}
                        style={{ left: `${placingPos.x}%`, top: `${placingPos.y}%`, zIndex: 1000 }}
                      >
                        <span className="idea-card-body">写点灵感…</span>
                      </div>
                    )}
                  </div>
                </section>
              );
            }
            if (moduleId === "todos") {
              const openTodoCount = subTodos.filter((item) => item.status !== "done").length;
              return (
                <section className="project-section module-section" data-module={moduleId} key={moduleId} {...moduleProps}>
                  <div className="section-head">
                    {handle}
                    <h2>待办</h2>
                    <span className="section-count">{openTodoCount}</span>
                    {moduleHideButton("todos")}
                  </div>
                  <form
                    className="todo-compose"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const nextTitle = subTodoTitle.trim();
                      if (!nextTitle || !opened || !current) return;
                      void run(async () => {
                        await api.saveItem({
                          kind: "todo",
                          title: nextTitle,
                          notes: "",
                          projectId: current.id,
                          subprojectId: opened.id,
                          important: null,
                          urgent: null,
                          dueAt: null,
                          estimateMin: null,
                          repeatDays: null,
                          windowStart: null,
                          windowEnd: null,
                          graceMin: null,
                          interruptAfterGrace: false,
                          waitingOn: null,
                          followUpAt: null,
                        });
                        setSubTodoTitle("");
                      });
                    }}
                  >
                    <div className="todo-compose-main">
                      <input
                        value={subTodoTitle}
                        placeholder="给这条子任务加一条待办"
                        onChange={(event) => setSubTodoTitle(event.target.value)}
                        aria-label="子任务待办标题"
                      />
                      <button className="primary" type="submit" disabled={busy || !subTodoTitle.trim()}>
                        添加
                      </button>
                    </div>
                  </form>
                  {(!desktop || subTodos.length > 0) && renderTodoList(subTodos, "还没有挂在这条子任务上的待办。")}
                </section>
              );
            }
            if (moduleId === "notes") {
              const notesText = (opened.notes ?? "").trim();
              return (
                <section className="project-section module-section" data-module={moduleId} key={moduleId} {...moduleProps}>
                  <div className="section-head">
                    {handle}
                    <h2>备注</h2>
                    {moduleHideButton("notes")}
                    {!editingNotes && (
                      <div className="section-tools">
                        <button
                          type="button"
                          className="quiet section-edit"
                          disabled={busy}
                          onClick={() => {
                            setNotesDraft(opened.notes ?? "");
                            setEditingNotes(true);
                          }}
                        >
                          {notesText ? "修改" : "填写"}
                        </button>
                      </div>
                    )}
                  </div>
                  {editingNotes ? (
                    <div className="stack detail-form">
                      <textarea
                        className="log-input module-textarea"
                        rows={5}
                        placeholder="方案、链接、临时想法…写在这里"
                        value={notesDraft}
                        onChange={(event) => setNotesDraft(event.target.value)}
                        aria-label="备注"
                        autoFocus
                      />
                      <div className="actions">
                        <button
                          type="button"
                          className="quiet"
                          disabled={busy}
                          onClick={() => {
                            setNotesDraft(opened.notes ?? "");
                            setEditingNotes(false);
                          }}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="primary"
                          disabled={busy || notesDraft === (opened.notes ?? "")}
                          onClick={() => {
                            void run(async () => {
                              await api.setSubprojectNotes(opened.id, notesDraft);
                            });
                          }}
                        >
                          {busy ? "保存中…" : "保存"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className={`module-readonly${notesText ? "" : " is-empty"}`}>
                      {notesText || "暂无内容"}
                    </div>
                  )}
                </section>
              );
            }
            if (moduleId === "attachments") {
              return (
                <section className="project-section module-section" data-module={moduleId} key={moduleId} {...moduleProps}>
                  <div className="section-head">
                    {handle}
                    <h2>附件</h2>
                    <span className="section-count">{attachments.length}</span>
                    {moduleHideButton("attachments")}
                    {!addingAttachment && (
                      <div className="section-tools">
                        <button
                          type="button"
                          className="quiet section-edit"
                          disabled={busy}
                          onClick={() => setAddingAttachment(true)}
                        >
                          添加
                        </button>
                      </div>
                    )}
                  </div>
                  {addingAttachment && (
                    <form
                      className="attachment-compose"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const title = attachmentForm.title.trim();
                        const target = attachmentForm.target.trim();
                        if (!target) return;
                        void run(async () => {
                          const created = await api.addSubprojectAttachment(opened.id, title, target);
                          setAttachments((rows) => [...rows, created]);
                          setAttachmentForm({ title: "", target: "" });
                          setAddingAttachment(false);
                        });
                      }}
                    >
                      <input
                        value={attachmentForm.title}
                        placeholder="名称，可空"
                        onChange={(event) => setAttachmentForm((prev) => ({ ...prev, title: event.target.value }))}
                        aria-label="附件名称"
                      />
                      <input
                        value={attachmentForm.target}
                        placeholder="网址或本地路径"
                        onChange={(event) => setAttachmentForm((prev) => ({ ...prev, target: event.target.value }))}
                        aria-label="附件地址"
                        required
                        autoFocus
                      />
                      <button className="primary" type="submit" disabled={busy || !attachmentForm.target.trim()}>
                        添加
                      </button>
                      <button
                        type="button"
                        className="quiet"
                        disabled={busy}
                        onClick={() => {
                          setAttachmentForm({ title: "", target: "" });
                          setAddingAttachment(false);
                        }}
                      >
                        取消
                      </button>
                    </form>
                  )}
                  {attachments.length === 0 && !addingAttachment ? (
                    <div className="module-readonly is-empty">暂无附件</div>
                  ) : attachments.length > 0 ? (
                    <ul className="attachment-list">
                      {attachments.map((item) => (
                        <li key={item.id} className="attachment-row">
                          <div className="attachment-meta">
                            <strong>{item.title}</strong>
                            <span title={item.target}>{item.target}</span>
                          </div>
                          <div className="actions row-tools">
                            <button
                              type="button"
                              className="quiet"
                              disabled={busy}
                              onClick={() => {
                                void api.openSubprojectAttachment(item.id)
                                  .then(() => setError(""))
                                  .catch((reason) => setError(message(reason)));
                              }}
                            >
                              打开
                            </button>
                            <button
                              type="button"
                              className="quiet tree-delete"
                              disabled={busy}
                              onClick={() => {
                                void run(async () => {
                                  await api.deleteSubprojectAttachment(item.id);
                                  setAttachments((rows) => rows.filter((row) => row.id !== item.id));
                                });
                              }}
                            >
                              删除
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              );
            }
            if (moduleId === "daily_quota") {
              const target = quota?.target ?? 8;
              const count = quota?.todayCount ?? 0;
              const unit = (quota?.unit ?? "").trim();
              const unitLabel = unit || "次";
              const remain = Math.max(target - count, 0);
              const useStars = target <= QUOTA_STAR_LIMIT;
              const recent = quota?.history ?? [];
              const todayKey = quota?.today ?? "";
              return (
                <section className="project-section module-section" data-module={moduleId} key={moduleId} {...moduleProps}>
                  <div className="section-head">
                    {handle}
                    <h2>今日份量</h2>
                    <span className="section-count">{count}/{target}</span>
                    <button
                      type="button"
                      className="quiet section-edit"
                      disabled={busy}
                      onClick={() => {
                        if (quota) {
                          setQuotaTargetDraft(String(quota.target));
                          setQuotaUnitDraft(quota.unit);
                        }
                        setQuotaEditing((value) => !value);
                      }}
                    >
                      {quotaEditing ? "收起设置" : "设置"}
                    </button>
                    {moduleHideButton("daily_quota")}
                  </div>
                  {quotaEditing && (
                    <div className="stack detail-form quota-config">
                      <div className="quota-config-row">
                        <Field label="每天目标">
                          <input
                            type="number"
                            min={1}
                            max={99}
                            value={quotaTargetDraft}
                            onChange={(event) => setQuotaTargetDraft(event.target.value)}
                          />
                        </Field>
                        <Field label="单位，可空">
                          <input
                            value={quotaUnitDraft}
                            placeholder="杯 / 组 / 次"
                            maxLength={8}
                            onChange={(event) => setQuotaUnitDraft(event.target.value)}
                          />
                        </Field>
                      </div>
                      <div className="actions">
                        <button type="button" className="primary" disabled={busy} onClick={() => void saveQuotaConfig()}>
                          保存
                        </button>
                        <button
                          type="button"
                          className="quiet"
                          disabled={busy}
                          onClick={() => {
                            if (quota) {
                              setQuotaTargetDraft(String(quota.target));
                              setQuotaUnitDraft(quota.unit);
                            }
                            setQuotaEditing(false);
                          }}
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  )}
                  <p className="quota-summary">
                    已完成 {count} {unitLabel}
                    {remain > 0 ? ` · 还剩 ${remain}` : " · 今天已满"}
                  </p>
                  {useStars ? (
                    <div className="quota-stars" role="group" aria-label={`今日进度 ${count}/${target}`}>
                      {Array.from({ length: target }, (_, index) => {
                        const filled = index < count;
                        return (
                          <button
                            key={index}
                            type="button"
                            className={filled ? "quota-star is-filled" : "quota-star"}
                            aria-pressed={filled}
                            aria-label={filled ? `设为 ${index} ${unitLabel}` : `设为 ${index + 1} ${unitLabel}`}
                            disabled={busy || !quota}
                            onClick={() => void applyQuotaCount(filled && count === index + 1 ? index : index + 1)}
                          >
                            <QuotaStarIcon filled={filled} />
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="quota-counter">
                      <button
                        type="button"
                        className="quiet"
                        disabled={busy || !quota || count <= 0}
                        aria-label="减少一次"
                        onClick={() => void applyQuotaCount(count - 1)}
                      >
                        −
                      </button>
                      <strong>{count}</strong>
                      <button
                        type="button"
                        className="quiet"
                        disabled={busy || !quota}
                        aria-label="增加一次"
                        onClick={() => void applyQuotaCount(count + 1)}
                      >
                        +
                      </button>
                    </div>
                  )}
                  {recent.length > 0 && (
                    <div className="quota-recent" aria-label="近三天完成情况">
                      {[...recent].reverse().map((day) => (
                        <div key={day.day} className="quota-recent-row">
                          <span>{formatQuotaDayLabel(day.day, todayKey)}</span>
                          <strong className={day.count >= target ? "is-done" : undefined}>
                            {day.count}/{target}
                          </strong>
                        </div>
                      ))}
                    </div>
                  )}
                  {(quotaHasMore || quotaRecords.length > 3) && (
                    <button
                      type="button"
                      className="quiet quota-more"
                      disabled={busy}
                      onClick={openQuotaHistoryPage}
                    >
                      查看更多
                    </button>
                  )}
                </section>
              );
            }
            if (moduleId === "retrospect") {
              const retrospectText = (opened.retrospect ?? "").trim();
              return (
                <section className="project-section module-section" data-module={moduleId} key={moduleId} {...moduleProps}>
                  <div className="section-head">
                    {handle}
                    <h2>复盘</h2>
                    {moduleHideButton("retrospect")}
                    {!editingRetrospect && (
                      <div className="section-tools">
                        <button
                          type="button"
                          className="quiet section-edit"
                          disabled={busy}
                          onClick={() => {
                            setRetrospectDraft(opened.retrospect ?? "");
                            setEditingRetrospect(true);
                          }}
                        >
                          {retrospectText ? "修改" : "填写"}
                        </button>
                      </div>
                    )}
                  </div>
                  {editingRetrospect ? (
                    <div className="stack detail-form">
                      <textarea
                        className="log-input module-textarea"
                        rows={5}
                        placeholder="做得怎样、下次怎么改…"
                        value={retrospectDraft}
                        onChange={(event) => setRetrospectDraft(event.target.value)}
                        aria-label="复盘"
                        autoFocus
                      />
                      <div className="actions">
                        <button
                          type="button"
                          className="quiet"
                          disabled={busy}
                          onClick={() => {
                            setRetrospectDraft(opened.retrospect ?? "");
                            setEditingRetrospect(false);
                          }}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="primary"
                          disabled={busy || retrospectDraft === (opened.retrospect ?? "")}
                          onClick={() => {
                            void run(async () => {
                              await api.setSubprojectRetrospect(opened.id, retrospectDraft);
                            });
                          }}
                        >
                          {busy ? "保存中…" : "保存"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className={`module-readonly${retrospectText ? "" : " is-empty"}`}>
                      {retrospectText || "暂无内容"}
                    </div>
                  )}
                </section>
              );
            }
            return null;
          })}

          {openedModules.length === 0 && (
            <p className="module-empty-hint">{desktop ? "点击「＋ 模块」预览并添加内容。" : "点击下方添加模块，来定制化您的任务面板～"}</p>
          )}

          {!desktop && availableModules.length > 0 && (
            <div
              className="module-add-bar"
              onMouseLeave={() => {
                if (modulePickerOpen) setPreviewModuleId(null);
              }}
            >
              {modulePickerOpen ? (
                <>
                  <div className="module-picker" role="menu" aria-label="添加模块">
                    {availableModules.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`quiet${previewModuleId === item.id ? " selected" : ""}`}
                        role="menuitem"
                        disabled={busy}
                        onMouseEnter={() => setPreviewModuleId(item.id)}
                        onFocus={() => setPreviewModuleId(item.id)}
                        onClick={() => addSubModule(opened, item.id)}
                      >
                        添加{item.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="quiet"
                      onMouseEnter={() => setPreviewModuleId(null)}
                      onFocus={() => setPreviewModuleId(null)}
                      onClick={closeModulePicker}
                    >
                      取消
                    </button>
                  </div>
                  {previewModuleId && (
                    <section className="project-section module-preview" aria-hidden>
                      <div className="module-preview-label">
                        预览 · {SUB_MODULE_CATALOG.find((item) => item.id === previewModuleId)?.label}
                      </div>
                      {renderModulePreview(previewModuleId)}
                    </section>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  className="quiet"
                  disabled={busy}
                  onClick={() => {
                    setPreviewModuleId(null);
                    setModulePickerOpen(true);
                  }}
                >
                  添加模块
                </button>
              )}
            </div>
          )}

          {logsOpen && opened.kind !== "periodic" && (
            <Dialog title="工作记录" onClose={() => setLogsOpen(false)}>
              {history.length === 0 ? (
                <Empty text="还没有工作日志。调整进度时可填写，之后会留在这里。" />
              ) : (
                <ul className="log-history dialog-logs">
                  {history.map((entry,index) => (
                    <li key={index}>
                      <span>{when(entry.at)}</span>
                      {entry.text}
                    </li>
                  ))}
                </ul>
              )}
              <div className="actions">
                <button type="button" className="primary" onClick={() => setLogsOpen(false)}>关闭</button>
              </div>
            </Dialog>
          )}

          {keyProgressOpen && opened.kind !== "periodic" && (
            <Dialog
              title="追加关键进展"
              onClose={() => {
                setKeyProgressOpen(false);
                setUpdateDraft("");
              }}
            >
              <form
                className="stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  const target = opened;
                  const body = updateDraft.trim();
                  if (!body) return;
                  void run(async () => {
                    await api.addWorkLog(target.id, body);
                    setUpdateDraft("");
                    setKeyProgressOpen(false);
                  });
                }}
              >
                <Field label="关键进展">
                  <textarea
                    className="log-input"
                    rows={1}
                    autoFocus
                    placeholder="这一步做到哪里了"
                    value={updateDraft}
                    onChange={(event) => setUpdateDraft(event.target.value)}
                  />
                </Field>
                <div className="actions">
                  <button className="primary" type="submit" disabled={busy || !updateDraft.trim()}>
                    {busy ? "正在保存…" : "追加"}
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => {
                      setKeyProgressOpen(false);
                      setUpdateDraft("");
                    }}
                  >
                    取消
                  </button>
                </div>
              </form>
            </Dialog>
          )}
        </div>
      )}
      {createSub && current && (
        <Dialog title="新建子任务" onClose={() => setCreateSub(false)}>
          <form className="stack lf-new-sub" onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const quadrant = parseQuadrant(subForm.quadrant);
              const created = await api.createSubproject({
                projectId: current.id,
                kind: subForm.kind,
                name: subForm.name,
                description: subForm.description,
                important: quadrant?.important ?? true,
                urgent: quadrant?.urgent ?? false,
                progress: subForm.kind === "regular" ? "not_started" : "",
                dueAt: subForm.kind === "regular" ? subForm.dueAt || null : null,
                repeatDays: subForm.kind === "periodic" ? subForm.repeatDays : null,
                remind: subForm.kind === "periodic" && subForm.remind,
                remindAt: subForm.kind === "periodic" && subForm.remind ? subForm.remindAt : null,
                progressPercent: null,
              });
              setSubForm(emptySubForm);
              setCreateSub(false);
              if (desktop) {
                const order = initialModules.filter(id=>SUB_MODULE_CATALOG.some(m=>m.id===id && m.kinds.includes(created.kind==="periodic"?"periodic":"regular")));
                try { await api.setSubprojectModules(created.id,order); }
                catch (reason) { await load(); window.dispatchEvent(new Event("desk-changed")); throw reason; }
              }
            });
          }}>
            <div className="choice" role="group" aria-label="子任务类型">
              <button type="button" aria-pressed={subForm.kind === "regular"} onClick={() => setSubForm({ ...subForm, kind: "regular" })}>常规任务</button>
              <button type="button" aria-pressed={subForm.kind === "periodic"} onClick={() => setSubForm({ ...subForm, kind: "periodic" })}>周期性任务</button>
            </div>
            {subForm.kind === "regular" ? (
              <>
                <Field label="名称"><input autoFocus value={subForm.name} onChange={(event) => setSubForm({ ...subForm, name: event.target.value })} /></Field>
                <SubOptions>
                <Field label="任务描述">
                  <textarea
                    rows={3}
                    value={subForm.description}
                    placeholder="补充说明、验收要点或背景，可空"
                    onChange={(event) => setSubForm({ ...subForm, description: event.target.value })}
                  />
                </Field>
                <Field label="四象限">
                  <select value={subForm.quadrant} onChange={(event) => setSubForm({ ...subForm, quadrant: event.target.value })}>
                    {QUADRANT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </Field>
                <DateTimeField label="截止时间，可空" value={subForm.dueAt} emptyText="未设置，点这里选择" onChange={(dueAt) => setSubForm({ ...subForm, dueAt })} />
                </SubOptions>
              </>
            ) : (
              <>
                <Field label="标题"><input autoFocus value={subForm.name} onChange={(event) => setSubForm({ ...subForm, name: event.target.value })} /></Field>
                <Field label="任务描述">
                  <textarea
                    rows={3}
                    value={subForm.description}
                    placeholder="补充说明，可空"
                    onChange={(event) => setSubForm({ ...subForm, description: event.target.value })}
                  />
                </Field>
                <Field label="重复日期"><DayChecks value={subForm.repeatDays} onChange={(repeatDays) => setSubForm({ ...subForm, repeatDays })} /></Field>
                <label className="check-line">
                  <span>定时提醒</span>
                  <input type="checkbox" checked={subForm.remind} onChange={(event) => setSubForm({ ...subForm, remind: event.target.checked })} />
                </label>
                {subForm.remind && (
                  <TimeField label="提醒时间" value={subForm.remindAt} onChange={(remindAt) => setSubForm({ ...subForm, remindAt })} />
                )}
              </>
            )}
            {desktop && <div className="studio-initial"><small>初始模块</small>
              {SUB_MODULE_CATALOG.filter(m=>m.kinds.includes(subForm.kind==="periodic"?"periodic":"regular")).map(m=>
                <label key={m.id}><input type="checkbox" checked={initialModules.includes(m.id)} onChange={e=>setInitialModules(e.target.checked?[...initialModules,m.id]:initialModules.filter(id=>id!==m.id))}/>{m.label}</label>)}
            </div>}
            <ErrorText text={error} />
            <div className="actions">
              <button type="button" className="quiet" onClick={() => setCreateSub(false)}>取消</button>
              <button className="primary" type="submit" disabled={busy || !subForm.name.trim()}>{busy ? "正在建立…" : "建立"}</button>
            </div>
          </form>
        </Dialog>
      )}
      {deleteSub && (
        <Dialog title="删除子任务" onClose={() => setDeleteSub(null)}>
          <p>删除「{deleteSub.name}」后，它的下一步和相关任务也会去掉，不能恢复。</p>
          <ErrorText text={error} />
          <div className="actions">
            <button type="button" className="quiet" onClick={() => setDeleteSub(null)}>取消</button>
            <button type="button" className="danger" disabled={busy} onClick={() => {
              const target = deleteSub;
              void run(async () => {
                await api.deleteSubproject(target.id);
                setDeleteSub(null);
                if (openSubId === target.id) {
                  if (onRequestCloseSub) onRequestCloseSub();
                  else setInternalOpenSubId(null);
                }
              });
            }}>{busy ? "正在删除…" : "删除"}</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
