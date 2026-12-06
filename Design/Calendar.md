# 行事曆接 Google 日曆

使用者 2026-12-06：「I want to make a calendar app that can connect another service like google calendar another show the banyan calendar information」，接著說「I wish connect the google calendar that can view and edit」，「先寫設計文件」。

這份是規劃：做完一步就把結果搬進 `Features.md`（行事曆那一節），這裡只留還沒做的與做法。

---

## 1. 決定

- **接 Google Calendar API，看和改都做。** 不先做唯讀的 iCal（.ics）訂閱。
- **不另做一個行事曆。** Google 的事件放進現在的行事曆（`src/bujo/CalendarView.tsx`，畫面 `bujo`，側邊欄 Calendar、Alt＋Shift＋1），和日記裡的任務、事件與 Tasks 看板的截止日排在一起。拆成獨立的 Calendar App 是之後的事（第 12 節），資料與程式照這份做，拆的時候只搬畫面。
- **Banyan 的歸 Banyan，Google 的歸 Google（設計規範第 1 節第 2 條「參照，不複製」）。** Google 的事件不寫進日記；Banyan 只存快取，改的時候直接改 Google。日記裡的事件照舊是日記的一行。
- **先做桌面版（Windows、macOS）。** 網頁版與 Android 之後由 Station 統一登入 Google 再提供（第 8 節）。Demo 用示範事件。

## 2. 範圍

| 操作 | 第一版 | 說明 |
|---|---|---|
| 看 | ● | 年／月／週／日檢視都有 Google 事件，顏色照 Google 日曆；可以開關每個日曆 |
| 新增 | ● | 快速新增（`QuickAdd`）選放在哪裡：Banyan（日記的一行，照舊）或某個 Google 日曆 |
| 改日期、時間 | ● | 拖到別天、拖到時間表的別的時間（沿用現在的 `startDrag`／`move`） |
| 改內容 | ● | 詳細視窗（`Detail`）：標題、日期、時間、全天、地點、說明、換日曆 |
| 刪除 | ● | 給 Undo，不先問（第 6 節） |
| 重複事件 | 部分 | 顯示全部；改、刪先做「只有這一次」與「全部」，「這次及以後」之後再做 |
| 打開 | ● | Open in Google Calendar、會議連結（Meet 等） |
| 拉長縮短 | 之後 | 現在的行事曆本來就不能拖曳改長度（`Features.md` 已知限制），之後日記與 Google 一起做 |
| 邀請、回覆、提醒、附件 | 不做 | 在 Google 那邊處理 |
| 離線修改 | 不做 | 沒有網路時 Google 事件是唯讀，改了顯示提示，不排隊之後送 |

## 3. 畫面

沿用現在行事曆的版面（左邊月曆或時間表，右欄上面是小月曆、下面是 Overdue），不新增畫面原型。

- **日曆清單**：右欄小月曆下面加一區 Calendars。第一列是 Banyan（日記與 Tasks 看板），下面依帳號列出 Google 日曆：顏色圓點＋名稱＋顯示開關；點圓點換 Banyan 這邊顯示的顏色（`ColorPill` 的色盤＋`CustomColor`，只存在本機，不改 Google 的顏色）。窄於 900px 時跟著右欄排到下面。
- **事件**：Google 事件用日曆的顏色當底色或左邊色條，沒有子彈筆記的符號（不是任務）；滑過顯示「Google · 日曆名稱」。唯讀的（別人的日曆、沒有寫入權限、離線）不能拖、詳細視窗是唯讀。
- **詳細視窗**：Google 事件的 `Detail` 換一組欄位（標題、日期、開始與結束、All day、日曆、地點、說明），底部是 Open in Google Calendar、會議連結、Delete。改了離開欄位就送出（和 Tasks 看板的檢閱器一樣），不用按儲存。
- **快速新增**：`QuickAdd` 多一個日曆選單，預設是上次選的（記在本機），Banyan 照舊是任務或事件。
- **設定**：`Settings.tsx` 加一區 **Calendars**（一區一個標題）：Google 的 Client ID／Secret（第 10 節）、Connect Google account、帳號清單（Email、最後同步時間、Sync now、Disconnect）。沒有設定 Client ID 時 Connect 按鈕旁說明要先填。
- **狀態**：同步失敗、權杖失效在 Calendars 區塊的帳號那一列標紅並說明（Reconnect）；改事件失敗用 `toast` 顯示 Google 的訊息，畫面改回原本的樣子。

