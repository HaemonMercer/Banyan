import { useEffect, useState } from "react";
import { gitApi } from "./api";
import { formatTasksFile, numberCards, parseTasksFile, repoTasks, withRepoTasks, type RepoTasks, type TasksFile } from "./tasks";

/**
 * 所有儲存庫的任務（`git-tasks.json`）在記憶體裡只有一份：第一次用到時讀，改了以後稍等一下整份寫回。
 * Tasks 分頁、Changes 的提交（`Fixes T-12` 完成卡片）都經過這裡，所以畫面一致。
 */

let file: TasksFile | null = null;
let loading: Promise<TasksFile> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function load(): Promise<TasksFile> {
  loading ??= gitApi
    .tasksRead()
    .catch(() => "")
    .then((t) => (file = parseTasksFile(t)));
  return loading;
}

function save() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    if (file) void gitApi.tasksWrite(formatTasksFile(file)).catch((e) => console.error("Couldn't save Git tasks", e));
  }, 300);
}

/** 改一個儲存庫的任務（新的卡片自動編號）；回傳改之前的（Undo 用） */
export function changeTasks(path: string, fn: (t: RepoTasks) => RepoTasks): RepoTasks | null {
  if (!file) return null;
  const before = repoTasks(file, path);
  const next = numberCards(fn(before));
  if (next === before) return before;
  file = withRepoTasks(file, path, next);
  save();
  for (const l of listeners) l();
  return before;
}

/** 某個儲存庫的任務（還沒讀好是 null） */
export function useRepoTasks(path: string): RepoTasks | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    if (!file) void load().then(l);
    return () => void listeners.delete(l);
  }, []);
  return file ? repoTasks(file, path) : null;
}

/** 讀好之後才能改（提交時用） */
export const tasksReady = () => load();
