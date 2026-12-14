// 網頁試用版（spec「網頁試用版」）：`npm run build:demo` 建置的版本，不需要伺服器，資料只存在瀏覽器。
export const isDemo = import.meta.env.MODE === "demo";

/** 試用說明裡的連結 */
export const REPO_URL = "https://github.com/HaemonMercer/Banyan";
export const RELEASES_URL = `${REPO_URL}/releases`;
