#!/usr/bin/env bash
# 算出目前這一輪任務（從使用者最後一則訊息開始）消耗的 Token。
# 用法：scripts/task-tokens.sh [對話紀錄 .jsonl 路徑]
# 沒給路徑時，取這個專案最近更新的 Claude Code 對話紀錄。
# 子代理（subagent）的用量記在別的檔案，不算在內。
set -euo pipefail

dir="$HOME/.claude/projects/$(pwd | sed 's#[/.]#-#g')"
file="${1:-$(ls -t "$dir"/*.jsonl 2>/dev/null | head -1)}"
[ -n "$file" ] && [ -f "$file" ] || { echo "找不到對話紀錄：$dir" >&2; exit 1; }

jq -s -r '
  # 使用者親自輸入的訊息：內容是字串，或不含 tool_result 的區塊
  # （工具結果後面可能附帶系統文字，不能只看有沒有 text 區塊）
  def is_prompt:
    .type == "user" and (.isMeta | not) and
    (.message.content | if type == "string" then true
      else (any(.[]; .type == "tool_result") | not) end);

  (to_entries | map(select(.value | is_prompt)) | last.key // 0) as $start
  | .[$start:]
  | map(select(.type == "assistant" and .message.usage))
  | unique_by(.message.id)
  | map(.message.usage)
  | {
      input:       (map(.input_tokens // 0) | add // 0),
      cache_write: (map(.cache_creation_input_tokens // 0) | add // 0),
      cache_read:  (map(.cache_read_input_tokens // 0) | add // 0),
      output:      (map(.output_tokens // 0) | add // 0),
      calls:       length
    }
  | "輸入 \(.input)・快取寫入 \(.cache_write)・快取讀取 \(.cache_read)・輸出 \(.output)（共 \(.input + .cache_write + .cache_read + .output)，\(.calls) 次呼叫）"
' "$file"
