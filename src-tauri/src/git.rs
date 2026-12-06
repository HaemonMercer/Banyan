// ─── Banyan Git（第四個 App，只有桌面版）────────────────────────────
//
// 用系統安裝的 git.exe（Git for Windows），跟 GitHub Desktop、Fork 一樣，設定、hooks、LFS 都照使用者的。
// 前端只傳資料（路徑、分支名稱、訊息），指令與參數一律在這裡組：分支、提交這類參數不能以 `-` 開頭，檔案路徑放在 `--` 後面，
// 所以前端（就算被注入）也沒辦法加 `-c core.sshCommand=…`、`--upload-pack=…` 這類能執行程式的選項。
// 輸出的解析在前端（`src/git/parse.ts`，純函式、有測試），這裡只回傳原始文字。
//
// 帳號（多帳號）：資料（名稱、Email、主機、使用者名稱、SSH 金鑰路徑）存在 App 設定資料夾的 `git.json`（本機的，不同步），
// 權杖（Personal access token）存在 Windows 認證管理員（keyring，服務名稱 `Banyan Git`、使用者是帳號 id），不回傳給前端。
// 網路操作帶帳號時，權杖經環境變數交給一次性的 credential helper；提交時用環境變數設作者與提交者。

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const KEYRING_SERVICE: &str = "Banyan Git";

/// 一次 git 的結果
#[derive(Serialize, Debug)]
pub struct Out {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

/// 前端傳來的帳號（權杖不在這裡，用 id 從認證管理員拿）
#[derive(Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Account {
    pub id: String,
    pub name: String,
    pub email: String,
    pub username: String,
    pub ssh_key: Option<String>,
}

// ─── 參數檢查 ────────────────────────────────────────────────

/// 分支、標籤、提交、遠端名稱：不能是空的、不能以 `-` 開頭（會被當成選項）、不能有控制字元
fn arg(s: &str, what: &str) -> Result<String, String> {
    let t = s.trim();
    if t.is_empty() {
        return Err(format!("Missing {what}"));
    }
    if t.starts_with('-') || t.chars().any(|c| c.is_control()) {
        return Err(format!("Invalid {what}: {t}"));
    }
    Ok(t.to_string())
}

/// 檔案路徑（相對於儲存庫，放在 `--` 後面）：不能有控制字元
fn paths(list: &[String]) -> Result<Vec<String>, String> {
    if list.is_empty() {
        return Err("No files".into());
    }
    list.iter()
        .map(|p| {
            if p.is_empty() || p.chars().any(|c| c == '\0') {
                Err(format!("Invalid path: {p}"))
            } else {
                Ok(p.clone())
            }
        })
        .collect()
}

/// 儲存庫裡的相對路徑（捨棄前要先備份、`dir.join` 的那些）：不能是絕對路徑、不能有 `..`，否則會讀寫到儲存庫外面
fn inside(list: &[String]) -> Result<(), String> {
    use std::path::Component;
    for p in list {
        let ok = !p.is_empty()
            && !p.contains('\0')
            && Path::new(p).components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir));
        if !ok {
            return Err(format!("Invalid path: {p}"));
        }
    }
    Ok(())
}

/// 儲存庫的資料夾：要存在
fn repo_dir(repo: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(repo);
    if !p.is_dir() {
        return Err(format!("Folder not found: {repo}"));
    }
    Ok(p)
}

/// SSH 金鑰路徑 → `core.sshCommand`（Git for Windows 的 ssh 吃正斜線；路徑不能有引號）
fn ssh_command(key: &str) -> Result<String, String> {
    if key.contains('\'') || key.contains('"') || key.chars().any(|c| c.is_control()) {
        return Err("The SSH key path can't contain quotes".into());
    }
    Ok(format!("ssh -i '{}' -o IdentitiesOnly=yes", key.replace('\\', "/")))
}

/// 只在 `get` 時回答帳號與權杖的 credential helper（值在環境變數，不出現在命令列）
const CRED_HELPER: &str =
    "!f() { test \"$1\" = get && echo \"username=$BANYAN_GIT_USER\" && echo \"password=$BANYAN_GIT_TOKEN\"; }; f";

// ─── 權杖（Windows 認證管理員） ─────────────────────────────────

#[cfg(desktop)]
fn token_get(id: &str) -> Option<String> {
    keyring::Entry::new(KEYRING_SERVICE, id).ok()?.get_password().ok()
}
#[cfg(not(desktop))]
fn token_get(_id: &str) -> Option<String> {
    None
}

// ─── 執行 git ────────────────────────────────────────────────

struct Run<'a> {
    repo: Option<&'a Path>,
    args: Vec<String>,
    account: Option<&'a Account>,
    /// 網路操作：帶權杖、SSH 金鑰
    network: bool,
    stdin: Option<&'a str>,
    /// 額外的環境變數（快照用暫時的索引檔 GIT_INDEX_FILE）
    envs: Vec<(String, String)>,
}

impl<'a> Run<'a> {
    fn new(repo: Option<&'a Path>, args: &[&str]) -> Self {
        Run { repo, args: args.iter().map(|s| s.to_string()).collect(), account: None, network: false, stdin: None, envs: Vec::new() }
    }
    fn arg(mut self, a: impl Into<String>) -> Self {
        self.args.push(a.into());
        self
    }
    fn args(mut self, a: impl IntoIterator<Item = String>) -> Self {
        self.args.extend(a);
        self
    }
    fn account(mut self, a: Option<&'a Account>, network: bool) -> Self {
        self.account = a;
        self.network = network;
        self
    }
    fn env(mut self, k: &str, v: impl Into<String>) -> Self {
        self.envs.push((k.to_string(), v.into()));
        self
    }
    fn stdin(mut self, s: &'a str) -> Self {
        self.stdin = Some(s);
        self
    }

    /// 組好的 Command（測試用得到，不執行）
    fn command(&self) -> Result<Command, String> {
        let mut cmd = Command::new("git");
        if let Some(r) = self.repo {
            cmd.arg("-C").arg(r);
        }
        // 檔名照原樣（不要 "\346\227\245" 這種跳脫）、不要顏色、禁止會執行程式的 ext:: 傳輸
        cmd.args(["-c", "core.quotepath=false", "-c", "color.ui=false", "-c", "protocol.ext.allow=never"]);
        cmd.env("GIT_TERMINAL_PROMPT", "0").env("GIT_OPTIONAL_LOCKS", "0").env("LC_ALL", "C");
        for (k, v) in &self.envs {
            cmd.env(k, v);
        }
        if let Some(a) = self.account {
            if !a.name.trim().is_empty() {
                cmd.env("GIT_AUTHOR_NAME", &a.name).env("GIT_COMMITTER_NAME", &a.name);
            }
            if !a.email.trim().is_empty() {
                cmd.env("GIT_AUTHOR_EMAIL", &a.email).env("GIT_COMMITTER_EMAIL", &a.email);
            }
            if self.network {
                if let Some(token) = token_get(&a.id) {
                    // 清掉其他 helper（例如 GCM 記住的別的帳號），只用這個帳號
                    cmd.args(["-c", "credential.helper=", "-c"]).arg(format!("credential.helper={CRED_HELPER}"));
                    let user = if a.username.trim().is_empty() { "x-access-token" } else { a.username.trim() };
                    cmd.env("BANYAN_GIT_USER", user).env("BANYAN_GIT_TOKEN", token);
                }
                if let Some(key) = a.ssh_key.as_deref().filter(|k| !k.trim().is_empty()) {
                    cmd.arg("-c").arg(format!("core.sshCommand={}", ssh_command(key.trim())?));
                }
            }
        }
        cmd.args(&self.args);
        cmd.stdin(if self.stdin.is_some() { Stdio::piped() } else { Stdio::null() });
        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // 不要閃出主控台視窗
            cmd.creation_flags(0x0800_0000);
        }
        Ok(cmd)
    }

    /// 執行；結束碼不是 0 也回傳 Out
    fn out(self) -> Result<Out, String> {
        let mut child = self.command()?.spawn().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                "Git isn't installed. Install Git for Windows from git-scm.com and restart Banyan Git.".to_string()
            } else {
                e.to_string()
            }
        })?;
        if let Some(input) = self.stdin {
            if let Some(mut w) = child.stdin.take() {
                w.write_all(input.as_bytes()).map_err(|e| e.to_string())?;
            }
        }
        let o = child.wait_with_output().map_err(|e| e.to_string())?;
        Ok(Out {
            code: o.status.code().unwrap_or(-1),
            stdout: String::from_utf8_lossy(&o.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&o.stderr).into_owned(),
        })
    }

    /// 執行；結束碼不是 0 就是錯誤（訊息是 git 的 stderr）
    fn ok(self) -> Result<String, String> {
        let o = self.out()?;
        if o.code == 0 {
            Ok(o.stdout)
        } else {
            let msg = o.stderr.trim();
            Err(if msg.is_empty() { o.stdout.trim().to_string() } else { msg.to_string() })
        }
    }
}

