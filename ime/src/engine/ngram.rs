//! 下一個字的 n-gram 模型：照 `src/editor/ngram.ts` 移植（只有預測，訓練在 App 與 scripts/train-predict.ts）。
//! 檔案格式每行 `前文<Tab>總次數<Tab>字 次數 字 次數…`；預測從最長的前文查起，每短一級乘 0.4。

use std::collections::HashMap;

pub const ZH_ORDER: usize = 3;
pub const EN_ORDER: usize = 2;
const BACKOFF: f64 = 0.4;

pub struct Row {
    pub total: f64,
    pub next: Vec<(String, f64)>,
}

pub type Model = HashMap<String, Row>;

pub fn parse_ngram(text: &str) -> Model {
    let mut out = Model::new();
    for line in text.lines() {
        let mut f = line.splitn(3, '\t');
        let (Some(ctx), Some(total), Some(rest)) = (f.next(), f.next(), f.next()) else { continue };
        if ctx.is_empty() {
            continue;
        }
        let words: Vec<&str> = rest.trim().split(' ').collect();
        let next = words.chunks_exact(2).map(|p| (p[0].to_string(), p[1].parse().unwrap_or(1.0))).collect();
        out.insert(ctx.to_string(), Row { total: total.parse().unwrap_or(1.0), next });
    }
    out
}

pub fn is_han(c: char) -> bool {
    matches!(c as u32, 0x3400..=0x9FFF | 0xF900..=0xFAFF)
}

/// 游標前的中文前文，長的在前（["我們明", "們明", "明"]）
pub fn zh_contexts(before: &[char]) -> Vec<String> {
    let run = before.iter().rev().take_while(|&&c| is_han(c)).count().min(ZH_ORDER);
    let tail = &before[before.len() - run..];
    (0..run).map(|i| tail[i..].iter().collect()).collect()
}

fn en_key(w: &str) -> String {
    if w == "I" || w.starts_with("I'") { w.to_string() } else { w.to_lowercase() }
}

/// 一個英文字（可以有一個撇號）結尾的開頭位置
fn word_start(b: &[char]) -> Option<usize> {
    let letters = |end: usize| b[..end].iter().rev().take_while(|c| c.is_ascii_alphabetic()).count();
    let n1 = letters(b.len());
    if n1 == 0 {
        return None;
    }
    let s1 = b.len() - n1;
    if s1 >= 2 && b[s1 - 1] == '\'' {
        let n0 = letters(s1 - 1);
        if n0 > 0 {
            return Some(s1 - 1 - n0);
        }
    }
    Some(s1)
}

/// 游標前剛打完的英文字（後面空一格）當前文，長的在前（["want to", "to"]）；字之間只能有一個空白
pub fn en_contexts(before: &[char]) -> Vec<String> {
    if before.last() != Some(&' ') {
        return Vec::new();
    }
    let mut end = before.len() - 1;
    let mut words: Vec<String> = Vec::new();
    while let Some(s) = word_start(&before[..end]) {
        // 前面緊接數字或撇號的字不算（最後一個字是這樣就沒有前文）
        if s > 0 && (before[s - 1].is_ascii_alphanumeric() || before[s - 1] == '\'') {
            break;
        }
        words.push(before[s..end].iter().collect());
        if words.len() >= EN_ORDER || s == 0 || !matches!(before[s - 1], ' ' | '\t') {
            break;
        }
        end = s - 1;
    }
    words.reverse();
    let w: Vec<String> = words.iter().map(|w| en_key(w)).collect();
    (0..w.len()).map(|i| w[i..].join(" ")).collect()
}

/// 一份模型與它的權重
pub struct Weighted<'a> {
    pub model: &'a Model,
    pub weight: f64,
}

/// 各個候選字的分數（照加入的順序，同分時先出現的在前）
pub fn ngram_scores(models: &[Weighted], contexts: &[String], keep: impl Fn(&str) -> bool) -> Vec<(String, f64)> {
    let mut score: Vec<(String, f64)> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    for m in models {
        for (d, ctx) in contexts.iter().enumerate() {
            let Some(row) = m.model.get(ctx) else { continue };
            let f = m.weight * BACKOFF.powi(d as i32) / row.total;
            for (w, n) in &row.next {
                if !keep(w) {
                    continue;
                }
                match index.get(w) {
                    Some(&i) => score[i].1 += n * f,
                    None => {
                        index.insert(w.clone(), score.len());
                        score.push((w.clone(), n * f));
                    }
                }
            }
        }
    }
    score
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cs(s: &str) -> Vec<char> {
        s.chars().collect()
    }

    #[test]
    fn contexts() {
        assert_eq!(zh_contexts(&cs("hello 我們明")), ["我們明", "們明", "明"]);
        assert!(zh_contexts(&cs("明，")).is_empty());
        assert_eq!(en_contexts(&cs("I want to ")), ["want to", "to"]);
        assert_eq!(en_contexts(&cs("So I ")), ["so I", "I"]);
        assert_eq!(en_contexts(&cs("end. Go ")), ["go"]);
        assert_eq!(en_contexts(&cs("I don't ")), ["I don't", "don't"]);
        assert!(en_contexts(&cs("to")).is_empty());
        assert!(en_contexts(&cs("to  ")).is_empty());
        assert!(en_contexts(&cs("page3 ")).is_empty());
    }

    #[test]
    fn scores() {
        let model = parse_ngram("明\t10\t天 6 白 4\n我們明\t3\t白 3\n");
        let top = |ctx: Vec<String>| {
            let mut s = ngram_scores(&[Weighted { model: &model, weight: 1.0 }], &ctx, |_| true);
            s.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap());
            s.into_iter().map(|(w, _)| w).collect::<Vec<_>>()
        };
        assert_eq!(top(zh_contexts(&cs("我們明"))), ["白", "天"]);
        assert_eq!(top(zh_contexts(&cs("明"))), ["天", "白"]);
    }
}
