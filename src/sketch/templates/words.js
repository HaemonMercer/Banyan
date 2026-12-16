let 文字 = "BANYAN"    // 文字
let 樣式 = "跳動"      // 跳動, 波浪, 打字, 旋轉
let 速度 = 1           // 0~5
let 顏色 = "#448361"
let 彩色 = true

const 色 = ["#d9730d", "#337ea9", "#cb912f", "#9065b0", "#c14c8a"]
let t = 0

function setup() {
  createCanvas(windowWidth, windowHeight)
  textAlign(CENTER, CENTER)
  textStyle(BOLD)
  noStroke()
}

function draw() {
  clear()
  t += 速度 * 0.03
  const 字 = [...文字]
  if (!字.length) return
  // 字的大小配合畫面
  textSize(100)
  const 寬 = 字.map((c) => textWidth(c) + 8)
  const 總 = 寬.reduce((a, b) => a + b, 0)
  const k = min((width * 0.82) / 總, (height * 0.5) / 100)
  textSize(100 * k)

  const 打到 = floor(t * 1.5) % (字.length + 5)
  let x = width / 2 - (總 * k) / 2
  字.forEach((c, i) => {
    const w = 寬[i] * k
    fill(彩色 && i % 6 ? 色[(i % 6) - 1] : 顏色)
    push()
    translate(x + w / 2, height / 2)
    if (樣式 === "跳動") translate(0, -abs(sin(t * 1.5 - i * 0.5)) * height * 0.16)
    if (樣式 === "波浪") translate(0, sin(t - i * 0.6) * height * 0.12)
    if (樣式 === "旋轉") rotate(sin(t - i * 0.4) * 0.6)
    if (樣式 !== "打字" || i < 打到) text(c, 0, 0)
    pop()
    x += w
  })
}
