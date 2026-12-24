#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# 給 Linux 用，在 studio/ 執行：bash web/build.sh。原生版和網頁版用同一份原始碼、同樣 -O3，不開會改變浮點結果的選項。
set -euo pipefail
out=build-web
mkdir -p "$out"
flags=(-std=c++17 -O3 -DNDEBUG -Icommon -Wall -Wextra)
tools=(push eq glue ess ride click room space)
sources() { [ "$1" = eq ] && echo core/eq/eq.cpp core/eq/ivantsov_svf_coeff.cpp || echo "core/$1/$1.cpp"; }
all=()
for t in "${tools[@]}"; do all+=($(sources "$t")); done
g++ "${flags[@]}" web/native.cpp "${all[@]}" -o "$out/render" & jobs=($!)
wasm() { # 輸出名稱 "核心…" 額外選項
  local name=$1 list=$2 names=_malloc,_free src=() t f; shift 2
  for t in $list; do
    src+=($(sources "$t"))
    for f in create prepare set_param process latency reset destroy params meter; do names+=",_ct_${t}_$f"; done
  done
  em++ "${flags[@]}" "$@" "${src[@]}" --no-entry -sSTANDALONE_WASM -sALLOW_MEMORY_GROWTH -sEXPORTED_FUNCTIONS="$names" -o "$out/$name.wasm"
}
for t in "${tools[@]}"; do wasm "$t" "$t" & jobs+=($!); done
wasm push-simd push -msimd128 & jobs+=($!)
# 網頁實際用的：五款合成一個模組，全部開向量加速。
wasm chain "ride eq ess glue push" -msimd128 & jobs+=($!)
for j in "${jobs[@]}"; do wait "$j"; done
ls -l "$out"
