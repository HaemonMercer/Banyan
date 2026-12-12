import { describe, expect, it } from "vitest";
import * as A from "./actions";
import * as D from "./dbActions";
import * as P from "./projects";
import { Store } from "./doc";

describe("資料庫的專案", () => {
  it("分段、歸檔、刪除專案時資料庫回到沒有專案", () => {
    const s = new Store();
    const b = A.createBoard(s, "A");
    const x = D.createDatabase(s, b, { x: 0, y: 0 });
    const y = D.createLooseDatabase(s);
    const yRef = D.allDatabases(s).find((d) => d.db.id === y)!;
    const p1 = P.createProject(s, "論文");
    const p2 = P.createProject(s, "生活");
    P.setDbProject(s, { boardId: b, dbId: x }, p1);
    P.setDbProject(s, { boardId: yRef.boardId, dbId: y }, p2);
    const groups = () => P.groupByProject(s.getSnapshot(), D.allDatabases(s));
    expect(groups().live.map((g) => [g.project?.name, g.items.map((i) => i.db.id)])).toEqual([["論文", [x]], ["生活", [y]]]);

    P.archiveProject(s, p2, true);
    expect(groups().live.map((g) => g.project?.name)).toEqual(["論文"]);
    expect(groups().archived.map((g) => g.project?.name)).toEqual(["生活"]);

    P.moveProject(s, p2, 0);
    expect(P.projectList(s.getSnapshot()).map((p) => p.name)).toEqual(["生活", "論文"]);

    P.deleteProject(s, p1);
    expect(groups().live.map((g) => [g.project?.name ?? null, g.items.map((i) => i.db.id)])).toEqual([[null, [x]]]);
    s.undo.undo();
    expect(groups().live.map((g) => g.project?.name)).toEqual(["論文"]);
  });

  it("連結跟著來源的專案", () => {
    const s = new Store();
    const b = A.createBoard(s, "A");
    const x = D.createDatabase(s, b, { x: 0, y: 0 });
    const link = D.createLink(s, b, { x: 0, y: 900 }, { boardId: b, dbId: x });
    const p = P.createProject(s, "論文");
    P.setDbProject(s, { boardId: b, dbId: link }, p);
    expect(P.projectOf(s.getSnapshot(), D.getDb(s, b, x)!)?.name).toBe("論文");
  });
});
