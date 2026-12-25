import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, message } from "../api";
import { configureAutoSync, flushAutoSync } from "../autosync";
import { Settings } from "../Settings";
import { ProjectOverlays, Projects } from "../Projects";
import { Notes } from "../Notes";
import { useDesk } from "./Desk";
import "./desk.css";
import { Todos } from "../Todos";
import { Toolbox } from "../Toolbox";
import type { Project } from "../types";
import { ThemeToggle } from "../ThemeToggle";
import { ErrorText, showToast } from "../widgets";

type Page = "inbox" | "report" | "today" | "todos" | "projects" | "notes" | "toolbox" | "settings";

function SyncIcon() {
  return (
    <svg className="account-sync-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7.5 7.2A6.4 6.4 0 0 1 18.7 9.5" />
      <path d="M17.2 6.2v3.4h-3.4" />
      <path d="M16.5 16.8A6.4 6.4 0 0 1 5.3 14.5" />
      <path d="M6.8 17.8v-3.4h3.4" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 5.5v13M5.5 12h13" />
    </svg>
  );
}

export function DesktopApp() {
  const [page, setPage] = useState<Page>("today");
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [projectRows, setProjectRows] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<number | null>(null);
  const [projectTick, setProjectTick] = useState(0);
  const [focusSubId, setFocusSubId] = useState<number | null>(null);
  const [createProject, setCreateProject] = useState(false);
  const [deleteProject, setDeleteProject] = useState<Project | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [accountName, setAccountName] = useState("");
  const [syncBusy, setSyncBusy] = useState(false);

  useEffect(() => {
    void api
      .listProjects()
      .then(setProjectRows)
      .catch((reason) => setError(message(reason)));
  }, [revision]);

  useEffect(() => {
    void api
      .syncStatus()
      .then((status) => {
        setSignedIn(status.signedIn);
        setAccountName(status.signedIn ? status.displayName?.trim() || "" : "");
        configureAutoSync(status.signedIn);
      })
      .catch(() => {});
  }, [revision]);

  async function runRailSync() {
    if (syncBusy || !signedIn) return;
    setSyncBusy(true);
    setError("");
    try {
      const result = await api.syncNow();
      window.dispatchEvent(new Event("desk-changed"));
      showToast(`同步完成：推送 ${result.pushed}，拉取 ${result.pulled}`);
    } catch (reason) {
      const text = message(reason);
      setError(text);
      showToast(text, "error");
    } finally {
      setSyncBusy(false);
    }
  }

  useEffect(() => {
    let unlistenChanged: (() => void) | undefined;
    let unlistenOpen: (() => void) | undefined;
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener("desk-changed", refresh);
    void listen("desk://changed", refresh).then((fn) => {
      unlistenChanged = fn;
    });
    let unlistenFlush: (() => void) | undefined;
    void listen("desk://flush-sync", () => flushAutoSync()).then((fn) => {
      unlistenFlush = fn;
    });
    // 浏览器/窗口刷新时的兜底：尽可能在离开前同步一次。
    const onUnload = () => flushAutoSync();
    window.addEventListener("beforeunload", onUnload);
    void listen<{ page: string; projectId: number | null; subprojectId: number | null }>(
      "desk://open",
      (event) => {
        const target = event.payload;
        if (target.page === "todos") {
          setTodoId(null);
          setPage("todos");
          setFocusSubId(null);
          return;
        }
        if (target.projectId == null) return;
        setPage("projects");
        setFocusSubId(target.subprojectId);
        setProjectId(target.projectId);
        setProjectTick((value) => value + 1);
      },
    ).then((fn) => {
      unlistenOpen = fn;
    });
    return () => {
      window.removeEventListener("desk-changed", refresh);
      window.removeEventListener("beforeunload", onUnload);
      unlistenChanged?.();
      unlistenFlush?.();
      unlistenOpen?.();
    };
  }, []);

  function openProject(id: number, subprojectId?: number | null) {
    setFocusSubId(subprojectId ?? null);
    setPage("projects");
    setProjectId(id);
    setProjectTick((value) => value + 1);
  }

  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("lf.mini") === "1");
  const [todoId, setTodoId] = useState<number | null>(null);
  const [waitingId, setWaitingId] = useState<number | null>(null);
  const [noteId, setNoteId] = useState<number | null>(null);
  const desk = useDesk(revision, projectRows, {
    today: () => setPage("today"),
    report: () => setPage("report"),
    inbox: () => setPage("inbox"),
    todo: (id) => {
      setWaitingId(null);
      setTodoId(id);
      setPage("todos");
    },
    waiting: (id) => {
      setTodoId(null);
      setWaitingId(id);
      setPage("todos");
    },
    project: openProject,
    note: (id) => {
      setNoteId(id);
      setPage("notes");
    },

    create: () => setCreateProject(true),
  });
  function switchPage(id: Page) {
    setWaitingId(null);
    setTodoId(null);
    setNoteId(null);
    setFocusSubId(null);
    if (id === "projects") setProjectId(null);
    setPage(id);
  }
  const icons = {
    inbox: "M2 13l4-9h12l4 9v7H2zM2 13h6l2 3h4l2-3h6",
    report: "M5 2h14v20H5zM9 7h6M9 12h6M9 17h4",
    today:
      "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0",
    todos: "M4 5h16v15H4zM8 12l3 3 6-7",
    projects: "M2 6h8l2 2h10v12H2zM2 10h20",
    notes: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h3",
    settings: "M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z",
    toolbox: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v6l4 2",
  };
  function navButton(id: Page, label: string) {
    return (
      <button
        key={id}
        type="button"
        className={page === id && (id !== "projects" || projectId === null) ? "active" : ""}
        onClick={() => switchPage(id)}
      >
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d={icons[id]} />
        </svg>
        {label}
        {id === "inbox" && !!desk.inboxCount && <small>{desk.inboxCount}</small>}
      </button>
    );
  }

  return (
    <div className={collapsed ? "app lf-app mini" : "app lf-app"}>
      <aside className="rail">
        <div className="lf-brand">
          <b>✓</b>拾序
          <button
            className="quiet"
            aria-label="收起侧栏"
            onClick={() => {
              localStorage.setItem("lf.mini", "1");
              setCollapsed(true);
            }}
          >
            <svg viewBox="0 0 24 24">
              <path d="M3 4h18v16H3zM9 4v16" />
            </svg>
          </button>
        </div>
        <button className="lf-quick" onClick={() => desk.open("quick")}>
          ＋　快速记录 <small>{navigator.platform.includes("Mac") ? "⌘" : "Ctrl"} K</small>
        </button>
        <button className="quiet lf-search" onClick={() => desk.open("search")}>
          <svg viewBox="0 0 24 24">
            <path d="M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0m-2 6 6 6" />
          </svg>
          搜索 <small>{navigator.platform.includes("Mac") ? "⌘" : "Ctrl"} P</small>
        </button>
        <nav className="nav">
          <div className="nav-group">
            {navButton("today", "今天")}
            {navButton("inbox", "收集箱")}
            {navButton("todos", "待办")}
            {navButton("projects", "项目")}
            {navButton("notes", "笔记")}
            {navButton("report", "工作总结")}
          </div>

          <div className="nav-divider" role="separator" aria-hidden />

          <div className="nav-group nav-group-projects">
            <div className="nav-label-row">
              <div className="nav-label">常用项目</div>
              <button
                type="button"
                className="nav-add-icon"
                aria-label="新建项目"
                title="新建项目"
                onClick={() => setCreateProject(true)}
              >
                <PlusIcon />
              </button>
            </div>
            <div className="tree tree-flat nav-projects-scroll">
              {desk.pinned.map((project) => (
                <button
                  key={project.id}
                  type="button"
                  className={
                    page === "projects" && projectId === project.id ? "tree-project active" : "tree-project"
                  }
                  onClick={() => {
                    setFocusSubId(null);
                    setPage("projects");
                    setProjectId(project.id);
                    setProjectTick((value) => value + 1);
                  }}
                >
                  <i
                    className="lf-dot"
                    style={{ background: ["#6285dd", "#e59a55", "#36a58b", "#ae83cc"][project.id % 4] }}
                  />
                  <span className="tree-name">{project.name}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="nav-divider" role="separator" aria-hidden />

          <div className="nav-group nav-group-footer">
            {navButton("toolbox", "工具集")}
            <ThemeToggle />
            {navButton("settings", "设置")}
          </div>
        </nav>
        <div className="brand account-chip">
          {signedIn ? (
            <div className="account-chip-row">
              <button type="button" className="account-name-btn" onClick={() => setPage("settings")}>
                <strong className={accountName ? undefined : "is-empty"}>{accountName || "未设置"}</strong>
              </button>
              <button
                type="button"
                className={`account-sync-btn${syncBusy ? " is-busy" : ""}`}
                aria-label={syncBusy ? "同步中" : "同步数据"}
                title={syncBusy ? "同步中…" : "同步数据"}
                disabled={syncBusy}
                onClick={() => void runRailSync()}
              >
                <SyncIcon />
              </button>
            </div>
          ) : (
            <button type="button" className="account-name-btn" onClick={() => setPage("settings")}>
              <strong>登录</strong>
              <span>同步项目、待办和笔记</span>
            </button>
          )}
        </div>
      </aside>
      <div className="lf-body">
        {(collapsed || (page === "projects" && projectId !== null)) && <div className="lf-bar">
          <button
            className="quiet"
            aria-label="切换侧栏"
            onClick={() => {
              localStorage.setItem("lf.mini", collapsed ? "0" : "1");
              setCollapsed(!collapsed);
            }}
          >
            <svg viewBox="0 0 24 24">
              <path d="M3 4h18v16H3zM9 4v16" />
            </svg>
          </button>
          {page === "projects" && projectId !== null ? (
            <button className="quiet" onClick={() => switchPage("projects")}>
              ‹　全部项目
            </button>
          ) : (
            "个人空间"
          )}
          <button className="quiet" onClick={() => desk.open("search")}>
            <svg viewBox="0 0 24 24">
              <path d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0m-2 6 6 6" />
            </svg>{" "}
            搜索
          </button>
          <button className="quiet" aria-label="快速记录" onClick={() => desk.open("quick")}>
            ＋
          </button>
        </div>}
        <main key={page === "projects" ? "projects-" + projectId : page}
          className={page === "notes" ? "main main-notes" : "main"}
        >
          <ErrorText text={error || desk.loadError} />
          {page === "today" && desk.today()}
          {page === "inbox" && desk.inbox()}
          {page === "report" && desk.report()}
          {page === "todos" && (
            <Todos
              revision={revision}
              onOpen={openProject}
              openTodoId={todoId}
              onRequestOpenTodo={setTodoId}
              onRequestCloseTodo={() => setTodoId(null)}
              onFocusItem={desk.select}
              todoPlan={{ ...desk.todoPlan, waitingId }}
              key={waitingId}
            />
          )}
          {page === "projects" && projectId === null && desk.overview()}
          {page === "projects" && projectId !== null && (
            <Projects
              revision={revision}
              selectedId={projectId}
              projectTick={projectTick}
              focusSubId={focusSubId}
              onFocusedSub={() => setFocusSubId(null)}
              onAskDelete={setDeleteProject}
            />
          )}
          <ProjectOverlays
            createOpen={createProject}
            deleteTarget={deleteProject}
            onCloseCreate={() => setCreateProject(false)}
            onCloseDelete={() => setDeleteProject(null)}
            onCreated={(project) => {
              setProjectId(project.id);
              setPage("projects");
              setCreateProject(false);
            }}
            onDeleted={(id) => {
              setProjectId((current) => (current === id ? null : current));
              setDeleteProject(null);
            }}
          />
          {page === "notes" && <Notes key={noteId} initialId={noteId} />}
          {page === "toolbox" && <Toolbox />}
          {page === "settings" && (
            <>
              <Settings revision={revision} />
              {desk.localSettings()}
            </>
          )}
        </main>
      </div>
      {desk.dialogs()}
    </div>
  );
}
