//! Banyan Station：NAS 式的 Banyan 伺服器（參考 Synology DSM、TrueNAS）。
//!
//! 一個執行檔＋一個資料夾：
//!   <STATION_DATA>/station.db     系統資料庫（SQLite：使用者、同步紀錄、版本、快照、工作、記錄）
//!   <STATION_DATA>/volume1/        第一個儲存空間（之後可以在控制台加別的磁碟）
//!     homes/<使用者>/Banyan/       每個使用者的 Banyan 資料夾（媒體檔、鏡像的文件，桌面版可以直接打開）
//!     backups/Banyan Station/     備份
//!
//! 設定（環境變數）：
//!   STATION_DATA           資料夾（預設 ./station-data；Docker 是 /data）
//!   STATION_BIND           位址（預設 0.0.0.0：家裡網路的其他裝置也能連）
//!   STATION_PORT           埠號（預設 9300，Banyan 會自動找這個埠）
//!   STATION_ADMIN          第一個管理員的帳號（預設 admin；STATION_PASSWORD 有設才自動建立，否則在控制台的設定精靈建立）
//!   STATION_PASSWORD       第一個管理員的密碼
//!   STATION_MAX_UPLOAD_MB  單一檔案上限（預設 16384）
//!   STATION_ENV            `test` 是測試用的 Station（`/api/v1/hello` 的 `env`；開發中的 Banyan 只連它、正式版不連它）
//!   STATION_WEB            Banyan 網頁版（`npm run build:web` 的 dist-web/，放在 `/`；預設 ../dist-web，Docker 是 /app/web；沒有就只有控制台）
//!
//! 命令列：`station`（啟動）、`station user add <名稱> [--admin]`、`station user passwd <名稱>`、`station healthcheck`

use banyan_core::data;

mod app;
mod auth;
mod backup;
mod db;
mod error;
mod files;
mod http;
mod hub;
mod links;
mod mirror;
mod monitor;
mod protocol;
mod serve;
mod storage;
mod sync;
mod tasks;
mod web;

// 網頁版的資料指令（`POST /api/<指令名>`）：和 Docker 版 `server/`、banyan-vault 共用同一份（它用 `crate::data`）
#[path = "../../server/src/dispatch.rs"]
mod dispatch;

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use app::App;
use db::Db;

fn env_or(key: &str, default: &str) -> String {
    std::env::var(key).ok().filter(|v| !v.trim().is_empty()).unwrap_or_else(|| default.to_string())
}

fn data_dir() -> PathBuf {
    PathBuf::from(env_or("STATION_DATA", "station-data"))
}

fn port() -> u16 {
    env_or("STATION_PORT", "9300").parse().expect("STATION_PORT must be a number")
}

fn die(msg: impl std::fmt::Display) -> ! {
    eprintln!("{msg}");
    std::process::exit(1)
}

/// 密碼：STATION_PASSWORD，沒有就從標準輸入讀一行
fn read_password() -> String {
    if let Ok(p) = std::env::var("STATION_PASSWORD") {
        if !p.is_empty() {
            return p;
        }
    }
    eprint!("Password: ");
    let mut s = String::new();
    std::io::stdin().read_line(&mut s).unwrap_or_else(|e| die(e));
    s.trim_end_matches(['\r', '\n']).to_string()
}

fn open_db(dir: &std::path::Path) -> Db {
    std::fs::create_dir_all(dir).unwrap_or_else(|e| die(format!("Couldn't use {}: {e}", dir.display())));
    let db_path = dir.join("station.db");
    match backup::apply_pending_restore(dir, &db_path) {
        Ok(Some(msg)) => println!("{msg}"),
        Ok(None) => {}
        Err(e) => eprintln!("{e}"),
    }
    let db = Db::open(&db_path).unwrap_or_else(|e| die(format!("Couldn't open the database: {}", e.msg)));
    db.blocking(|c| {
        storage::ensure_defaults(c, &std::fs::canonicalize(dir).unwrap_or(dir.to_path_buf()))?;
        tasks::ensure_defaults(c)
    })
    .unwrap_or_else(|e| die(format!("Couldn't prepare storage: {}", e.msg)));
    db
}