/// 在背景執行緒跑（git 可能很久：clone、push），不擋住介面
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

fn has_head(repo: &Path) -> bool {
    Run::new(Some(repo), &["rev-parse", "--verify", "-q", "HEAD"]).ok().is_ok()
}

fn git_path(repo: &Path, name: &str) -> Option<PathBuf> {
    let p = Run::new(Some(repo), &["rev-parse", "--git-path", name]).ok().ok()?;
    let p = PathBuf::from(p.trim());
    Some(if p.is_absolute() { p } else { repo.join(p) })
}

// ─── 指令 ────────────────────────────────────────────────────

#[tauri::command]
pub async fn git_version() -> Result<String, String> {
    blocking(|| Run::new(None, &["--version"]).ok().map(|s| s.trim().to_string())).await
}

/// 資料夾所在儲存庫的最上層（不是儲存庫就是錯誤）
#[tauri::command]
pub async fn git_root(path: String) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&path)?;
        let top = Run::new(Some(&dir), &["rev-parse", "--show-toplevel"]).ok().map_err(|_| format!("Not a Git repository: {path}"))?;
        Ok(PathBuf::from(top.trim()).to_string_lossy().replace('/', std::path::MAIN_SEPARATOR_STR))
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// `status --porcelain=v2 -z --branch`
    porcelain: String,
    /// 進行中的操作：merge、cherry-pick、revert、rebase（沒有是 null）
    op: Option<String>,
    /// MERGE_MSG（合併、cherry-pick 衝突時的預設訊息）
    merge_msg: Option<String>,
}

#[tauri::command]
pub async fn git_status(repo: String) -> Result<Status, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let porcelain = Run::new(Some(&dir), &["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all"]).ok()?;
        let exists = |n: &str| git_path(&dir, n).is_some_and(|p| p.exists());
        let op = if exists("rebase-merge") || exists("rebase-apply") {
            Some("rebase")
        } else if exists("MERGE_HEAD") {
            Some("merge")
        } else if exists("CHERRY_PICK_HEAD") {
            Some("cherry-pick")
        } else if exists("REVERT_HEAD") {
            Some("revert")
        } else {
            None
        };
        let merge_msg = git_path(&dir, "MERGE_MSG").and_then(|p| std::fs::read_to_string(p).ok());
        Ok(Status { porcelain, op: op.map(String::from), merge_msg })
    })
    .await
}

/// 提交清單（`parse.ts` 的 `LOG_FORMAT`）。refs 空的＝所有分支、遠端、標籤與 HEAD
#[tauri::command]
pub async fn git_log(repo: String, refs: Vec<String>, skip: u32, limit: u32, path: Option<String>) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        if !has_head(&dir) && refs.is_empty() {
            return Ok(String::new());
        }
        let mut run = Run::new(
            Some(&dir),
            &["log", "--date-order", "--decorate=full", "-z", "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s"],
        )
        .arg(format!("--skip={skip}"))
        .arg(format!("--max-count={}", limit.clamp(1, 5000)));
        if refs.is_empty() {
            run = run.args(["--branches", "--remotes", "--tags", "HEAD"].map(String::from));
        } else {
            for r in &refs {
                run = run.arg(arg(r, "ref")?);
            }
        }
        run = run.arg("--");
        if let Some(p) = path.filter(|p| !p.is_empty()) {
            run = run.args(paths(&[p])?);
        }
        run.ok()
    })
    .await
}

/// 訊息提到任務（`T-12`）的提交，所有分支與遠端，最多 3000 筆（`tasks.ts` 的 `parseTaskCommits`；樣式固定，不收前端的參數）
#[tauri::command]
pub async fn git_task_commits(repo: String) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        if !has_head(&dir) {
            return Ok(String::new());
        }
        Run::new(
            Some(&dir),
            &[
                "log",
                "--branches",
                "--remotes",
                "HEAD",
                "--max-count=3000",
                "-i",
                "--grep=T-[0-9]",
                "-z",
                "--format=%H%x1f%an%x1f%at%x1f%s%x1f%b",
                "--",
            ],
        )
        .ok()
    })
    .await
}

/// 一個提交的完整資料（`parse.ts` 的 `parseCommitInfo`）
#[tauri::command]
pub async fn git_commit_info(repo: String, sha: String) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["show", "-s", "--decorate=full", "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ce%x1f%ct%x1f%D%x1f%B"])
            .arg(arg(&sha, "commit")?)
            .ok()
    })
    .await
}

/// 提交改了哪些檔案（`--name-status -z`）；parent 沒有＝第一個提交
#[tauri::command]
pub async fn git_commit_files(repo: String, sha: String, parent: Option<String>) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let sha = arg(&sha, "commit")?;
        match parent.filter(|p| !p.is_empty()) {
            Some(p) => Run::new(Some(&dir), &["diff", "--name-status", "-z", "-M"]).arg(arg(&p, "commit")?).arg(sha).ok(),
            None => Run::new(Some(&dir), &["diff-tree", "--root", "-r", "--no-commit-id", "--name-status", "-z", "-M"]).arg(sha).ok(),
        }
    })
    .await
}

/// 提交裡的所有檔案（`ls-tree -r -z --name-only`；筆記引用程式碼時挑檔案）
#[tauri::command]
pub async fn git_tree_files(repo: String, sha: String) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["ls-tree", "-r", "-z", "--name-only"]).arg(arg(&sha, "commit")?).ok()
    })
    .await
}

/// 提交裡某個檔案的內容（筆記的程式碼引用；太大的不讀）
const FILE_AT_MAX: u64 = 2 * 1024 * 1024;

fn blob_spec(sha: &str, path: &str) -> Result<String, String> {
    let sha = arg(sha, "commit")?;
    if path.is_empty() || path.chars().any(|c| c.is_control()) {
        return Err(format!("Invalid path: {path}"));
    }
    Ok(format!("{sha}:{}", path.trim_start_matches("./")))
}

