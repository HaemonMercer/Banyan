// 白板上其他人的選取外框與游標（設計圖 40）。畫在 .world 外面，大小不隨縮放改變。
import { useEffect, useReducer, useRef, useSyncExternalStore } from "react";
import type { Rect } from "../store/model";
import type { Camera } from "../ui/geometry";
import type { Sync } from "./session";

const NAME_MS = 3000;
const CURSOR_MS = 30_000;

export function RemoteLayer({ sync, boardId, cam, rect }: { sync: Sync; boardId: string; cam: Camera; rect(id: string): Rect | null }) {
  const peers = useSyncExternalStore(sync.subscribe, () => sync.peers).filter((p) => p.page?.kind === "board" && p.page.id === boardId);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const seen = useRef(new Map<number, { key: string; at: number }>()).current;
  const any = peers.length > 0;
  useEffect(() => {
    if (!any) return;
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [any]);
  const now = Date.now();

  return (
    <div className="remote">
      {peers.map((p) => {
        const boxes = (p.sel ?? []).slice(0, 100).flatMap((id) => {
          const r = rect(id);
          return r ? [{ id, r }] : [];
        });
        const key = p.ptr ? `${p.ptr.x},${p.ptr.y}` : "";
        if (seen.get(p.client)?.key !== key) seen.set(p.client, { key, at: now });
        const idle = now - seen.get(p.client)!.at;
        return (
          <div key={p.client} style={{ "--c": p.user.color } as React.CSSProperties}>
            {boxes.map(({ id, r }, i) => (
              <div key={id} className="remote-sel" style={{ left: r.x * cam.z + cam.x, top: r.y * cam.z + cam.y, width: r.w * cam.z, height: r.h * cam.z }}>
                {i === 0 && <span className="remote-name">{p.user.name}</span>}
              </div>
            ))}
            {p.ptr && idle < CURSOR_MS && (
              <div className="remote-ptr" style={{ transform: `translate(${p.ptr.x * cam.z + cam.x}px, ${p.ptr.y * cam.z + cam.y}px)` }}>
                <span>
                  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
                    <path d="M4 3l16 8-7 2-3 7z" />
                  </svg>
                  {idle < NAME_MS && <span className="remote-name">{p.user.name}</span>}
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
