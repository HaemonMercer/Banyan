//! 同步協定的規則在 `banyan-core` 的 `protocol`（所有平台共用）；這裡轉出來，再加上 Station 自己才用的搜尋片段。

pub use banyan_core::protocol::*;

/// 搜尋結果的片段：命中的位置前後各一段，換行變空白
pub fn snippet_of(text: &str, q: &str, width: usize) -> String {
    let squash = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
    let chars: Vec<char> = text.chars().collect();
    let lower: String = text.to_lowercase();
    let ql = q.to_lowercase();
    // 用字元位置（中文不能切在位元組中間）
    let Some(byte_at) = lower.find(&ql) else {
        return squash(&chars.iter().take(width * 2).collect::<String>());
    };
    let at = lower[..byte_at].chars().count();
    let qn = ql.chars().count();
    let from = at.saturating_sub(width);
    let to = (at + qn + width).min(chars.len());
    format!(
        "{}{}{}",
        if from > 0 { "…" } else { "" },
        squash(&chars[from..to].iter().collect::<String>()),
        if to < chars.len() { "…" } else { "" }
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snippets() {
        assert_eq!(snippet_of("hello world", "world", 3), "…lo world");
        assert_eq!(snippet_of("今天天氣很好", "天氣", 1), "…天天氣很…");
    }
}