#[tauri::command]
pub async fn git_file_at(repo: String, sha: String, path: String) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let spec = blob_spec(&sha, &path)?;
        let size: u64 = Run::new(Some(&dir), &["cat-file", "-s"]).arg(spec.clone()).ok()?.trim().parse().map_err(|_| "Couldn't read the file size".to_string())?;
        if size > FILE_AT_MAX {
            return Err(format!("This file is too large to show ({:.1} MB).", size as f64 / 1048576.0));
        }
        Run::new(Some(&dir), &["cat-file", "blob"]).arg(spec).ok()
    })
    .await
}

/// 差異（unified diff）。kind：unstaged、staged、untracked（新檔案整個是新增）、commit（sha 對 parent）
#[tauri::command]
pub async fn git_diff(
    repo: String,
    kind: String,
    files: Vec<String>,
    sha: Option<String>,
    parent: Option<String>,
    context: Option<u32>,
) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let files = paths(&files)?;
        let u = format!("-U{}", context.unwrap_or(3).min(10_000));
        let base = ["diff", "--no-color", "--no-ext-diff", "-M"];
        match kind.as_str() {
            "unstaged" => Run::new(Some(&dir), &base).arg(u).arg("--").args(files).ok(),
            "staged" => Run::new(Some(&dir), &base).arg(u).arg("--cached").arg("--").args(files).ok(),
            "untracked" => {
                // --no-index 有差異時結束碼是 1
                let o = Run::new(Some(&dir), &["diff", "--no-color", "--no-ext-diff", "--no-index"])
                    .arg(u)
                    .arg("--")
                    .arg("/dev/null")
                    .arg(files[0].clone())
                    .out()?;
                if o.code <= 1 { Ok(o.stdout) } else { Err(o.stderr) }
            }
            "commit" => {
                let sha = arg(sha.as_deref().unwrap_or(""), "commit")?;
                match parent.filter(|p| !p.is_empty()) {
                    Some(p) => Run::new(Some(&dir), &base).arg(u).arg(arg(&p, "commit")?).arg(sha).arg("--").args(files).ok(),
                    None => Run::new(Some(&dir), &["show", "--no-color", "--no-ext-diff", "-M", "--format="])
                        .arg(u)
                        .arg(sha)
                        .arg("--")
                        .args(files)
                        .ok(),
                }
            }
            _ => Err(format!("Unknown diff: {kind}")),
        }
    })
    .await
}

#[tauri::command]
pub async fn git_stage(repo: String, files: Vec<String>) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["add", "-A", "--"]).args(paths(&files)?).ok().map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_unstage(repo: String, files: Vec<String>) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let files = paths(&files)?;
        if has_head(&dir) {
            Run::new(Some(&dir), &["restore", "--staged", "--"]).args(files).ok().map(|_| ())
        } else {
            // 還沒有任何提交：從索引拿掉
            Run::new(Some(&dir), &["rm", "--cached", "-r", "-q", "--"]).args(files).ok().map(|_| ())
        }
    })
    .await
}

/// 套用 patch（逐段、逐行暫存）：cached＝改索引，reverse＝反過來（取消暫存、捨棄）
#[tauri::command]
pub async fn git_apply(repo: String, patch: String, cached: bool, reverse: bool) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let mut run = Run::new(Some(&dir), &["apply", "--recount", "--whitespace=nowarn"]);
        if cached {
            run = run.arg("--cached");
        }
        if reverse {
            run = run.arg("--reverse");
        }
        run.arg("-").stdin(&patch).ok().map(|_| ())
    })
    .await
}

/// 捨棄的檔案先備份到暫存資料夾，前端的 Undo 用 `git_discard_undo` 放回去（`Design/DesignGuide.md`：能復原就不問）
fn discard_dir(id: &str) -> PathBuf {
    std::env::temp_dir().join("banyan-git-discard").join(id)
}

#[tauri::command]
pub async fn git_discard(repo: String, tracked: Vec<String>, untracked: Vec<String>) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        inside(&tracked)?;
        inside(&untracked)?;
        // 同一毫秒捨棄兩次也不共用備份資料夾（Undo 只收數字）
        static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let id = format!(
            "{}{:04}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0),
            SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed) % 10_000
        );
        let backup = discard_dir(&id);
        for f in tracked.iter().chain(untracked.iter()) {
            let src = dir.join(f);
            if src.is_file() {
                let to = backup.join(f);
                if let Some(p) = to.parent() {
                    std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
                }
                std::fs::copy(&src, &to).map_err(|e| e.to_string())?;
            }
        }
        if !tracked.is_empty() {
            Run::new(Some(&dir), &["restore", "--worktree", "--"]).args(paths(&tracked)?).ok()?;
        }
        if !untracked.is_empty() {
            Run::new(Some(&dir), &["clean", "-f", "-q", "--"]).args(paths(&untracked)?).ok()?;
        }
        Ok(id)
    })
    .await
}

#[tauri::command]
pub async fn git_discard_undo(repo: String, id: String) -> Result<(), String> {
    blocking(move || {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
            return Err("Invalid backup".into());
        }
        let dir = repo_dir(&repo)?;
        let backup = discard_dir(&id);
        fn walk(from: &Path, rel: &Path, out: &mut Vec<PathBuf>) {
            if let Ok(rd) = std::fs::read_dir(from.join(rel)) {
                for e in rd.flatten() {
                    let r = rel.join(e.file_name());
                    if e.path().is_dir() { walk(from, &r, out) } else { out.push(r) }
                }
            }
        }
        let mut files = Vec::new();
        walk(&backup, Path::new(""), &mut files);
        for r in files {
            let to = dir.join(&r);
            if let Some(p) = to.parent() {
                std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
            }
            std::fs::copy(backup.join(&r), to).map_err(|e| e.to_string())?;
        }
        let _ = std::fs::remove_dir_all(&backup);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn git_commit(repo: String, message: String, amend: bool, account: Option<Account>) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        if message.trim().is_empty() && !amend {
            return Err("Write a commit message first.".into());
        }
        // 修改上一個提交、沒寫訊息：沿用原本的訊息（`-F -` 給空的會讓 git 因為訊息是空的而中止）
        if amend && message.trim().is_empty() {
            return Run::new(Some(&dir), &["commit", "--amend", "--no-edit"]).account(account.as_ref(), false).ok().map(|_| ());
        }
        let mut run = Run::new(Some(&dir), &["commit", "--cleanup=strip", "-F", "-"]).account(account.as_ref(), false);
        if amend {
            run = run.arg("--amend");
        }
        run.stdin(&message).ok().map(|_| ())
    })
    .await
}

/// 分支、遠端分支、標籤（`parse.ts` 的 `parseRefs`）
#[tauri::command]
pub async fn git_refs(repo: String) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(
            Some(&dir),
            &[
                "for-each-ref",
                "--format=%(refname)%1f%(objectname)%1f%(*objectname)%1f%(upstream:short)%1f%(upstream:track)%1f%(HEAD)%1f%(committerdate:unix)%1f%(subject)%1e",
                "refs/heads",
                "refs/remotes",
                "refs/tags",
            ],
        )
        .ok()
    })
    .await
}

#[tauri::command]
pub async fn git_stashes(repo: String) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["stash", "list", "-z", "--format=%gd%x1f%H%x1f%ct%x1f%gs"]).ok()
    })
    .await
}

#[tauri::command]
pub async fn git_remotes(repo: String) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["remote", "-v"]).ok()
    })
    .await
}

#[tauri::command]
pub async fn git_identity(repo: String) -> Result<(String, String), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let get = |k: &str| Run::new(Some(&dir), &["config", "--get", k]).ok().map(|s| s.trim().to_string()).unwrap_or_default();
        Ok((get("user.name"), get("user.email")))
    })
    .await
}

