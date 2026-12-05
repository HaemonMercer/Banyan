//! 使用者、密碼（scrypt，格式和 banyan-vault-node 相同：`scrypt$鹽$雜湊`，帳號可以直接搬過來）、
//! token（一台裝置一個，只存 SHA-256）、登入失敗次數限制。

use std::collections::HashMap;
use std::sync::Mutex;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use rand::RngCore;
use rusqlite::{Connection, OptionalExtension, params};
use sha2::{Digest, Sha256};

use crate::db::{log, now};
use crate::error::{R, bad, unauthorized};

#[derive(Debug, Clone)]
pub struct Session {
    pub user: String,
    pub device: String,
    pub admin: bool,
}

fn scrypt_params() -> scrypt::Params {
    // N=16384、r=8、p=1、32 位元組：Node 的 crypto.scrypt 預設值
    scrypt::Params::new(14, 8, 1, 32).expect("scrypt params")
}

pub fn hash_password(pw: &str) -> String {
    let mut salt = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut salt);
    let mut key = [0u8; 32];
    scrypt::scrypt(pw.as_bytes(), &salt, &scrypt_params(), &mut key).expect("scrypt");
    format!("scrypt${}${}", B64.encode(salt), B64.encode(key))
}

pub fn check_password(pw: &str, stored: &str) -> bool {
    let mut parts = stored.split('$');
    let (Some("scrypt"), Some(salt), Some(hash)) = (parts.next(), parts.next(), parts.next()) else { return false };
    let (Ok(salt), Ok(want)) = (B64.decode(salt), B64.decode(hash)) else { return false };
    let Ok(params) = scrypt::Params::new(14, 8, 1, want.len()) else { return false };
    let mut got = vec![0u8; want.len()];
    if scrypt::scrypt(pw.as_bytes(), &salt, &params, &mut got).is_err() {
        return false;
    }
    constant_eq(&got, &want)
}

pub fn constant_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn token_hash(t: &str) -> String {
    hex::encode(Sha256::digest(t.as_bytes()))
}

pub fn random_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

pub fn valid_user_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.chars().all(|c| c.is_ascii_alphanumeric() || "._@-".contains(c))
}

pub fn check_new_password(pw: &str) -> R<()> {
    if pw.chars().count() < 8 {
        return Err(bad("Passwords need at least 8 characters"));
    }
    Ok(())
}

pub fn create_user(c: &Connection, name: &str, password: &str, admin: bool) -> R<()> {
    if !valid_user_name(name) {
        return Err(bad("User names use letters, digits, . _ @ - (up to 64)"));
    }
    check_new_password(password)?;
    let exists: bool = c.query_row("SELECT 1 FROM users WHERE name = ?1", [name], |_| Ok(true)).optional()?.unwrap_or(false);
    if exists {
        return Err(crate::error::conflict(format!("There's already a user \"{name}\"")));
    }
    c.execute(
        "INSERT INTO users (name, pw_hash, is_admin, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![name, hash_password(password), admin as i64, now()],
    )?;
    Ok(())
}

pub fn set_password(c: &Connection, name: &str, password: &str) -> R<()> {
    check_new_password(password)?;
    let n = c.execute("UPDATE users SET pw_hash = ?2 WHERE name = ?1", params![name, hash_password(password)])?;
    if n == 0 {
        return Err(crate::error::not_found(format!("No user \"{name}\"")));
    }
    // 換密碼＝所有裝置都要重新登入
    c.execute("DELETE FROM tokens WHERE user_name = ?1", [name])?;
    Ok(())
}

pub fn user_count(c: &Connection) -> R<i64> {
    Ok(c.query_row("SELECT count(*) FROM users", [], |r| r.get(0))?)
}

/// 登入：帳號沒給時，只有一個使用者就用他（Banyan 的登入畫面帳號可以留空）。回傳 (token, 使用者)
pub fn login(c: &Connection, user: Option<&str>, password: &str, device: &str, label: &str, ip: &str) -> R<(String, String)> {
    let name = match user.map(str::trim).filter(|s| !s.is_empty()) {
        Some(n) => n.to_string(),
        None => {
            let mut st = c.prepare("SELECT name FROM users ORDER BY created_at LIMIT 2")?;
            let names: Vec<String> = st.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
            if names.len() != 1 {
                return Err(unauthorized("Enter your username"));
            }
            names[0].clone()
        }
    };
    let row: Option<(String, bool)> =
        c.query_row("SELECT pw_hash, disabled FROM users WHERE name = ?1", [&name], |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0))).optional()?;
    // 使用者不存在也做一次雜湊，回應時間不洩漏帳號是否存在
    let ok = match &row {
        Some((h, _)) => check_password(password, h),
        None => {
            let _ = hash_password(password);
            false
        }
    };
    if !ok {
        log(c, "warn", "auth", &name, ip, "Sign-in failed: wrong username or password");
        return Err(unauthorized("Wrong username or password"));
    }
    if row.is_some_and(|(_, disabled)| disabled) {
        log(c, "warn", "auth", &name, ip, "Sign-in refused: account disabled");
        return Err(unauthorized("This account is disabled"));
    }
    // Banyan 只認 64 個十六進位字元的 token
    let token = random_hex(32);
    let t = now();
    let device = if device.is_empty() { "unknown" } else { device };
    c.execute(
        "INSERT INTO tokens (hash, user_name, device, label, ip, created_at, last_used) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
        params![token_hash(&token), name, device, label, ip, t],
    )?;
    log(c, "info", "auth", &name, ip, &format!("Signed in ({})", if label.is_empty() { device } else { label }));
    Ok((token, name))
}

