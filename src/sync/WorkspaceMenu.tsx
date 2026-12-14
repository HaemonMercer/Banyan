// 左側欄最上面的工作區名稱與選單（設計圖 40b）。
import { useState } from "react";
import { DemoInfo, DemoTag } from "../demo/DemoBadge";
import { isDemo } from "../demo/mode";
import { openUrl } from "../editor/openUrl";
import { Icon } from "../ui/Icon";
import { Popover } from "../ui/Menu";
import { useSyncApi } from "./ctx";
import { forget, hasUnsynced, isDesktop, locals, refresh, refreshAccount, remotes, servers, type Ws } from "./server";

/** 控制臺是網頁；桌面版用瀏覽器打開 */
function openConsole(server: string) {
  if (isDesktop) openUrl(`${server}/admin`);
  else location.assign("/admin");
}

export function WorkspaceMenu() {
  const api = useSyncApi();
  const { ws } = api;
  /** 打開了「⋯」的工作區，和它在選單裡的高度 */
  const [more, setMore] = useState<{ w: Ws; top: number } | null>(null);
  const [, redraw] = useState(0);
  /** 試用版：打開了試用說明 */
  const [info, setInfo] = useState(false);
  const list = servers();
  const here = ws.kind === "remote" ? list.find((s) => s.url === ws.server) : list.length === 1 ? list[0] : undefined;

  const load = async () => {
    for (const server of servers()) {
      const [r] = await Promise.all([refresh(server).catch(() => null), refreshAccount(server).catch(() => {})]);
      for (const g of r?.gone ?? []) if (g.db !== ws.db && !hasUnsynced(g.db)) await forget(g);
    }
    redraw((n) => n + 1);
  };

  return (
    <Popover
      className="ws-menu"
      button={(open, toggle) => (
        <>
          <button
            className="ws-button"
            onClick={() => {
              setMore(null);
              if (!open) void load();
              toggle();
            }}
          >
            <span className="ws-mark">{[...ws.name][0]}</span>
            <span className="ws-name">{ws.name}</span>
            {isDemo && (
              <DemoTag
                open={info}
                onToggle={() => {
                  if (open) toggle();
                  setInfo(!info);
                }}
              />
            )}
            <Icon name="chevD" size={14} />
          </button>
          {info && <DemoInfo onClose={() => setInfo(false)} onReset={api.resetDemo} />}
        </>
      )}
    >
      {(close) => {
        const row = (w: Ws) => (
          <div key={w.db} className={`ws-row${w.db === ws.db ? " on" : ""}${more?.w.db === w.db ? " open" : ""}`}>
            <button onClick={() => (close(), w.db !== ws.db && api.switchTo(w))}>
              <span>
                <Icon name={w.kind === "local" ? "laptop" : "board"} size={16} />
                <span className="ws-row-name">{w.name}</span>
              </span>
              {w.db === ws.db && <Icon name="check" size={16} />}
            </button>
            <button
              className="ws-more"
              title={`「${w.name}」的選項`}
              onClick={(e) => {
                const box = e.currentTarget.closest(".popover")!.getBoundingClientRect();
                const top = e.currentTarget.getBoundingClientRect().top - box.top - 4;
                setMore(more?.w.db === w.db ? null : { w, top });
              }}
            >
              <Icon name="more" size={16} />
            </button>
          </div>
        );
        const act = (icon: Parameters<typeof Icon>[0]["name"], label: string, run: () => void) => (
          <button key={label} onClick={() => (close(), run())}>
            <span>
              <Icon name={icon} size={16} />
              {label}
            </span>
          </button>
        );
        const mine = locals().filter((w) => !w.archived);
        return (
          <>
          <div className="menu-list ws-list" onScroll={() => setMore(null)}>
            {list.map((s) => (
              <div key={s.url} className="menu-list">
                <div className="menu-label">{new URL(s.url).host}</div>
                {remotes().filter((w) => w.server === s.url && !w.archived).map(row)}
              </div>
            ))}
            {mine.length > 0 && <div className="menu-label">這台裝置</div>}
            {mine.map(row)}
            <div className="menu-sep" />
            {(list.length > 0 || isDemo) && act("plus", "新增工作區", api.newWorkspace)}
            {here?.user.admin && act("pulse", "控制臺", () => openConsole(here.url))}
            {act("settings", "設定", api.settings)}
          </div>
          {more && (
            <div className="menu ws-more-menu" style={{ top: more.top }}>
              {more.w.kind === "local" || more.w.role === "owner" ? (
                <>
                  <button onClick={() => (close(), api.archive(more.w, true))}>
                    <Icon name="archive" size={16} />
                    歸檔工作區
                  </button>
                  <button className="danger" onClick={() => (close(), api.remove(more.w))}>
                    <Icon name="trash" size={16} />
                    刪除工作區
                  </button>
                </>
              ) : (
                <button onClick={() => (close(), more.w.kind === "remote" && api.leave(more.w))}>
                  <Icon name="out" size={16} />
                  離開工作區
                </button>
              )}
            </div>
          )}
          </>
        );
      }}
    </Popover>
  );
}
