#!/bin/sh
# 產生 banyan-ffi 的 Swift 與 Kotlin 綁定（UniFFI，從編好的 cdylib 讀介面）。
#   ./generate.sh            → bindings/swift/（banyan_ffi.swift、banyan_ffiFFI.h、.modulemap）、bindings/kotlin/
# 原生 App 還要各平台的函式庫本身：iOS 用 staticlib（cargo build --target aarch64-apple-ios 等，再包 XCFramework），
# Android 用 cdylib（cargo ndk 等，.so 放進 jniLibs）。
set -e
cd "$(dirname "$0")"
cargo build --lib
case "$(uname -s)" in
  Darwin) LIB=target/debug/libbanyan_ffi.dylib ;;
  MINGW*|MSYS*|CYGWIN*) LIB=target/debug/banyan_ffi.dll ;;
  *) LIB=target/debug/libbanyan_ffi.so ;;
esac
rm -rf bindings
cargo run -q --bin uniffi-bindgen -- generate --library "$LIB" --language swift --out-dir bindings/swift
cargo run -q --bin uniffi-bindgen -- generate --library "$LIB" --language kotlin --out-dir bindings/kotlin
echo "bindings → $(pwd)/bindings"
