#!/usr/bin/env python3
"""inspect_batch_artifacts.py —— 读出证腿产物（prove-batch 的 manifest + 公开输出）的段形状。

用途：判定「生产出证腿的真实手公开段」与 groth16-wrap 的 WrapWitness 形状
（`validate()`：len==OUTPUT_LEN、output[0]==SEGMENT_LEN 前缀、output[1]==MAGIC、
binding 在槽位 5）是否同源，并把两种 fact 预映像口径各自算出来，供人核对。
纯只读、不写链、不做任何"猜一个能过的映射"的事——所有不符都原样打印。

用法：/usr/bin/python3 scripts/inspect_batch_artifacts.py <out_dir>
  <out_dir> 里须有 manifest.json 与 run_a/public_outputs.json（prove-batch 产物）。
"""
import json
import sys
from pathlib import Path

# groth16-wrap/src/wrap_circuit.rs 的常量（写死是为了独立对拍，不去 import Rust）
WRAP_OUTPUT_LEN = 16
WRAP_SEGMENT_LEN = 15
WRAP_MAGIC = 0x5350324D5F4F4B
HAND_BINDING_INDEX = 5
# stark-recursion 批程序段（chain.rs COMBINED_OUTPUT_LEN / batch_inputs SEGMENT_LEN）
COMBINED_OUTPUT_LEN = 17
TAIL_LEN = 4


def main(out_dir: str) -> int:
    root = Path(out_dir)
    man = json.loads((root / "manifest.json").read_text())
    po = json.loads((root / "run_a" / "public_outputs.json").read_text())
    pub_mem = po.get("public_memory") or po.get("output") or []
    if not pub_mem:
        print("public_outputs.json 里没有 public_memory/output 字段，键：", list(po.keys()))
        return 2
    vals = [int(x, 16) if isinstance(x, str) else int(x) for x in pub_mem]
    ph = int(man["program_hash"], 16)

    print(f"manifest: k={man['k']} program_hash={man['program_hash']}")
    print(f"          keccak_batch_root={man['keccak_batch_root']}")
    print(f"          expected_batch_fact={man['expected_batch_fact']}")
    print(f"公开内存段元素数 = {len(vals)}  (=0x{len(vals):x})")
    print(f"首词（Serde 长度前缀）= {vals[0]} ; 声明应为 17k+4 = {17*man['k']+4}")

    # 逐段切片：公开内存 = [1 词长度前缀] ++ [17 词/手 × k] ++ [4 词链尾]
    total = len(vals)
    body = total - 1 - TAIL_LEN
    if body % COMBINED_OUTPUT_LEN == 0:
        k17 = body // COMBINED_OUTPUT_LEN
        print(f"\n按 17 词/手 + 4 词链尾解析：k={k17}（与 manifest k={'一致' if k17 == man['k'] else '不符'}）")
        for i in range(k17):
            seg = vals[1 + i * COMBINED_OUTPUT_LEN: 1 + (i + 1) * COMBINED_OUTPUT_LEN]
            first = seg[0]
            binding = seg[HAND_BINDING_INDEX] if len(seg) > HAND_BINDING_INDEX else None
            declared = man["statements"][i] if i < len(man.get("statements", [])) else {}
            print(f"  手{i}: [0]=0x{first:x} [1]=0x{seg[1]:x} "
                  f"[{HAND_BINDING_INDEX}]=0x{binding:x} "
                  f"manifest binding={'0x%064x' % int(declared.get('hand_binding','0'),16) if declared else '-'}")
        tail = vals[1 + k17 * COMBINED_OUTPUT_LEN:]
        print(f"  链尾 {len(tail)} 词: " + " ".join("0x%064x" % t for t in tail))
    else:
        print(f"\n(总长-1-{TAIL_LEN}) 不是 {COMBINED_OUTPUT_LEN} 的倍数：{body}；不按 17 词解析")

    # wrap 形状判定：WrapWitness 要 16 词、[0]==15、[1]==MAGIC
    print("\n== groth16-wrap WrapWitness 形状核对（validate() 三条）==")
    if body % WRAP_OUTPUT_LEN == 0:
        k16 = body // WRAP_OUTPUT_LEN
        for i in range(min(k16, 2)):
            seg = vals[1 + i * WRAP_OUTPUT_LEN: 1 + (i + 1) * WRAP_OUTPUT_LEN]
            ok_len = len(seg) == WRAP_OUTPUT_LEN
            ok_pref = seg[0] == WRAP_SEGMENT_LEN
            ok_magic = len(seg) > 1 and seg[1] == WRAP_MAGIC
            print(f"  16 词窗口 手{i}: len_ok={ok_len} [0]==15? {ok_pref} (实际 0x{seg[0]:x}) "
                  f"[1]==MAGIC? {ok_magic} (实际 0x{seg[1]:x})")
    else:
        print(f"  (总长-1-{TAIL_LEN})={body} 不是 {WRAP_OUTPUT_LEN} 的倍数：无 16 词窗口解析")

    print("\n== 结论口径 ==")
    seg0 = vals[1] if len(vals) > 1 else None
    print(f"  批程序每手段首词 = 0x{vals[1]:x}（17 词口径下应为字面 16 前缀 0x10）")
    print("  本脚本只报形状，不重算 poseidon fact（重算请走 cargo 宿主，避免第二权威）。")
    return 0


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(sys.argv[1]))
