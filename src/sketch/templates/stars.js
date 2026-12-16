let 數量 = 1500        // 100~6000
let 深度 = 40          // 10~100
let 速度 = 1           // 0~10
let 大小 = 1           // 0.3~4
let 顏色 = "#ffffff"

const 最多 = 6000
const 星 = []
let 點

function setup() {
  scene.background = new THREE.Color("#1f2530")
  camera.position.set(0, 0, 0.1)
  controls.enableZoom = false
  controls.enablePan = false
  for (let i = 0; i < 最多; i++) 星.push([Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random()])
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(最多 * 3), 3))
  點 = new THREE.Points(g, new THREE.PointsMaterial({ sizeAttenuation: true, transparent: true, map: 圓點(), depthWrite: false }))
  點.frustumCulled = false
  scene.add(點)
}

function draw() {
  const p = 點.geometry.attributes.position
  for (let i = 0; i < 數量; i++) {
    const s = 星[i]
    // 飛過鏡頭後回到最遠的地方
    s[2] -= 速度 * 0.0008
    if (s[2] < 0) s[2] += 1
    p.setXYZ(i, s[0] * 深度 * 0.7, s[1] * 深度 * 0.5, -s[2] * 深度)
  }
  p.needsUpdate = true
  點.geometry.setDrawRange(0, 數量)
  點.material.size = 大小 * 0.22
  點.material.color.set(顏色)
}

function 圓點() {
  const c = document.createElement("canvas")
  c.width = c.height = 64
  const g = c.getContext("2d")
  const 光 = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  光.addColorStop(0, "#fff")
  光.addColorStop(0.4, "#fff")
  光.addColorStop(1, "rgba(255,255,255,0)")
  g.fillStyle = 光
  g.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
}
