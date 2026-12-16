let 層數 = 4           // 1~10
let 高度 = 0.5         // 0~1
let 速度 = 1           // 0~5
let 顏色 = "#448361"

let t = 0

function setup() {
  createCanvas(windowWidth, windowHeight)
  noStroke()
}

function draw() {
  clear()
  t += 速度 * 0.01
  for (let i = 0; i < 層數; i++) {
    const k = (i + 1) / 層數
    // 越前面的越深
    fill(lerpColor(color("#ffffff"), color(顏色), 0.15 + 0.85 * k * k))
    const 底 = height * (0.3 + 0.5 * (i / 層數))
    beginShape()
    vertex(0, height)
    for (let x = 0; x <= width + 8; x += 8) {
      const a = sin(x * 0.009 + t * (1 + k) + i * 1.7)
      const b = sin(x * 0.021 - t * 1.3 + i * 4.1)
      vertex(x, 底 + (a * 0.7 + b * 0.3) * height * 0.22 * 高度)
    }
    vertex(width, height)
    endShape(CLOSE)
  }
}
