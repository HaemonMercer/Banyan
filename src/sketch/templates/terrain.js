let 起伏 = 1           // 0~3
let 細緻 = 50          // 8~120
let 視角 = 28          // 5~85
let 速度 = 0.5         // 0~3
let 顏色 = "#448361"

let 地
let 格 = 0
let 角 = 0
let 走 = 0

function setup() {
  scene.fog = new THREE.Fog("#eaf0f2", 9, 20)
  scene.background = new THREE.Color("#eaf0f2")
  scene.add(new THREE.HemisphereLight("#ffffff", "#8fa398", 2))
  const 燈 = new THREE.DirectionalLight("#ffffff", 2.5)
  燈.position.set(-6, 5, 2)
  scene.add(燈)
}

function draw() {
  if (格 !== 細緻) {
    格 = 細緻
    if (地) scene.remove(地)
    const g = new THREE.PlaneGeometry(26, 20, 細緻, 細緻)
    g.rotateX(-Math.PI / 2)
    地 = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ flatShading: true, roughness: 1 }))
    scene.add(地)
  }
  if (角 !== 視角) {
    角 = 視角
    const a = (視角 * Math.PI) / 180
    camera.position.set(0, Math.sin(a) * 10, Math.cos(a) * 10)
  }
  地.material.color.set(顏色)
  走 += 速度 * 0.02
  const p = 地.geometry.attributes.position
  for (let i = 0; i < p.count; i++) p.setY(i, 高度(p.getX(i), p.getZ(i) - 走) * 起伏)
  p.needsUpdate = true
}

// 幾個不同大小的波疊在一起，看起來像山
function 高度(x, z) {
  return Math.sin(x * 0.5 + Math.sin(z * 0.4) * 1.5) * 0.6 + Math.sin(z * 0.7 + x * 0.3) * 0.4 + Math.sin(x * 1.7 + z * 1.3) * 0.15
}