介面文字英文；日期顯示照舊用 `journal.ts`。

## 4. 資料

### 4.1 合在一起的項目

現在的 `CalItem`（`CalendarView.tsx`）是日記的任務加上 `board`（Tasks 看板）。Google 的事件加一個 `ext`：

```ts
interface CalItem extends TaskItem {
  board?: { file: string; card: string; list: string };
  /** 外部日曆的事件（Google） */
  ext?: ExtEvent;
  date: string;            // 排在哪一天（當地時間 YYYY-MM-DD）
  time: TaskTime | null;   // 沿用 time.ts：從午夜起算的分鐘
  title: string;
  key: string;             // Google 的是 `gcal:<帳號>:<日曆>:<事件 id>:<日期>`
}

interface ExtEvent {
  account: string;         // 帳號 id
  calendar: string;        // Google 日曆 id
  id: string;              // 事件 id（重複事件的單次是 instance id）
  recurring?: string;      // recurringEventId
  etag: string;
  allDay: boolean;
  start: string;           // 原本的開始、結束（RFC 3339 或全天的日期），改的時候用
  end: string;
  location?: string;
  description?: string;
  link?: string;           // htmlLink
  meet?: string;           // 會議連結
  readOnly: boolean;
  /** 跨天事件拆開後的第幾天／共幾天 */
  part?: [number, number];
}
```

`CalendarView` 拖曳、改狀態、刪除時看 `board`／`ext`／都沒有，決定改 Desk 檔案、Google 還是日記（現在的 `modifyCard`、`move` 照這個分開）。Google 事件沒有任務狀態，`setState` 不處理它們；`movable` 對 Google 事件是「不是唯讀」。

### 4.2 存在哪裡

| 東西 | 位置 | 同步 |
|---|---|---|
| 帳號（id、Email、名稱）、Client ID、每個日曆的顯示開關與顏色、快速新增上次選的日曆 | App 設定資料夾的 `calendar.json`（和 `git.json` 一樣，本機） | 不同步 |
| 權杖（refresh token）、Client Secret | 系統鑰匙圈（`keyring`，服務名稱 `Banyan Calendar`，使用者是帳號 id；Secret 是 `client`） | 不同步，不交給前端 |
| 事件快取、`syncToken` | App 設定資料夾的 `calendar-cache.json`（一個帳號、一個日曆一份） | 不同步 |

都不放在使用者的資料夾：帳號只屬於這台裝置，快取隨時可以從 Google 重新拿。所以不加 Vault 的文件種類、沒有版本歷史，也不進 Alt＋F 搜尋（第 9 節）。

## 5. 連線（Rust，`src-tauri/src/gcal.rs`）

照 Banyan Git 的 GitHub Issues（`git.rs` 的 `git_github`）：Rust 拿權杖、組請求，前端只傳資料。

- **登入 `gcal_login`**：OAuth 2.0 的「桌面應用程式」流程＋PKCE。Rust 在 `127.0.0.1` 開一個臨時的連接埠等轉址，用 `tauri-plugin-opener` 打開系統瀏覽器到 Google 的登入頁；拿到授權碼後換權杖，refresh token 存進鑰匙圈，用 `userinfo` 拿 Email 當帳號名稱，回傳帳號資料（不含權杖）。等五分鐘沒回來就取消。
- **權限（scope）**：`https://www.googleapis.com/auth/calendar.events`（讀寫事件）加列出日曆清單的唯讀權限（`calendar.calendarlist.readonly`；不能用就用 `calendar.readonly`，實作時確認）、`openid email`。
- **呼叫 `gcal_request(account, method, path, query?, body?)`**：路徑白名單 `gcal_path`（只有 `/calendar/v3/users/me/calendarList` 與 `/calendar/v3/calendars/<id>/events[/<id>[/instances]]`，擋 `..`；方法只有 GET、POST、PATCH、DELETE），存取權杖過期就用 refresh token 換新的再試一次；回傳狀態碼、`ETag` 與內文（像 `GhOut`）。refresh token 失效（使用者在 Google 撤銷）時回傳固定的錯誤，前端標成 Reconnect。
- **登出 `gcal_disconnect`**：向 Google 撤銷權杖、刪掉鑰匙圈的那一筆，前端刪掉帳號與快取。
- **設定 `gcal_state_read`／`gcal_state_write`**（`calendar.json`）、`gcal_secret_set`（Client Secret 進鑰匙圈）。
- HTTP 用已經有的 `reqwest`＋rustls（和 updater、GitHub Issues 一樣，不加新的套件）。所有指令只在桌面版（`#[cfg(desktop)]`），加進 `generate_handler!`；Android 不編譯這些，`cargo check --target aarch64-linux-android` 要照樣過。