fn cli(args: &[String]) -> bool {
    let dir = data_dir();
    match args.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        ["healthcheck"] => {
            use std::io::{Read, Write};
            let ok = (|| -> std::io::Result<bool> {
                let mut s = std::net::TcpStream::connect(("127.0.0.1", port()))?;
                s.set_read_timeout(Some(std::time::Duration::from_secs(3)))?;
                s.write_all(b"GET /healthz HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")?;
                let mut buf = [0u8; 16];
                let n = s.read(&mut buf)?;
                Ok(buf[..n].starts_with(b"HTTP/1.1 200"))
            })()
            .unwrap_or(false);
            std::process::exit(if ok { 0 } else { 1 })
        }
        ["user", "add", name, rest @ ..] => {
            let db = open_db(&dir);
            let pw = read_password();
            let admin = rest.contains(&"--admin");
            db.blocking(|c| {
                auth::create_user(c, name, &pw, admin)?;
                std::fs::create_dir_all(storage::banyan_root(c, name)?)?;
                db::log(c, "info", "admin", "", "", &format!("Created user {name} from the command line"));
                Ok(())
            })
            .unwrap_or_else(|e| die(e.msg));
            println!("Created {}{name}", if admin { "administrator " } else { "user " });
            true
        }
        ["user", "passwd", name] => {
            let db = open_db(&dir);
            let pw = read_password();
            db.blocking(|c| auth::set_password(c, name, &pw)).unwrap_or_else(|e| die(e.msg));
            println!("Changed the password of {name}; their devices were signed out");
            true
        }
        [] | ["serve"] => false,
        _ => die("Usage: station [serve] | station user add <name> [--admin] | station user passwd <name> | station healthcheck"),
    }
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if cli(&args) {
        return;
    }
    let dir = data_dir();
    let db = open_db(&dir);
    let dir = std::fs::canonicalize(&dir).unwrap_or(dir);
    let secret = db
        .blocking(|c| {
            if let Some(s) = db::setting(c, "link_secret")? {
                return Ok(s);
            }
            let s = auth::random_hex(32);
            db::set_setting(c, "link_secret", &s)?;
            Ok(s)
        })
        .unwrap_or_else(|e| die(e.msg));
    // 環境變數給了密碼、還沒有使用者：建立第一個管理員
    if let Ok(pw) = std::env::var("STATION_PASSWORD") {
        let user = env_or("STATION_ADMIN", "admin");
        let created = db
            .blocking(|c| {
                if auth::user_count(c)? > 0 || pw.is_empty() {
                    return Ok(false);
                }
                auth::create_user(c, &user, &pw, true)?;
                db::log(c, "info", "admin", &user, "", "Created the first administrator from STATION_PASSWORD");
                Ok(true)
            })
            .unwrap_or_else(|e| die(e.msg));
        if created {
            println!("Created administrator \"{user}\"");
        }
    }
    db.blocking(|c| {
        db::log(c, "info", "system", "", "", &format!("Banyan Station {} started", app::VERSION));
        Ok(())
    })
    .ok();

    let max_mb: u64 = env_or("STATION_MAX_UPLOAD_MB", "16384").parse().unwrap_or_else(|_| die("STATION_MAX_UPLOAD_MB must be a number"));
    let app = Arc::new(App {
        db,
        data_dir: dir.clone(),
        hub: hub::Hub::default(),
        limiter: auth::Limiter::new(10, 10 * 60_000),
        monitor: monitor::Monitor::default(),
        secret,
        started: db::now(),
        max_upload: max_mb * 1024 * 1024,
        running: Mutex::new(Default::default()),
        web: web::web_dir(std::env::var("STATION_WEB").ok()),
    });

    // 資源監控
    let m = app.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_millis(monitor::EVERY_MS));
        loop {
            tick.tick().await;
            let a = m.clone();
            let _ = tokio::task::spawn_blocking(move || a.monitor.sample(a.hub.online().len())).await;
        }
    });
    tasks::start(app.clone());

    let bind = env_or("STATION_BIND", "0.0.0.0");
    let addr: SocketAddr = format!("{bind}:{}", port()).parse().unwrap_or_else(|_| die("STATION_BIND must be an IP address"));
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap_or_else(|e| die(format!("Couldn't listen on {addr}: {e}")));
    let needs_setup = app.db.blocking(|c| auth::user_count(c)).map(|n| n == 0).unwrap_or(false);
    println!("Banyan Station {} on http://localhost:{} (data: {})", app::VERSION, port(), dir.display());
    match &app.web {
        Some(w) => println!("Banyan web app: http://localhost:{}/ ({})", port(), w.display()),
        None => println!("No Banyan web app (run `npm run build:web` or set STATION_WEB)"),
    }
    println!("Console: http://localhost:{}/console/{}", port(), if needs_setup { " — open it to create the first administrator" } else { "" });
    axum::serve(listener, http::router(app).into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(shutdown())
        .await
        .unwrap_or_else(|e| die(format!("server error: {e}")));
}

async fn shutdown() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = term => {},
    }
}
