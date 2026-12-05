//! 有期限的簽章連結：`<video>`、下載連結不能帶 Authorization，給一個只能讀那一個檔案、會過期的網址。
//! 格式和 banyan-vault-node 的串流連結一樣：`base64url(JSON).base64url(HMAC-SHA256)`。

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::Sha256;

use crate::auth::constant_eq;
use crate::db::now;

fn mac(secret: &str, payload: &str) -> Vec<u8> {
    let mut m = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("hmac key");
    m.update(payload.as_bytes());
    m.finalize().into_bytes().to_vec()
}

/// 簽一個連結；`claims` 會加上到期時間 `e`
pub fn sign(secret: &str, mut claims: Value, ttl_ms: i64) -> String {
    claims["e"] = Value::from(now() + ttl_ms);
    let payload = B64.encode(claims.to_string());
    let sig = B64.encode(mac(secret, &payload));
    format!("{payload}.{sig}")
}

/// 驗證並取出內容（過期、簽章不對是 None）
pub fn verify(secret: &str, token: &str) -> Option<Value> {
    let (payload, sig) = token.split_once('.')?;
    let got = B64.decode(sig).ok()?;
    if !constant_eq(&got, &mac(secret, payload)) {
        return None;
    }
    let v: Value = serde_json::from_slice(&B64.decode(payload).ok()?).ok()?;
    (v.get("e")?.as_i64()? > now()).then_some(v)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn round_trip() {
        let t = sign("s3cret", json!({ "u": "amy", "n": "a.png" }), 60_000);
        assert_eq!(verify("s3cret", &t).unwrap()["u"], "amy");
        assert!(verify("other", &t).is_none());
        assert!(verify("s3cret", &sign("s3cret", json!({}), -1)).is_none());
        assert!(verify("s3cret", "garbage").is_none());
    }
}
