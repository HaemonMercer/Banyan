#!/bin/bash
# 網頁試用版：建置後推到 HaemonMercer/Banyan-Website（GitHub Pages，spec「網頁試用版」）
# 用法：scripts/publish-demo.sh          建置、測試、推上去
#       scripts/publish-demo.sh --dry    只建置並準備好 commit，不推
set -euo pipefail

REPO="https://github.com/HaemonMercer/Banyan-Website.git"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

npm test
npm run build:demo

SRC="$(git rev-parse --short HEAD)"
DIRTY="$(git status --porcelain --untracked-files=no | grep -q . && echo "（含未提交的修改）" || true)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

git clone -q --depth 1 "$REPO" "$WORK/site"
# 換掉所有檔案，只留 .git
find "$WORK/site" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -R dist-demo/. "$WORK/site/"
touch "$WORK/site/.nojekyll"
cat > "$WORK/site/README.md" <<EOF
# Banyan 網頁試用版

網址：https://haemonmercer.github.io/Banyan-Website/

[Banyan](https://github.com/HaemonMercer/Banyan) 的網頁試用版，不需要伺服器。所有修改只存在你自己的瀏覽器（IndexedDB）；點左上的「試用」可以重設示範內容。

這個 repo 只放建置好的檔案，由 Banyan 原始碼的 \`scripts/publish-demo.sh\` 產生，不要直接改。
EOF

cd "$WORK/site"
git add -A
if git diff --cached --quiet; then
  echo "沒有變動，不用發佈。"
  exit 0
fi
git commit -q -m "網頁試用版：Banyan ${SRC}${DIRTY}"
git log --oneline -1
if [ "${1:-}" = "--dry" ]; then
  git show --stat --format= HEAD | tail -3
  echo "--dry：沒有推上去。"
  exit 0
fi
git push -q origin HEAD
echo "已發佈：https://haemonmercer.github.io/Banyan-Website/（GitHub Pages 約一兩分鐘後更新）"
