// 伺服器用的進入點（spec「伺服器的 MCP」）：vite.ai.config.ts 把這裡打包成 server/gen/ai.js，
// 伺服器直接用 Node 執行，不必處理前端的 import 寫法。yjs 不打包，用伺服器自己的那一份。
export { Store } from "../store/doc";
export { search, read, links, owns, summary, ToolError, type Hit, type Kind, type SearchArgs } from "./tools";
export { readPdf, type OpenPdf, type LoadFile, type PdfDoc } from "./pdf";
export { default as TOOLS } from "./tools.json";
/** 伺服器的測試用來做假資料 */
export * as actions from "../store/actions";
export { addMedia } from "../store/media";
export { addAttachments, makeRefs } from "../store/refs";
// 第二批：寫的工具、一批與還原
export { createCards, editCard, setCells, addReferences, MAX, MAX_REFS } from "./write";
export { Recorder, newBatch, canContinue, isEmptyBatch, describe, iconOf, laterEdits, undoBatch, GAP, KEEP, type Batch } from "./batches";