pub fn logout(c: &Connection, token: &str) -> R<()> {
    c.execute("DELETE FROM tokens WHERE hash = ?1", [token_hash(token)])?;
    Ok(())
}

/// Bearer token → 使用者（last_used 一分鐘最多寫一次）
pub fn authenticate(c: &Connection, token: &str) -> R<Session> {
    if token.is_empty() {
        return Err(unauthorized("Sign in first"));
    }
    let h = token_hash(token);
    let row: Option<(String, String, i64, bool, bool)> = c
        .query_row(
            "SELECT t.user_name, t.device, t.last_used, u.is_admin, u.disabled FROM tokens t JOIN users u ON u.name = t.user_name WHERE t.hash = ?1",
            [&h],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, i64>(3)? != 0, r.get::<_, i64>(4)? != 0)),
        )
        .optional()?;
    let Some((user, device, last_used, admin, disabled)) = row else {
        return Err(unauthorized("This device was signed out"));
    };
    if disabled {
        return Err(unauthorized("This account is disabled"));
    }
    if now() - last_used > 60_000 {
        let _ = c.execute("UPDATE tokens SET last_used = ?2 WHERE hash = ?1", params![h, now()]);
    }
    Ok(Session { user, device, admin })
}

/// 登入失敗太多次就暫時擋（以 IP 計，記憶體內）
pub struct Limiter {
    fails: Mutex<HashMap<String, (u32, i64)>>,
    max: u32,
    window_ms: i64,
}

impl Limiter {
    pub fn new(max: u32, window_ms: i64) -> Self {
        Limiter { fails: Mutex::new(HashMap::new()), max, window_ms }
    }
    pub fn blocked(&self, ip: &str) -> bool {
        let mut f = self.fails.lock().unwrap();
        if f.get(ip).is_some_and(|(_, until)| *until < now()) {
            f.remove(ip);
        }
        f.get(ip).is_some_and(|(n, _)| *n >= self.max)
    }
    pub fn fail(&self, ip: &str) {
        let mut f = self.fails.lock().unwrap();
        let e = f.entry(ip.to_string()).or_insert((0, now() + self.window_ms));
        e.0 += 1;
    }
    pub fn ok(&self, ip: &str) {
        self.fails.lock().unwrap().remove(ip);
    }
    /// 控制台的「目前被擋的 IP」
    pub fn list(&self) -> Vec<(String, u32, i64)> {
        let f = self.fails.lock().unwrap();
        f.iter().filter(|(_, (n, until))| *n >= self.max && *until > now()).map(|(ip, (n, until))| (ip.clone(), *n, *until)).collect()
    }
    pub fn clear(&self, ip: &str) {
        self.fails.lock().unwrap().remove(ip);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    /// banyan-vault（Node 的 crypto.scryptSync 預設參數）存的雜湊要能直接登入：搬帳號時照原樣複製
    #[test]
    fn node_vault_hashes() {
        let node = "scrypt$k/VJN3FIhkUdhuelJVnklw==$0Pf0mLvvHFOs1J0HpmMflhnGjKbjw1xvAKPxbIVF4PM=";
        assert!(check_password("node-compat-pw", node));
        assert!(!check_password("wrong", node));
    }

    #[test]
    fn passwords() {
        let h = hash_password("correct horse");
        assert!(check_password("correct horse", &h));
        assert!(!check_password("wrong", &h));
        assert!(!check_password("x", "garbage"));
    }

    #[test]
    fn login_flow() {
        let db = Db::memory();
        db.blocking(|c| {
            create_user(c, "amy", "password1", true)?;
            assert!(create_user(c, "amy", "password1", false).is_err());
            // 只有一個使用者時帳號可以留空
            let (token, user) = login(c, None, "password1", "dev1", "", "")?;
            assert_eq!(user, "amy");
            assert_eq!(token.len(), 64);
            let s = authenticate(c, &token)?;
            assert!(s.admin);
            assert!(login(c, Some("amy"), "nope", "dev1", "", "").is_err());
            set_password(c, "amy", "password2")?;
            assert!(authenticate(c, &token).is_err());
            Ok(())
        })
        .unwrap();
    }
}
