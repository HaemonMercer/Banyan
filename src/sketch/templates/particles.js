let 數量 = 90          // 10~400
let 速度 = 1           // 0~5
let 大小 = 6           // 1~30
let 顏色 = "#448361"
let 連線 = true
let 樣式 = "圓"        // 圓, 方, 線

const 點 = []

function setup() {
  createCanvas(windowWidth, windowHeight)
}

function draw() {
  clear()
  while (點.length < 數量) {
    const a = random(TWO_PI)
    點.push({ x: random(width), y: random(height), vx: cos(a), vy: sin(a), s: random(0.4, 1), 亮: random() < 0.15 })
  }
  點.length = 數量

  if (連線) {
    strokeWeight(1)
    for (let i = 0; i < 點.length; i++) {
      for (let j = i + 1; j < 點.length; j++) {
        const d = dist(點[i].x, 點[i].y, 點[j].x, 點[j].y)
        if (d < 70) {
          stroke(red(顏色), green(顏色), blue(顏色), 150 * (1 - d / 70))
          line(點[i].x, 點[i].y, 點[j].x, 點[j].y)
        }
      }
    }
  }

  for (const p of 點) {
    p.x = (p.x + p.vx * 速度 * 0.5 + width) % width
    p.y = (p.y + p.vy * 速度 * 0.5 + height) % height
    const c = p.亮 ? "#d9730d" : 顏色
    const s = 大小 * p.s
    if (樣式 === "線") {
      stroke(c)
      strokeWeight(max(1, s / 4))
      line(p.x, p.y, p.x - p.vx * s * 2, p.y - p.vy * s * 2)
    } else {
      noStroke()
      fill(c)
      if (樣式 === "圓") circle(p.x, p.y, s)
      else square(p.x - s / 2, p.y - s / 2, s)
    }
  }
}
