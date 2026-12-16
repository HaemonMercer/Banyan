let 密度 = 26          // 5~80
let 彎曲 = 1           // 0~3
let 粗細 = 1.2         // 0.3~6
let 速度 = 1           // 0~5
let 顏色 = "#448361"

let t = 0

function setup() {
  createCanvas(windowWidth, windowHeight)
  noFill()
}

function draw() {
  clear()
  t += 速度 * 0.004
  strokeWeight(粗細)
  for (let i = 0; i < 密度; i++) {
    const y = map(i, 0, max(1, 密度 - 1), -height * 0.1, height * 1.1)
    // 每隔幾條換一個顏色
    stroke(i % 4 === 2 ? "#337ea9" : 顏色)
    beginShape()
    for (let x = -10; x <= width + 10; x += 10) {
      const n = noise(x * 0.004, i * 0.06, t) - 0.5
      vertex(x, y + n * height * 0.5 * 彎曲)
    }
    endShape()
  }
}
