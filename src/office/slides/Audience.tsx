// 觀眾看的那個視窗（Design/office-spec.md「講者畫面」）：只有投影片，跟著講者畫面走。
import { useEffect, useMemo, useRef, useState } from "react";
import { isDesktop } from "../../sync/server";
import "../office.css";
import { channelOf, type FromCrowd, type ToCrowd } from "./crowd";
import { SlideFile } from "./file";
import { Show, useIdle, useKeys, useSize, type At } from "./Show";

export default function Audience({ id }: { id: string }) {
  const [file, setFile] = useState<SlideFile | null>(null);
  const [bad, setBad] = useState(false);
  const [now, setNow] = useState<{ at: At; black: boolean } | null>(null);
  const [full, setFull] = useState(false);
  const size = useSize();
  const idle = useIdle();
  const say = useRef<(m: FromCrowd) => void>(() => {});
  useEffect(() => {
    document.title = "Banyan 播放";
    const ch = channelOf(id);
    say.current = (m) => ch.postMessage(m);
    ch.onmessage = (e: MessageEvent<ToCrowd>) => {
      const m = e.data;
      if (m.t === "deck") void SlideFile.open(m.data).then(setFile, () => setBad(true));
      else if (m.t === "at") setNow({ at: m.at, black: m.black });
      else if (m.t === "end") window.close();
    };
    say.current({ t: "hello" });
    const bye = () => ch.postMessage({ t: "bye" });
    const change = () => setFull(!!document.fullscreenElement);
    window.addEventListener("pagehide", bye);
    document.addEventListener("fullscreenchange", change);
    return () => {
      window.removeEventListener("pagehide", bye);
      document.removeEventListener("fullscreenchange", change);
      ch.close();
    };
  }, [id]);
  const screen = () => {
    if (isDesktop) say.current({ t: "full" });
    else if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => {});
  };
  useKeys((key) => (key.toLowerCase() === "f" ? screen() : say.current({ t: "key", key })));
  const deck = useMemo(() => file?.deck, [file]);
  return (
    <div className={`sl-play${idle ? "" : " awake"}`} onClick={() => say.current({ t: "key", key: "ArrowRight" })}>
      {file && deck && now && !now.black && <Show file={file} deck={deck} at={now.at} k={Math.min(size.w / file.w, size.h / file.h)} />}
      {bad && <span className="sl-play-note">這份簡報打不開</span>}
      {!full && !idle && (
        <button className="sl-play-full" onClick={(e) => (e.stopPropagation(), e.currentTarget.blur(), screen())}>
          全螢幕（F）
        </button>
      )}
    </div>
  );
}
