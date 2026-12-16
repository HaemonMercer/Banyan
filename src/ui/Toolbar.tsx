// 畫布下方中間的工具列（設計圖 01）。選取物件時，這個位置換成 Floating Bar。
import { useApp, type Tool } from "./app-state";
import { Icon, type IconName } from "./Icon";
import { Tip } from "./Menu";

const TOOLS: { tool: Tool; label: string; key: string; icon: IconName }[] = [
  { tool: "select", label: "選取", key: "V", icon: "cursor" },
  { tool: "card", label: "卡片", key: "C", icon: "card" },
  { tool: "text", label: "文字", key: "T", icon: "text" },
  { tool: "section", label: "區塊", key: "S", icon: "section" },
  { tool: "node", label: "心智圖", key: "M", icon: "mind" },
  { tool: "table", label: "表格", key: "G", icon: "tableGrid" },
  { tool: "database", label: "資料庫", key: "D", icon: "database" },
  { tool: "doc", label: "文件", key: "W", icon: "doc" },
  { tool: "office", label: "Office", key: "O", icon: "office" },
  { tool: "sketch", label: "互動畫布", key: "A", icon: "sketch" },
  { tool: "board", label: "子白板", key: "B", icon: "board" },
];

export function Toolbar() {
  const { store, tool, setTool } = useApp();
  return (
    <div className="toolbar float">
      {TOOLS.map((t) => (
        <Tip key={t.tool} label={t.label} shortcut={t.key}>
          <button className={`tool${tool === t.tool ? " on" : ""}`} onClick={() => setTool(t.tool)}>
            <Icon name={t.icon} size={22} />
          </button>
        </Tip>
      ))}
      <span className="sep" />
      <Tip label="復原" shortcut="⌘Z">
        <button className="tool" onClick={() => store.undo.undo()}>
          <Icon name="undo" size={22} />
        </button>
      </Tip>
      <Tip label="重做" shortcut="⌘⇧Z">
        <button className="tool" onClick={() => store.undo.redo()}>
          <Icon name="redo" size={22} />
        </button>
      </Tip>
    </div>
  );
}
