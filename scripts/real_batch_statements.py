#!/usr/bin/env python3
"""real_batch_statements.py —— 把生产出证腿（prove-batch）的真实多手段导出成
groth16-wrap `gen-sol-batch --statements-json` 能吃的形状。

输入：<tier1 目录>（须含 manifest.json 与 run_b/public_outputs.json）
输出：statements.json，形如
  {"program_hash": "0x…", "hands": [{"hand_binding","fact","output":[17 词]}, …]}

口径全部来自实测（2026-10-12，K=4 真出证）：
  公开内存 = [1 词长度前缀 72] ++ [每手 17 词段 × K] ++ [4 词链尾]
  每手段  = [16(字面), MAGIC, hand_id, registered_digest, n, hand_binding, cm×9, total, action]
  语句    = (program_hash=批程序哈希, hand_binding=段槽位 5,
             fact=poseidon(program_hash ‖ 17 词段))  ← manifest 已给出，本脚本不重算
             （重算即引入第二个权威，容易造出"看起来对"的错数）

fail-closed：段首词必须 16、[1] 必须 MAGIC、[5] 必须等于 manifest 的 hand_binding、
fact 必须等于 manifest 的 fact；任一不符直接非零退出并说明差在哪。

用法：/usr/bin/python3 scripts/real_batch_statements.py <tier1_dir> <out_statements.json>
"""
import json
import sys
from pathlib import Path

MAGIC = 0x5350324D5F4F4B
SEGMENT_WORDS = 17
TAIL_WORDS = 4
HAND_BINDING_INDEX = 5
PREFIX_VALUE = SEGMENT_WORDS - 1  # 段首词是"去掉自己的 16"这个 Serde 字面


def die(msg: str) -> None:
    print(f"error: {msg}", file=sys.stderr)
    sys.exit(1)


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__)
        return 2
    tier1 = Path(sys.argv[1])
    out_path = Path(sys.argv[2])
    man = json.loads((tier1 / "manifest.json").read_text())
    po = json.loads((tier1 / "run_b" / "public_outputs.json").read_text())
    mem = po.get("public_memory") or po.get("output")
    if not mem:
        die(f"public_outputs.json 没有 public_memory/output（键：{sorted(po)}）")

    vals = [int(x, 16) if isinstance(x, str) else int(x) for x in mem]
    k = int(man["k"])
    if vals[0] != k * SEGMENT_WORDS + TAIL_WORDS:
        die(f"长度前缀 {vals[0]} != {k}×{SEGMENT_WORDS}+{TAIL_WORDS}"
            "（公开内存形状与 manifest k 不符）")
    body = vals[1: 1 + k * SEGMENT_WORDS]
    tail = vals[1 + k * SEGMENT_WORDS:]
    if len(tail) != TAIL_WORDS:
        die(f"链尾 {len(tail)} 词，应为 {TAIL_WORDS}")

    ph = int(man["program_hash"], 16)
    hands = []
    for i in range(k):
        seg = body[i * SEGMENT_WORDS: (i + 1) * SEGMENT_WORDS]
        if seg[0] != PREFIX_VALUE:
            die(f"手{i}: 段首词 0x{seg[0]:x} != 字面 {PREFIX_VALUE}（段形状非 9 人桌口径）")
        if seg[1] != MAGIC:
            die(f"手{i}: 段 [1]=0x{seg[1]:x} != MAGIC 'SP2M_OK'")
        declared = man["statements"][i]
        if int(declared["hand_binding"], 16) != seg[HAND_BINDING_INDEX]:
            die(f"手{i}: manifest hand_binding 0x{int(declared['hand_binding'],16):x} "
                f"!= 段槽位 {HAND_BINDING_INDEX} 0x{seg[HAND_BINDING_INDEX]:x}")
        if int(declared["fact"], 16) == 0:
            die(f"手{i}: manifest fact 为 0")
        hands.append({
            "hand_binding": declared["hand_binding"],
            "fact": declared["fact"],
            "output": ["0x%064x" % f for f in seg],
        })
    bindings = {h["hand_binding"] for h in hands}
    if len(bindings) != k:
        die(f"binding 去重后 {len(bindings)} < k={k}（SettleBatch DuplicateBinding 同政策）")

    out = {"program_hash": man["program_hash"], "hands": hands,
           "_meta": {"k": k, "keccak_batch_root": man["keccak_batch_root"],
                     "batch_fact": man["expected_batch_fact"],
                     "source": str(tier1)}}
    out_path.write_text(json.dumps(out, indent=2))
    print(f"OK: {k} 手真实段 → {out_path}")
    print(f"   program_hash = {man['program_hash']}")
    for i, h in enumerate(hands):
        print(f"   手{i} hb={h['hand_binding'][-12:]} fact={h['fact'][-12:]} "
              f"段首=0x{int(h['output'][0],16):x}")
    print(f"   keccak 批根 = {man['keccak_batch_root']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
