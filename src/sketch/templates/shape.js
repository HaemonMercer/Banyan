let 形狀 = "多面體"    // 多面體, 方塊, 球, 甜甜圈, 結
let 材質 = "霧面"      // 霧面, 金屬, 玻璃, 線框
let 轉速 = 1           // 0~5
let 顏色 = "#448361"

let 物體
let 現在 = ""

function setup() {
  scene.add(new THREE.HemisphereLight("#ffffff", "#b9c4be", 2.2))
  const 燈 = new THREE.DirectionalLight("#ffffff", 3)
  燈.position.set(3, 5, 4)
  scene.add(燈)
  camera.position.set(0, 0.4, 5)
  controls.enablePan = false
}

function draw(t) {
  // 換了形狀或材質才重做
  if (現在 !== 形狀 + 材質) {
    現在 = 形狀 + 材質
    if (物體) scene.remove(物體)
    物體 = new THREE.Mesh(做形狀(), 做材質())
    scene.add(物體)
  }
  物體.material.color.set(顏色)
  物體.rotation.y += 轉速 * 0.008
  物體.rotation.x = Math.sin(t * 0.4) * 0.15
}

function 做形狀() {
  if (形狀 === "方塊") return new THREE.BoxGeometry(2, 2, 2)
  if (形狀 === "球") return new THREE.SphereGeometry(1.4, 48, 32)
  if (形狀 === "甜甜圈") return new THREE.TorusGeometry(1.1, 0.45, 32, 80)
  if (形狀 === "結") return new THREE.TorusKnotGeometry(0.9, 0.3, 160, 24)
  return new THREE.IcosahedronGeometry(1.5, 0)
}

function 做材質() {
  if (材質 === "金屬") return new THREE.MeshStandardMaterial({ metalness: 0.55, roughness: 0.25 })
  if (材質 === "玻璃") return new THREE.MeshPhysicalMaterial({ transparent: true, opacity: 0.45, roughness: 0.05, side: THREE.DoubleSide })
  if (材質 === "線框") return new THREE.MeshBasicMaterial({ wireframe: true })
  return new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: 形狀 === "多面體" })
}
