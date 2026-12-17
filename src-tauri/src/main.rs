// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // banyan --mcp：給 Claude 啟動的轉送程式，不開視窗（src/mcp.rs）
    if std::env::args().skip(1).any(|a| a == "--mcp") {
        return banyan_lib::mcp_relay();
    }
    banyan_lib::run()
}
