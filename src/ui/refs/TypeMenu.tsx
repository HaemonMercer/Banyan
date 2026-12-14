// 文獻的類型選單（spec「更多類型」，設計圖 76g）：兩欄六組，組名是灰字。
// 左欄學術、新聞與網路；右欄影音、表演與藝術、遊戲與軟體、其他。手動新增的子選單與文獻面板的類型選單共用。
import { TYPE_GROUPS, TYPE_NAMES, type RefType } from "../../refs/csl";
import { Row } from "../database/Pop";

const COLUMNS = [TYPE_GROUPS.slice(0, 2), TYPE_GROUPS.slice(2)];

export function TypeMenu({ current, onPick }: { current?: RefType; onPick(t: RefType): void }) {
  return (
    <div className="ref-type-menu" role="menu" aria-label="類型">
      {COLUMNS.map((groups, i) => (
        <div key={i} className="ref-type-col">
          {groups.map((g) => (
            <section key={g.name}>
              <div className="ref-type-group">{g.name}</div>
              {g.types.map((t) => (
                <Row key={t} label={TYPE_NAMES[t]} on={t === current} onClick={() => onPick(t)} />
              ))}
            </section>
          ))}
        </div>
      ))}
    </div>
  );
}
