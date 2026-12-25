import { api } from "../api";
import { isAndroid } from "../android/platform";
import type { Item, NoteNode } from "../types";

type Snapshot =
  | { kind: "todo"; item: Item }
  | { kind: "note"; item: NoteNode }
  | { kind: "sticky"; item: { id: string; body: string; color: number; updated: number } };
export type Removed = Snapshot & { key: string };
const prefix = "lf.recycle.";
export function removed() {
  return Object.keys(localStorage)
    .filter((k) => k.startsWith(prefix))
    .sort()
    .reverse()
    .flatMap((key) => {
      try {
        return [{ ...JSON.parse(localStorage.getItem(key)!), key } as Removed];
      } catch {
        return [];
      }
    });
}
export async function recycle(snapshot: Snapshot, remove: () => Promise<unknown>) {
  if (isAndroid()) {
    await remove();
    return;
  }
  const key = prefix + Date.now() + "." + snapshot.kind + "." + snapshot.item.id;
  try {
    localStorage.setItem(key, JSON.stringify(snapshot));
  } catch {
    throw new Error("回收站空间不足，请先清理本机回收站。");
  }
  try {
    await remove();
  } catch (error) {
    localStorage.removeItem(key);
    throw error;
  }
}
export function discard(item: Item) {
  return item.kind === "todo"
    ? recycle({ kind: "todo", item }, () => api.dropItem(item.id))
    : api.dropItem(item.id);
}
export async function recover(row: Removed) {
  if (row.kind === "todo") {
    const { item } = row;
    const projects = await api.listProjects();
    const projectId = projects.some((p) => p.id === item.projectId) ? item.projectId : null;
    const subprojectId =
      projectId && (await api.listSubprojects(projectId)).some((s) => s.id === item.subprojectId)
        ? item.subprojectId
        : null;
    await api.saveItem({ ...item, id: null, projectId, subprojectId });
  } else if (row.kind === "note") {
    const { item } = row;
    const parent = (await api.listNotes()).some((n) => n.kind === "folder" && n.id === item.parentId)
      ? item.parentId
      : null;
    const restored = await api.createNote("note", parent, item.title);
    await api.saveNote(restored.id, item.title, item.body);
  } else {
    const key = "little-fun.sticky." + row.item.id;
    if (localStorage.getItem(key)) throw new Error("同名便签已存在");
    localStorage.setItem(key, JSON.stringify(row.item));
    window.dispatchEvent(new Event("sticky-changed"));
  }
  localStorage.removeItem(row.key);
}