## 6. 同步與修改（前端，`src/calendar/`）

- **`google.ts`（純函式，寫測試）**：Google 事件 → `CalItem`（全天、時區、跨天拆開、唯讀判斷、會議連結）；`CalItem` 的修改 → PATCH 的內文（拖到別天、別的時間要保留原本的長度與時區）；`syncToken` 回來的變更套到快取（`status: "cancelled"` 是刪掉）。
- **`useGoogleCalendar.ts`**：讀 `calendar.json` 與快取，先畫快取的；接著每個顯示中的日曆 `events.list`（`singleEvents=true` 讓 Google 展開重複事件、`timeMin`／`timeMax` 是目前看的範圍前後各幾個月，有 `syncToken` 就只拿變更；410 表示 `syncToken` 過期，從頭拿一次）。視窗拿到焦點、每 5 分鐘、打開行事曆時重新讀。帳號清單與日曆清單也在這裡（`calendarList.list`）。
- **修改**：畫面先改（快取裡那一筆換成改過的），送 PATCH 帶 `If-Match: <etag>`；
  - 成功：用回傳的事件換掉快取那一筆。
  - 412（別人在 Google 改過）：重新讀那一筆，畫面換成 Google 上的，提示「Changed in Google Calendar. Try again.」，不蓋掉對方。
  - 其他失敗：改回原本的，`toast` 顯示 Google 的訊息。
- **復原**：Google 事件的修改也進行事曆的 Undo（`toast` 的 Undo）：改的 Undo 是把原本的值 PATCH 回去；刪除的 Undo 是用刪掉前的資料重新建立（`events.insert`；重複事件的單次改回 `status: "confirmed"`）。這個做法實作時要在真的 Google 帳號上驗證。
- **重複事件**：拖曳或在詳細視窗改重複事件的單次時，先問「This event／All events」。This event＝PATCH 那個 instance（Google 自己變成例外）；All events＝PATCH `recurringEventId` 那一筆（時間是用拖曳的差距算出新的開始，不是直接寫拖到的日期）。
- **新增**：`events.insert` 到選的日曆，全天的用 `date`、有時間的用 `dateTime`＋電腦的時區。
- **Demo 與瀏覽器預覽**：沒有 Rust 時換成 `demoCalendar.ts`（一個示範帳號、兩個日曆、幾筆事件，包含全天、跨天、重複的；改了只存在記憶體），和 Git 的 `demoGit.ts` 一樣經過 `api.ts` 換掉。

## 7. 要注意的細節

- **全天事件的結束日不算在內**：Google 一天的全天事件是 `start.date = 12-06`、`end.date = 12-07`。轉成 `CalItem` 時減一天、寫回時加一天。測試要釘住。
- **時區**：有時間的事件依 `dateTime`（帶時差）換成電腦的當地時間再取 `YYYY-MM-DD`＋分鐘；改時間時寫回當地時間，保留原本的 `timeZone` 欄位。
- **跨天事件**：每一天一個 `CalItem`（`part`）：第一天從開始到 24:00、中間整天放在全天列、最後一天 0:00 到結束；拖曳任何一段都是搬整個事件。
- **大小**：只拿看得到的範圍附近，不要一次拿全部歷史；快取超過範圍很多的就丟掉。
- **權杖安全**：權杖、Client Secret 不進前端、不寫進 log、不進 git；前端拿不到任意網址的請求（白名單）。

## 8. 平台

| 平台 | 第一版 | 之後 |
|---|---|---|
| Windows、macOS 桌面版 | ● 本機登入 Google（第 5 節） | — |
| 網頁版（Station／Vault） | 不顯示 Calendars 區塊與 Google 事件（`platform.ts` 判斷） | Station 登入 Google（伺服器上的 OAuth 用戶端），經 Vault API 提供事件與修改；網頁版、Android 都用它 |
| Android | 同上 | 同上 |
| 網頁 Demo | ● 示範事件（`demoCalendar.ts`） | — |