/// 切換：branch＝本機分支、track＝從遠端分支建立追蹤的本機分支、detach＝某個提交
#[tauri::command]
pub async fn git_checkout(repo: String, target: String, mode: String) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let t = arg(&target, "branch")?;
        let run = match mode.as_str() {
            "branch" => Run::new(Some(&dir), &["switch"]).arg(t),
            "track" => Run::new(Some(&dir), &["switch", "--track"]).arg(t),
            "detach" => Run::new(Some(&dir), &["switch", "--detach"]).arg(t),
            _ => return Err(format!("Unknown checkout: {mode}")),
        };
        run.ok().map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_branch_create(repo: String, name: String, start: Option<String>, checkout: bool) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let name = arg(&name, "branch name")?;
        let mut run = if checkout { Run::new(Some(&dir), &["switch", "-c"]) } else { Run::new(Some(&dir), &["branch"]) }.arg(name);
        if let Some(s) = start.filter(|s| !s.is_empty()) {
            run = run.arg(arg(&s, "start point")?);
        }
        run.ok().map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_branch_delete(repo: String, name: String, force: bool) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["branch", if force { "-D" } else { "-d" }]).arg(arg(&name, "branch")?).ok().map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_branch_rename(repo: String, from: String, to: String) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["branch", "-m"]).arg(arg(&from, "branch")?).arg(arg(&to, "branch name")?).ok().map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_tag_create(repo: String, name: String, target: String, message: Option<String>) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let name = arg(&name, "tag name")?;
        let target = arg(&target, "commit")?;
        match message.filter(|m| !m.trim().is_empty()) {
            Some(m) => Run::new(Some(&dir), &["tag", "-a", "-F", "-"]).arg(name).arg(target).stdin(&m).ok().map(|_| ()),
            None => Run::new(Some(&dir), &["tag"]).arg(name).arg(target).ok().map(|_| ()),
        }
    })
    .await
}

#[tauri::command]
pub async fn git_tag_delete(repo: String, name: String) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["tag", "-d"]).arg(arg(&name, "tag")?).ok().map(|_| ())
    })
    .await
}

/// 會改工作目錄、可能衝突的操作：merge、cherry-pick、revert。衝突不是錯誤（回傳 Out，前端看狀態）
#[tauri::command]
pub async fn git_integrate(repo: String, op: String, target: String, account: Option<Account>) -> Result<Out, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let t = arg(&target, "commit")?;
        let run = match op.as_str() {
            "merge" => Run::new(Some(&dir), &["merge", "--no-edit"]),
            "cherry-pick" => Run::new(Some(&dir), &["cherry-pick"]),
            "revert" => Run::new(Some(&dir), &["revert", "--no-edit"]),
            _ => return Err(format!("Unknown operation: {op}")),
        };
        run.account(account.as_ref(), false).arg(t).out()
    })
    .await
}

/// 進行中的操作：abort 或 continue（continue 不開編輯器，用 MERGE_MSG）
#[tauri::command]
pub async fn git_sequence(repo: String, op: String, action: String, account: Option<Account>) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        if !["merge", "cherry-pick", "revert", "rebase"].contains(&op.as_str()) {
            return Err(format!("Unknown operation: {op}"));
        }
        let flag = match action.as_str() {
            "abort" => "--abort",
            "continue" => "--continue",
            "skip" if op != "merge" => "--skip",
            _ => return Err(format!("Unknown action: {action}")),
        };
        Run::new(Some(&dir), &["-c", "core.editor=true"]).arg(op).arg(flag).account(account.as_ref(), false).ok().map(|_| ())
    })
    .await
}

/// reset：soft（Undo 提交）、mixed、hard
#[tauri::command]
pub async fn git_reset(repo: String, target: String, mode: String) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let m = match mode.as_str() {
            "soft" => "--soft",
            "mixed" => "--mixed",
            "hard" => "--hard",
            _ => return Err(format!("Unknown reset: {mode}")),
        };
        Run::new(Some(&dir), &["reset", "-q", m]).arg(arg(&target, "commit")?).ok().map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_fetch(repo: String, remote: Option<String>, account: Option<Account>) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let run = Run::new(Some(&dir), &["fetch", "--prune", "--tags"]).account(account.as_ref(), true);
        let run = match remote.filter(|r| !r.is_empty()) {
            Some(r) => run.arg(arg(&r, "remote")?),
            None => run.arg("--all"),
        };
        run.out().and_then(|o| if o.code == 0 { Ok(o.stderr) } else { Err(o.stderr.trim().to_string()) })
    })
    .await
}

#[tauri::command]
pub async fn git_pull(repo: String, rebase: bool, account: Option<Account>) -> Result<Out, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["pull", "--no-edit", if rebase { "--rebase" } else { "--no-rebase" }])
            .account(account.as_ref(), true)
            .out()
    })
    .await
}

#[tauri::command]
pub async fn git_push(
    repo: String,
    remote: String,
    branch: String,
    set_upstream: bool,
    force: bool,
    account: Option<Account>,
) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let mut run = Run::new(Some(&dir), &["push", "--porcelain"]).account(account.as_ref(), true);
        if set_upstream {
            run = run.arg("--set-upstream");
        }
        if force {
            run = run.arg("--force-with-lease");
        }
        let o = run.arg(arg(&remote, "remote")?).arg(arg(&branch, "branch")?).out()?;
        if o.code == 0 { Ok(o.stderr) } else { Err(o.stderr.trim().to_string()) }
    })
    .await
}

/// 遠端上刪除分支（`git push <remote> --delete <branch>`）
#[tauri::command]
pub async fn git_push_delete(repo: String, remote: String, branch: String, account: Option<Account>) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["push"])
            .account(account.as_ref(), true)
            .arg(arg(&remote, "remote")?)
            .arg("--delete")
            .arg(arg(&branch, "branch")?)
            .ok()
            .map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_stash_push(repo: String, message: String, untracked: bool, files: Vec<String>) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let mut run = Run::new(Some(&dir), &["stash", "push"]);
        if untracked {
            run = run.arg("--include-untracked");
        }
        if !message.trim().is_empty() {
            run = run.arg("-m").arg(message.trim().to_string());
        }
        if !files.is_empty() {
            run = run.arg("--").args(paths(&files)?);
        }
        run.ok().map(|_| ())
    })
    .await
}

/// stash：apply、pop、drop；store 是把 drop 掉的放回去（Undo）
#[tauri::command]
pub async fn git_stash_op(repo: String, op: String, stash: String, message: Option<String>) -> Result<Out, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let s = arg(&stash, "stash")?;
        match op.as_str() {
            "apply" | "pop" | "drop" => Run::new(Some(&dir), &["stash"]).arg(op).arg(s).out(),
            "store" => {
                let mut run = Run::new(Some(&dir), &["stash", "store"]);
                if let Some(m) = message.filter(|m| !m.is_empty()) {
                    run = run.arg("-m").arg(m);
                }
                run.arg(s).out()
            }
            _ => Err(format!("Unknown stash operation: {op}")),
        }
    })
    .await
}

#[tauri::command]
pub async fn git_remote_set(repo: String, name: String, url: Option<String>) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let name = arg(&name, "remote name")?;
        match url.filter(|u| !u.trim().is_empty()) {
            Some(u) => {
                let u = arg(&u, "URL")?;
                let exists = Run::new(Some(&dir), &["remote", "get-url"]).arg(name.clone()).ok().is_ok();
                Run::new(Some(&dir), &["remote", if exists { "set-url" } else { "add" }]).arg(name).arg(u).ok().map(|_| ())
            }
            None => Run::new(Some(&dir), &["remote", "remove"]).arg(name).ok().map(|_| ()),
        }
    })
    .await
}

