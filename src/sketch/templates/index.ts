// 內建的範本（spec「互動畫布」的「內建範本」）。每個都是一般的作品，參數的寫法和使用者自己寫的一樣。
import type { Engine } from "../box";
import flow from "./flow.js?raw";
import particles from "./particles.js?raw";
import shape from "./shape.js?raw";
import stars from "./stars.js?raw";
import terrain from "./terrain.js?raw";
import tree from "./tree.js?raw";
import waves from "./waves.js?raw";
import words from "./words.js?raw";

export interface SketchTemplate {
  id: string;
  name: string;
  engine: Engine;
  code: string;
  /** 搜尋用的其他說法 */
  alias: string;
}
export const SKETCHES: SketchTemplate[] = [
  { id: "particles", name: "粒子", engine: "p5", code: particles, alias: "particles lizi 點" },
  { id: "waves", name: "波浪", engine: "p5", code: waves, alias: "waves bolang 海" },
  { id: "flow", name: "流動線條", engine: "p5", code: flow, alias: "flow lines liudong" },
  { id: "tree", name: "生長的樹", engine: "p5", code: tree, alias: "tree shu 樹" },
  { id: "words", name: "文字動畫", engine: "p5", code: words, alias: "text words wenzi 標題" },
  { id: "shape", name: "3D 圖形", engine: "three", code: shape, alias: "shape three 立體" },
  { id: "terrain", name: "3D 地形", engine: "three", code: terrain, alias: "terrain three 山" },
  { id: "stars", name: "星空", engine: "three", code: stars, alias: "stars three xingkong 宇宙" },
];