## 9. 跨模組整合（設計規範第 9 節）

| 整合點 | 第一版 |
|---|---|
| 行事曆 | ● 本體 |
| 日記上方的「該做的事」（`DayAgenda`） | ● 列出那天的 Google 事件（唯讀，點了打開行事曆那天並選取） |
| Overdue、Tasks 視窗（`TasksButton`） | 不列：Google 事件不是任務 |
| `[[連結]]`、反向連結、搜尋 | 不接：事件不在使用者的資料夾 |
| 白板卡片、放到 Desk | 之後再想（要的話是參照卡片 `CardRef`，不複製內容） |
| 收藏、最近、版本歷史、Vault 同步 | 不接 |

## 10. 使用者要先做的設定

Banyan 不附 Google 的 OAuth 用戶端（要 Google 審查），先用使用者自己的：

1. Google Cloud Console 建一個專案，啟用 **Google Calendar API**。
2. 設定 OAuth 同意畫面：類型 External，填 App 名稱與 Email，加上第 5 節的權限。**發佈成正式（In production）**：停在「測試中」時 refresh token 7 天就失效（Google 的規定，實作時再確認一次）；正式但沒送審查的，登入時會出現「Google 尚未驗證這個應用程式」，按「繼續」即可，自己用沒問題。
3. 建一個「桌面應用程式（Desktop app）」類型的 OAuth 用戶端，拿到 Client ID 與 Client Secret，填進 Banyan 設定的 Calendars 區塊。

設定畫面要寫一段簡短的說明（這三步）並附 Google Cloud Console 的連結。

## 11. 步驟

1. **Rust**：`gcal.rs`（登入、`gcal_request`＋白名單、換權杖、登出、設定、Secret），測試白名單與 PKCE；`generate_handler!`；`cargo check`（含 Android target）。
2. **轉換**：`src/calendar/google.ts`＋測試（全天、時區、跨天、唯讀、PATCH 內文、套用 `syncToken` 變更）。
3. **連線與快取**：`src/calendar/api.ts`（桌面版是 Rust，其他是 `demoCalendar.ts`）、`useGoogleCalendar.ts`。
4. **設定**：`Settings.tsx` 的 Calendars 區塊（Client ID／Secret、Connect、帳號清單、Reconnect）。
5. **看**：`CalendarView` 合進 Google 事件、右欄日曆清單與開關、顏色。
6. **改**：拖曳、詳細視窗、快速新增選日曆、刪除、Undo、重複事件的 This event／All events、412 的處理。
7. **整合**：`DayAgenda`。
8. **驗證**：`npm test`、`npm run build`、`cargo test`；Demo 預覽（寬、760px、375px、深色）；`npm run tauri dev` 用真的 Google 帳號走一遍登入、看、拖曳、改、刪、Undo、在 Google 那邊同時改（412）、撤銷權杖（Reconnect）。
9. **文件**：`Features.md`（行事曆一節與已知限制）、`CLAUDE.md`（`gcal.rs`、`src/calendar/` 的規則）、`DesignGuide.md` 第 9 節的行事曆列、工作紀錄；這份留下還沒做的。

## 12. 還沒決定

- **獨立的 Calendar App**：要不要像 Journal／Desk／Drawer／Git 一樣拆成第五個 App（桌面版是頁面列的第五區；Android、網頁版是獨立的 Banyan Calendar）。拆的話：`apps.ts` 的 `AppId` 加 `calendar`、`appOfView` 的 `bujo` 改到它，`Mobile.md`、`DesignGuide.md` 第 2 節一起改。
- **Station 代為連線**（第 8 節）：OAuth 用戶端放在 Station、事件經 Vault API；要不要讓桌面版也改走 Station（只登入一次）。
- **Banyan 的事件放上 Google**：在 Google 建一個「Banyan」日曆，把日記裡的事件放上去，手機的 Google 日曆也看得到（單向，日記仍是本體）。
- **其他服務**：Microsoft 365（Graph API）、iCloud（CalDAV）照同一個 `ExtEvent` 做。