/// clone 到 parent/name；回傳新儲存庫的路徑
#[tauri::command]
pub async fn git_clone(url: String, parent: String, name: String, account: Option<Account>) -> Result<String, String> {
    blocking(move || {
        let parent = repo_dir(&parent)?;
        let url = arg(&url, "URL")?;
        let name = name.trim();
        if name.is_empty() || name.contains(['/', '\\', ':']) || name.starts_with('.') {
            return Err(format!("Invalid folder name: {name}"));
        }
        let dest = parent.join(name);
        if dest.exists() {
            return Err(format!("{} already exists.", dest.display()));
        }
        Run::new(None, &["clone", "--"]).account(account.as_ref(), true).arg(url).arg(dest.to_string_lossy().into_owned()).ok()?;
        Ok(dest.to_string_lossy().into_owned())
    })
    .await
}

#[tauri::command]
pub async fn git_init(path: String) -> Result<String, String> {
    blocking(move || {
        let dir = PathBuf::from(&path);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Run::new(Some(&dir), &["init", "-q", "-b", "main"]).ok()?;
        Ok(dir.to_string_lossy().into_owned())
    })
    .await
}

// ─── 儲存庫設定檔（.gitignore、.gitattributes）與 Git LFS ───────────
//
// 介面（`RepoSettings.tsx`）照行編輯這兩個檔案（`gitFiles.ts`，只動必要的行），這裡只讀寫整個檔案；
// 檔名只能是這兩個，位置是儲存庫的最上層。

const REPO_FILES: [&str; 2] = [".gitignore", ".gitattributes"];

fn repo_file(repo: &str, name: &str) -> Result<PathBuf, String> {
    if !REPO_FILES.contains(&name) {
        return Err(format!("Can't edit {name} here"));
    }
    Ok(repo_dir(repo)?.join(name))
}

/// 沒有這個檔案是空字串
#[tauri::command]
pub fn git_repo_file_read(repo: String, name: String) -> Result<String, String> {
    match std::fs::read_to_string(repo_file(&repo, &name)?) {
        Ok(s) => Ok(s),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn git_repo_file_write(repo: String, name: String, text: String) -> Result<(), String> {
    let f = repo_file(&repo, &name)?;
    let tmp = f.with_extension("banyan-tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &f).map_err(|e| e.to_string())
}

/// 被忽略的檔案（`status --ignored`，`model.ts` 的 parseIgnored）
#[tauri::command]
pub async fn git_ignored(repo: String) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["status", "--porcelain=v2", "-z", "--ignored=matching", "--untracked-files=all"]).ok()
    })
    .await
}

/// 某個路徑被哪一條規則忽略（`check-ignore -v`）；沒被忽略是空字串
#[tauri::command]
pub async fn git_check_ignore(repo: String, path: String) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let o = Run::new(Some(&dir), &["check-ignore", "-v", "-n", "--no-index", "--"]).args(paths(&[path])?).out()?;
        // 結束碼 1＝沒被忽略；-n 時沒被忽略也會印出「::	路徑」
        match o.code {
            0 | 1 => Ok(if o.stdout.starts_with("::") { String::new() } else { o.stdout }),
            _ => Err(o.stderr.trim().to_string()),
        }
    })
    .await
}

/// 已經提交、卻符合忽略規則的檔案（規則對它們沒有作用，要先停止追蹤）
#[tauri::command]
pub async fn git_tracked_ignored(repo: String) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["ls-files", "-z", "-c", "-i", "--exclude-standard"]).ok()
    })
    .await
}

/// 停止追蹤（從索引拿掉、檔案留在資料夾；提交後才生效）
#[tauri::command]
pub async fn git_untrack(repo: String, files: Vec<String>) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["rm", "--cached", "-r", "-q", "--"]).args(paths(&files)?).ok().map(|_| ())
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LfsInfo {
    /// git-lfs 的版本（沒裝是 null）
    version: Option<String>,
    /// 這台的 git 設定了 LFS 的 filter（`git lfs install` 過）
    enabled: bool,
    /// 這個儲存庫裝了 LFS 的 hooks（pre-push 等）
    hooks: bool,
}

#[tauri::command]
pub async fn git_lfs_info(repo: String) -> Result<LfsInfo, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let version = Run::new(Some(&dir), &["lfs", "version"]).ok().ok().map(|s| s.trim().to_string());
        let enabled = Run::new(Some(&dir), &["config", "--get", "filter.lfs.process"]).ok().is_ok_and(|s| !s.trim().is_empty());
        let hooks = git_path(&dir, "hooks/pre-push").and_then(|p| std::fs::read_to_string(p).ok()).is_some_and(|s| s.contains("git lfs"));
        Ok(LfsInfo { version, enabled, hooks })
    })
    .await
}

/// 在這個儲存庫啟用 LFS（filter 寫在儲存庫的設定、裝 hooks）
#[tauri::command]
pub async fn git_lfs_install(repo: String) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["lfs", "install", "--local"]).ok().map(|_| ())
    })
    .await
}

/// LFS 管理的檔案（`ls-files -l -s`：oid、* 已下載／- 只有指標、路徑、大小）
#[tauri::command]
pub async fn git_lfs_files(repo: String) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        if !has_head(&dir) {
            return Ok(String::new());
        }
        Run::new(Some(&dir), &["lfs", "ls-files", "-l", "-s"]).ok()
    })
    .await
}

/// 已經提交的檔案照新的 .gitattributes 重新加入（新加的 LFS 規則套到既有檔案；結果在變更裡看得到、可以取消暫存）
#[tauri::command]
pub async fn git_renormalize(repo: String) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["add", "--renormalize", "--", ":/"]).ok().map(|_| ())
    })
    .await
}

/// 下載 LFS 檔案的內容（只有指標的檔案）
#[tauri::command]
pub async fn git_lfs_pull(repo: String, account: Option<Account>) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(Some(&dir), &["lfs", "pull"]).account(account.as_ref(), true).ok().map(|_| ())
    })
    .await
}

// ─── 本機快照 ──────────────────────────────────────────────
//
// 不想提交、不想上傳時，把整個工作目錄（含還沒追蹤的新檔案，照 .gitignore）存起來：
// 用暫時的索引檔 `git add -A` → write-tree → commit-tree（父提交是當時的 HEAD），
// 放在 `refs/banyan/snapshots/<毫秒>`。不改工作目錄、索引、分支；fetch／push 的預設 refspec 不含這裡，所以不會上傳，
// 也不會出現在歷史清單（git_log 只列 branches、remotes、tags、HEAD）。

const SNAP_PREFIX: &str = "refs/banyan/snapshots/";

fn snap_id(id: &str) -> Result<String, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err(format!("Invalid snapshot: {id}"));
    }
    Ok(format!("{SNAP_PREFIX}{id}"))
}

