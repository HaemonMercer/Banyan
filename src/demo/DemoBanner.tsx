import { useState } from "react";
import { resetDemo } from "./seed";
import "./demo.css";
import { confirmDialog } from "../ui/dialogs";

/** 網頁 Demo 的提示：資料只存在這個瀏覽器、可以重設示範資料。左下角一個小標籤，可以收起來。 */
export function DemoBanner() {
  const [open, setOpen] = useState(true);
  if (!open)
    return (
      <button className="demo-badge demo-min" onClick={() => setOpen(true)} title="About this demo">
        Demo
      </button>
    );
  return (
    <div className="demo-badge" role="note">
      <strong>Web demo</strong>
      <span>Your changes stay in this browser.</span>
      <button
        onClick={async () => {
          if (!(await confirmDialog({ message: "Reset the demo? Everything you changed will be replaced with the sample content.", ok: "Reset", danger: true }))) return;
          resetDemo(window.localStorage);
          window.location.reload();
        }}
      >
        Reset
      </button>
      <button className="demo-x" onClick={() => setOpen(false)} aria-label="Hide">
        ×
      </button>
    </div>
  );
}
