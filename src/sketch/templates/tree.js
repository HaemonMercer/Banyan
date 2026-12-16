let 角度 = 24          // 5~60
let 層數 = 9           // 3~11
let 風 = 0.4           // 0~2
let 顏色 = "#448361"

let 長 = 0

function setup() {
  createCanvas(windowWidth, windowHeight)
}

function draw() {
  clear()
  // 一開始慢慢長出來
  長 = min(1, 長 + 0.006)
  translate(width / 2, height)
  枝(height * 0.25, 0)
}

function 枝(len, n) {
  // 長到第幾層了
  const g = constrain(長 * 層數 * 1.3 - n, 0, 1)
  if (g <= 0 || n >= 層數) return
  const k = n / 層數
  stroke(lerpColor(color("#7a6a58"), color(顏色), constrain(k * 2 - 0.6, 0, 1)))
  strokeWeight(max(1, height * 0.03 * pow(1 - k, 1.6)))
  line(0, 0, 0, -len * g)
  translate(0, -len * g)
  const 搖 = sin(millis() * 0.0012 + n * 0.5) * 風 * 0.03 * n
  for (const 邊 of [-1, 1]) {
    push()
    rotate(radians(角度) * 邊 + 搖)
    枝(len * 0.77, n + 1)
    pop()
  }
}