fn snapshot_create(dir: &Path, message: &str, account: Option<&Account>) -> Result<String, String> {
    let tmp = git_path(dir, "banyan-snapshot-index").ok_or("Couldn't find the .git folder")?;
    // 從目前的索引開始（保留 intent-to-add 這類狀態），再加上工作目錄的全部
    if let Some(real) = git_path(dir, "index").filter(|p| p.exists()) {
        std::fs::copy(real, &tmp).map_err(|e| e.to_string())?;
    }
    let tmp_s = tmp.to_string_lossy().into_owned();
    let result = (|| {
        Run::new(Some(dir), &["add", "-A", "--", ":/"]).env("GIT_INDEX_FILE", tmp_s.clone()).ok()?;
        let tree = Run::new(Some(dir), &["write-tree"]).env("GIT_INDEX_FILE", tmp_s.clone()).ok()?;
        let mut run = Run::new(Some(dir), &["commit-tree", tree.trim(), "-F", "-"]).account(account, false);
        if has_head(dir) {
            run = run.arg("-p").arg("HEAD");
        }
        // 沒有 Banyan 帳號、git 也沒設 user.email：用固定的名字（快照不會上傳，只是本機的紀錄）
        let configured = Run::new(Some(dir), &["config", "--get", "user.email"]).ok().is_ok_and(|s| !s.trim().is_empty());
        if account.is_none_or(|a| a.email.trim().is_empty()) && !configured {
            run = run
                .env("GIT_AUTHOR_NAME", "Banyan Git")
                .env("GIT_AUTHOR_EMAIL", "snapshot@banyan.local")
                .env("GIT_COMMITTER_NAME", "Banyan Git")
                .env("GIT_COMMITTER_EMAIL", "snapshot@banyan.local");
        }
        let msg = if message.trim().is_empty() { "Snapshot" } else { message.trim() };
        let sha = run.stdin(msg).ok()?.trim().to_string();
        let id = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        Run::new(Some(dir), &["update-ref"]).arg(format!("{SNAP_PREFIX}{id}")).arg(sha.clone()).ok()?;
        Ok(sha)
    })();
    let _ = std::fs::remove_file(&tmp);
    result
}

#[tauri::command]
pub async fn git_snapshot_create(repo: String, message: String, account: Option<Account>) -> Result<String, String> {
    blocking(move || snapshot_create(&repo_dir(&repo)?, &message, account.as_ref())).await
}

/// 快照清單（`model.ts` 的 `parseSnapshots`）
#[tauri::command]
pub async fn git_snapshots(repo: String) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        Run::new(
            Some(&dir),
            &["for-each-ref", "--sort=-refname", "--format=%(refname)%1f%(objectname)%1f%(parent)%1f%(creatordate:unix)%1f%(subject)%1e", "refs/banyan/snapshots/"],
        )
        .ok()
    })
    .await
}

/// 還原：工作目錄裡快照有的檔案換回快照的內容（索引、分支不動；快照之後新增的檔案留著）。
/// files 空的是整個快照。backup 時先自動拍一張現在的快照，回傳它的 sha（前端的 Undo 還原它）。
#[tauri::command]
pub async fn git_snapshot_restore(repo: String, sha: String, files: Vec<String>, backup: bool, account: Option<Account>) -> Result<String, String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let sha = arg(&sha, "snapshot")?;
        // backup：先拍一張現在的（Undo 用）；Undo 本身不用再拍
        let before = if backup { snapshot_create(&dir, "Before restoring a snapshot", account.as_ref())? } else { String::new() };
        let run = Run::new(Some(&dir), &["restore", "--worktree"]).arg(format!("--source={sha}")).arg("--");
        let run = if files.is_empty() { run.arg(":/") } else { run.args(paths(&files)?) };
        run.ok()?;
        Ok(before)
    })
    .await
}

/// 刪除（sha 沒有）或放回（sha 有，Undo）一張快照
#[tauri::command]
pub async fn git_snapshot_ref(repo: String, id: String, sha: Option<String>) -> Result<(), String> {
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let r = snap_id(&id)?;
        match sha {
            Some(s) => Run::new(Some(&dir), &["update-ref"]).arg(r).arg(arg(&s, "snapshot")?).ok().map(|_| ()),
            None => Run::new(Some(&dir), &["update-ref", "-d"]).arg(r).ok().map(|_| ()),
        }
    })
    .await
}

// ─── 命令列（儲存庫右邊可摺疊的 Terminal；`src/git/GitTerminal.tsx`） ─────────────
//
// 使用者選的例外：這裡讓使用者自己打的 git 參數原樣執行（其他指令一律不收前端的任意參數）。
// 只執行 git（不是 shell），工作目錄固定是儲存庫，帶這個儲存庫的帳號（權杖、SSH 金鑰、作者）。
// 不能互動：stdin 是空的、不問帳密（GIT_TERMINAL_PROMPT=0）、編輯器是 `false`（commit 沒 -m、rebase -i 會失敗並說明）、不用分頁器。
// 輸出一段一段用事件 `git-cli` 送（{ id, err, text }），結束時回傳結束碼；`git_cli_stop` 結束整個程序樹。

#[derive(Serialize, Clone)]
struct CliChunk {
    id: String,
    err: bool,
    text: String,
}

fn cli_running() -> &'static std::sync::Mutex<std::collections::HashMap<String, u32>> {
    static M: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, u32>>> = std::sync::OnceLock::new();
    M.get_or_init(Default::default)
}

/// 讀到結束，一段一段交出去；UTF-8 被切在中間的位元組留到下一段
fn pump(mut r: impl std::io::Read, mut f: impl FnMut(String)) {
    let mut buf = [0u8; 8192];
    let mut pending: Vec<u8> = Vec::new();
    loop {
        let n = match r.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        pending.extend_from_slice(&buf[..n]);
        let valid = match std::str::from_utf8(&pending) {
            Ok(_) => pending.len(),
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => pending.len(),
        };
        if valid > 0 {
            let rest = pending.split_off(valid);
            f(String::from_utf8_lossy(&pending).into_owned());
            pending = rest;
        }
    }
    if !pending.is_empty() {
        f(String::from_utf8_lossy(&pending).into_owned());
    }
}

