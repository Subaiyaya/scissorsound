#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# 給 Linux 用，在 studio/ 執行：bash web/build.sh。原生版和網頁版用同一份原始碼、同樣 -O3，不開會改變浮點結果的選項。
set -euo pipefail
out=build-web
mkdir -p "$out"
flags=(-std=c++17 -O3 -DNDEBUG -Icommon -Wall -Wextra)
tools=(push eq glue ess ride click room space magnet)
sources() { [ "$1" = eq ] && echo core/eq/eq.cpp core/eq/ivantsov_svf_coeff.cpp || echo "core/$1/$1.cpp"; }
all=()
for t in "${tools[@]}"; do all+=($(sources "$t")); done
g++ "${flags[@]}" web/native.cpp "${all[@]}" -o "$out/render" & jobs=($!)
wasm() { # 輸出名稱 核心 額外選項
  local name=$1 t=$2 names=_malloc,_free f; shift 2
  for f in create prepare set_param process latency reset destroy params meter; do names+=",_ct_${t}_$f"; done
  em++ "${flags[@]}" "$@" $(sources "$t") --no-entry -sSTANDALONE_WASM -sALLOW_MEMORY_GROWTH -sEXPORTED_FUNCTIONS="$names" -o "$out/$name.wasm"
}
# 一般版拿來和原生比，-simd 版是網頁實際用的（每款一個檔，用到才載入）。兩版都要和原生逐樣本相同。
for t in "${tools[@]}"; do
  wasm "$t" "$t" & jobs+=($!)
  wasm "$t-simd" "$t" -msimd128 & jobs+=($!)
done
for j in "${jobs[@]}"; do wait "$j"; done
ls -l "$out"