/// 命令列的參數：不能有 NUL、總長有限（其他照使用者打的）
fn cli_args(args: &[String]) -> Result<(), String> {
    if args.is_empty() {
        return Err("Type a git command, for example: status".into());
    }
    if args.iter().any(|a| a.contains('\0')) || args.iter().map(|a| a.len()).sum::<usize>() > 32_000 {
        return Err("Invalid command".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn git_cli(app: AppHandle, repo: String, id: String, args: Vec<String>, account: Option<Account>) -> Result<i32, String> {
    use tauri::Emitter;
    let id = arg(&id, "id")?;
    cli_args(&args)?;
    blocking(move || {
        let dir = repo_dir(&repo)?;
        let run = Run::new(Some(&dir), &[])
            .args(args)
            .account(account.as_ref(), true)
            .env("GIT_EDITOR", "false")
            .env("GIT_SEQUENCE_EDITOR", "false")
            .env("GIT_PAGER", "cat")
            .env("PAGER", "cat");
        let mut child = run.command()?.spawn().map_err(|e| e.to_string())?;
        cli_running().lock().unwrap().insert(id.clone(), child.id());
        let send = |err: bool| {
            let app = app.clone();
            let id = id.clone();
            move |text: String| {
                let _ = app.emit("git-cli", CliChunk { id: id.clone(), err, text });
            }
        };
        let stderr = child.stderr.take();
        let errs = stderr.map(|r| {
            let f = send(true);
            std::thread::spawn(move || pump(r, f))
        });
        if let Some(out) = child.stdout.take() {
            pump(out, send(false));
        }
        if let Some(t) = errs {
            let _ = t.join();
        }
        let status = child.wait().map_err(|e| e.to_string());
        cli_running().lock().unwrap().remove(&id);
        Ok(status?.code().unwrap_or(-1))
    })
    .await
}

/// 停止執行中的命令（連它開的子程序一起）
#[tauri::command]
pub fn git_cli_stop(id: String) -> Result<(), String> {
    let Some(pid) = cli_running().lock().unwrap().get(&id).copied() else {
        return Ok(());
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(0x0800_0000)
            .status()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    {
        Command::new("kill").arg(pid.to_string()).status().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ─── 帳號的權杖 ─────────────────────────────────────────────

#[tauri::command]
pub fn git_token_set(id: String, token: String) -> Result<(), String> {
    let id = arg(&id, "account")?;
    #[cfg(desktop)]
    {
        let e = keyring::Entry::new(KEYRING_SERVICE, &id).map_err(|e| e.to_string())?;
        if token.trim().is_empty() {
            return match e.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(err) => Err(err.to_string()),
            };
        }
        e.set_password(token.trim()).map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = (id, token);
        Err("Git accounts need the desktop app".into())
    }
}

/// 哪些帳號存了權杖（不回傳權杖本身）
#[tauri::command]
pub fn git_token_has(ids: Vec<String>) -> Vec<bool> {
    ids.iter().map(|id| token_get(id).is_some()).collect()
}

// ─── 設定（儲存庫清單、帳號資料、任務看板；本機的，不同步） ─────────────────

pub(crate) fn config_file(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    Ok(app.path().config_dir().map_err(|e| e.to_string())?.join(crate::SHARED_ID).join(name))
}

pub(crate) fn read_config(app: &AppHandle, name: &str) -> Result<String, String> {
    match std::fs::read_to_string(config_file(app, name)?) {
        Ok(s) => Ok(s),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
}

pub(crate) fn write_config(app: &AppHandle, name: &str, text: &str) -> Result<(), String> {
    let f = config_file(app, name)?;
    if let Some(p) = f.parent() {
        std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    let tmp = f.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &f).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn git_state_read(app: AppHandle) -> Result<String, String> {
    read_config(&app, "git.json")
}

#[tauri::command]
pub fn git_state_write(app: AppHandle, text: String) -> Result<(), String> {
    write_config(&app, "git.json", &text)
}

/// 每個儲存庫的任務看板（`src/git/tasks.ts`；只在這台電腦，不放進儲存庫）
#[tauri::command]
pub fn git_tasks_read(app: AppHandle) -> Result<String, String> {
    read_config(&app, "git-tasks.json")
}

#[tauri::command]
pub fn git_tasks_write(app: AppHandle, text: String) -> Result<(), String> {
    write_config(&app, "git-tasks.json", &text)
}

/// 提交筆記的本機設定（`src/git/notes.ts`）：本機路徑連到哪個遠端（`links`，每台電腦不一樣）。
/// 筆記本身在 Banyan 資料夾的 `git/notes/`（`lib.rs` 的 `git_note_files`／`git_note_write`）；
/// 舊版整份筆記都在這個檔案，前端讀到時搬過去
#[tauri::command]
pub fn git_notes_read(app: AppHandle) -> Result<String, String> {
    read_config(&app, "git-notes.json")
}

#[tauri::command]
pub fn git_notes_write(app: AppHandle, text: String) -> Result<(), String> {
    write_config(&app, "git-notes.json", &text)
}

// ─── GitHub Issues（REST API；權杖在這裡從認證管理員拿，不經過前端） ─────────────

/// GitHub 的回應：狀態碼與內容（JSON 文字）
#[derive(Serialize)]
pub struct GhOut {
    pub status: u16,
    pub body: String,
}

/// 主機 → API 的網址：github.com 是 api.github.com，其他（GitHub Enterprise）是 https://主機/api/v3
fn gh_base(host: &str) -> Result<String, String> {
    let h = host.trim().to_ascii_lowercase();
    if h.is_empty() || !h.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == ':') {
        return Err(format!("Invalid host: {host}"));
    }
    Ok(if h == "github.com" { "https://api.github.com".into() } else { format!("https://{h}/api/v3") })
}

/// 只允許儲存庫的 issues：`/repos/<擁有者>/<名稱>/issues[/<號碼>[/comments]]`、`/repos/<擁有者>/<名稱>/labels`、`/user`，
/// 查詢字串只能有英數字與 `=&_.,-+:`（前端組的 state、per_page、page、since 這類）
fn gh_path(path: &str) -> Result<(), String> {
    let bad = || Err(format!("Not an issues API path: {path}"));
    let (p, q) = path.split_once('?').unwrap_or((path, ""));
    if !q.chars().all(|c| c.is_ascii_alphanumeric() || "=&_.,-+:".contains(c)) {
        return bad();
    }
    if p == "/user" {
        return Ok(());
    }
    let seg: Vec<&str> = p.split('/').collect();
    let name = |s: &str| !s.is_empty() && s != "." && s != ".." && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    let num = |s: &str| !s.is_empty() && s.len() < 12 && s.chars().all(|c| c.is_ascii_digit());
    let ok = seg.len() >= 5
        && seg[0].is_empty()
        && seg[1] == "repos"
        && name(seg[2])
        && name(seg[3])
        && match &seg[4..] {
            ["issues"] | ["labels"] => true,
            ["issues", n] => num(n),
            ["issues", n, "comments"] => num(n),
            _ => false,
        };
    if ok { Ok(()) } else { bad() }
}

#[tauri::command]
pub async fn git_github(account: Account, host: String, method: String, path: String, body: Option<String>) -> Result<GhOut, String> {
    let base = gh_base(&host)?;
    gh_path(&path)?;
    if !matches!(method.as_str(), "GET" | "POST" | "PATCH") {
        return Err(format!("Invalid method: {method}"));
    }
    let id = arg(&account.id, "account")?;
    let Some(token) = token_get(&id) else {
        return Err("This account has no saved token. Add a token in Accounts to use GitHub Issues.".into());
    };
    #[cfg(desktop)]
    {
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
        let client = reqwest::Client::builder().user_agent("Banyan-Git").build().map_err(|e| e.to_string())?;
        let m = match method.as_str() {
            "POST" => reqwest::Method::POST,
            "PATCH" => reqwest::Method::PATCH,
            _ => reqwest::Method::GET,
        };
        let mut req = client
            .request(m, format!("{base}{path}"))
            .bearer_auth(token)
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28");
        if let Some(b) = body {
            req = req.header("Content-Type", "application/json").body(b);
        }
        let res = req.send().await.map_err(|e| format!("Couldn't reach {host}: {e}"))?;
        let status = res.status().as_u16();
        let text = res.text().await.map_err(|e| e.to_string())?;
        if status >= 400 {
            // GitHub 的錯誤是 {"message": "..."}
            let msg = serde_json::from_str::<serde_json::Value>(&text)
                .ok()
                .and_then(|v| v.get("message").and_then(|m| m.as_str()).map(str::to_string))
                .unwrap_or_else(|| text.chars().take(300).collect());
            return Err(format!("GitHub {status}: {msg}"));
        }
        Ok(GhOut { status, body: text })
    }
    #[cfg(not(desktop))]
    {
        let _ = (base, method, token, body);
        Err("GitHub Issues need the desktop app".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discard_paths_stay_in_the_repo() {
        assert!(inside(&["src/a.rs".into(), "./b".into(), "中文/檔案.md".into()]).is_ok());
        assert!(inside(&["../x".into()]).is_err());
        assert!(inside(&["a/../../x".into()]).is_err());
        assert!(inside(&["/etc/passwd".into()]).is_err());
        assert!(inside(&["".into()]).is_err());
        #[cfg(windows)]
        assert!(inside(&["C:\\Windows\\x".into()]).is_err());
    }

    #[test]
    fn rejects_option_like_args() {
        assert!(arg("main", "branch").is_ok());
        assert!(arg("feature/x", "branch").is_ok());
        assert!(arg("--upload-pack=evil", "branch").is_err());
        assert!(arg("-c", "branch").is_err());
        assert!(arg("  ", "branch").is_err());
        assert!(arg("a\nb", "branch").is_err());
        assert!(paths(&[]).is_err());
        assert!(paths(&["-weird name.txt".into()]).is_ok());
        assert_eq!(blob_spec("abc123", "./src/a.rs").unwrap(), "abc123:src/a.rs");
        assert!(blob_spec("--output=x", "a").is_err());
        assert!(blob_spec("abc123", "a\nb").is_err());
        assert!(blob_spec("abc123", "").is_err());
    }

    #[test]
    fn ssh_key_command() {
        assert_eq!(ssh_command(r"C:\Users\me\.ssh\id_work").unwrap(), "ssh -i 'C:/Users/me/.ssh/id_work' -o IdentitiesOnly=yes");
        assert!(ssh_command("a'b").is_err());
    }

    #[test]
    fn identity_goes_to_env_not_args() {
        let a = Account { id: "x".into(), name: "Ann".into(), email: "ann@example.com".into(), ..Default::default() };
        let cmd = Run::new(None, &["status"]).account(Some(&a), false).command().unwrap();
        let envs: Vec<_> = cmd.get_envs().filter_map(|(k, v)| Some((k.to_string_lossy().into_owned(), v?.to_string_lossy().into_owned()))).collect();
        assert!(envs.contains(&("GIT_AUTHOR_EMAIL".into(), "ann@example.com".into())));
        assert!(!cmd.get_args().any(|s| s.to_string_lossy().contains("ann@")));
    }

    /// 快照：不改工作目錄與索引、含未追蹤的檔案、不在分支上；還原把檔案換回來
    #[test]
    fn snapshots() {
        if Run::new(None, &["--version"]).ok().is_err() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("banyan-snap-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let a = Account { name: "T".into(), email: "t@x".into(), ..Default::default() };
        Run::new(Some(&dir), &["init", "-q", "-b", "main"]).ok().unwrap();
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        Run::new(Some(&dir), &["add", "-A"]).ok().unwrap();
        Run::new(Some(&dir), &["commit", "-q", "-m", "first"]).account(Some(&a), false).ok().unwrap();
        std::fs::write(dir.join("a.txt"), "two\n").unwrap();
        std::fs::write(dir.join("new.txt"), "fresh\n").unwrap();
        let status = || Run::new(Some(&dir), &["status", "--porcelain"]).ok().unwrap();
        let before = status();
        let sha = snapshot_create(&dir, "wip", Some(&a)).unwrap();
        assert_eq!(status(), before, "snapshot must not touch the working folder or index");
        assert!(!dir.join(".git").join("banyan-snapshot-index").exists());
        let list = Run::new(Some(&dir), &["for-each-ref", "--format=%(objectname)", SNAP_PREFIX]).ok().unwrap();
        assert_eq!(list.trim(), sha);
        let files = Run::new(Some(&dir), &["ls-tree", "--name-only", &sha]).ok().unwrap();
        assert!(files.contains("new.txt"));
        assert_eq!(Run::new(Some(&dir), &["branch", "--list"]).ok().unwrap().trim(), "* main");
        // 改壞再還原
        std::fs::write(dir.join("a.txt"), "three\n").unwrap();
        std::fs::remove_file(dir.join("new.txt")).unwrap();
        Run::new(Some(&dir), &["restore", "--worktree", &format!("--source={sha}"), "--", ":/"]).ok().unwrap();
        // core.autocrlf 會把換行換成 CRLF（照使用者的 git 設定）
        let read = |f: &str| std::fs::read_to_string(dir.join(f)).unwrap().replace("\r\n", "\n");
        assert_eq!(read("a.txt"), "two\n");
        assert_eq!(read("new.txt"), "fresh\n");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cli_pump_keeps_utf8_whole() {
        // 「中」是 3 個位元組；一次只讀 1 個位元組也要拼回完整的字
        struct OneByte<'a>(&'a [u8]);
        impl std::io::Read for OneByte<'_> {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                if self.0.is_empty() {
                    return Ok(0);
                }
                buf[0] = self.0[0];
                self.0 = &self.0[1..];
                Ok(1)
            }
        }
        let mut got = String::new();
        pump(OneByte("a中b".as_bytes()), |s| got.push_str(&s));
        assert_eq!(got, "a中b");
        assert!(cli_args(&[]).is_err());
        assert!(cli_args(&["status".into()]).is_ok());
        assert!(cli_args(&["a\0b".into()]).is_err());
    }

    #[test]
    fn github_paths_only_issues() {
        assert!(gh_path("/repos/me/app/issues?state=open&per_page=50&page=2").is_ok());
        assert!(gh_path("/repos/me/app/issues/12").is_ok());
        assert!(gh_path("/repos/me/my.app/issues/12/comments").is_ok());
        assert!(gh_path("/repos/me/app/labels").is_ok());
        assert!(gh_path("/user").is_ok());
        assert!(gh_path("/repos/me/app").is_err());
        assert!(gh_path("/repos/me/app/collaborators").is_err());
        assert!(gh_path("/repos/../x/issues").is_err());
        assert!(gh_path("/repos/me/app/issues/1/../../hooks").is_err());
        assert!(gh_path("/repos/me/app/issues?q=a b").is_err());
        assert!(gh_path("/repos/me/app/issues?x=%2F").is_err());
        assert!(gh_path("https://evil/repos/me/app/issues").is_err());
        assert_eq!(gh_base("github.com").unwrap(), "https://api.github.com");
        assert_eq!(gh_base("git.corp.com").unwrap(), "https://git.corp.com/api/v3");
        assert!(gh_base("evil.com/x").is_err());
        assert!(gh_base("a@b").is_err());
    }

    #[test]
    fn repo_files_only_allowlisted() {
        let dir = std::env::temp_dir();
        let d = dir.to_string_lossy().into_owned();
        assert!(repo_file(&d, ".gitignore").is_ok());
        assert!(repo_file(&d, "../secret").is_err());
        assert!(repo_file(&d, ".git/config").is_err());
    }

    /// 用系統的 git 實際跑一次：init → 新增檔案 → status → commit → log（沒裝 git 就略過）
    #[test]
    fn round_trip() {
        if Run::new(None, &["--version"]).ok().is_err() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("banyan-git-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Run::new(Some(&dir), &["init", "-q", "-b", "main"]).ok().unwrap();
        std::fs::write(dir.join("日記.md"), "hello\n").unwrap();
        let st = Run::new(Some(&dir), &["status", "--porcelain=v2", "-z", "--untracked-files=all"]).ok().unwrap();
        assert!(st.contains("? 日記.md"), "{st}");
        Run::new(Some(&dir), &["add", "-A", "--", "日記.md"]).ok().unwrap();
        let a = Account { name: "Tester".into(), email: "t@example.com".into(), ..Default::default() };
        Run::new(Some(&dir), &["commit", "-F", "-"]).account(Some(&a), false).stdin("First\n\nBody").ok().unwrap();
        let log = Run::new(Some(&dir), &["log", "-z", "--format=%an%x1f%s"]).ok().unwrap();
        assert_eq!(log.trim_end_matches('\0'), "Tester\u{1f}First");
        assert!(has_head(&dir));
        // 筆記的程式碼引用：提交裡的檔案清單與內容
        let tree = Run::new(Some(&dir), &["ls-tree", "-r", "-z", "--name-only"]).arg("HEAD").ok().unwrap();
        assert_eq!(tree, "日記.md\0");
        let blob = Run::new(Some(&dir), &["cat-file", "blob"]).arg(blob_spec("HEAD", "日記.md").unwrap()).ok().unwrap();
        assert_eq!(blob, "hello\n");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
