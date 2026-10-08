import json, os

# ImageGen 服务不可用 → 技能降级预案：b64 为空，mood 四格全部 CSS 渐变渲染
b64 = {}

# ← EDIT: 填入 Phase 3 推导的方案数据
schemes = [
    {
        "id": "a",
        "name": "A 霓虹竞技场",
        "desc": "深海军蓝底上的电光紫与霓虹青，把牌桌做成电竞主场——高能、锐利、年轻；验证绿只留给证明时刻点亮。",
        "keywords": ["夜场竞技", "电竞感", "锐利", "高能"],
        "font": "Space Grotesk",
        "img_keys": ["a1", "a2", "a3"],
        "img_labels": ["牌桌氛围", "证明时刻", "胜利瞬间"],
        "primary": ["#7C5CFF", "#B3A1FF", "#5B3FD6", "#F0EBFF", "#2A1B66"],
        "secondary": ["#22D3EE", "#7DE9F7", "#0E9CB5", "#DFF9FD", "#0B4F5C"],
        "btn_bg": "#7C5CFF", "btn_color": "#fff",
        "input_border": "#B3A1FF",
        "card_border": "#2A1B66",
        "tag_bg": "#F0EBFF", "tag_color": "#5B3FD6",
        "toggle_bg": "#7C5CFF",
    },
    {
        "id": "b",
        "name": "B 香槟夜",
        "desc": "炭黑与香槟金的私人俱乐部气质——沉稳、典雅、有礼遇感；金色只讲资金与结算语义，验证时刻仍由绿点睛。",
        "keywords": ["高级感", "沉稳", "典雅", "夜场礼遇"],
        "font": "Playfair Display",
        "img_keys": ["b1", "b2", "b3"],
        "img_labels": ["牌桌氛围", "证明时刻", "胜利瞬间"],
        "primary": ["#C9A227", "#E3C566", "#8F6E14", "#FBF3DC", "#4A3A08"],
        "secondary": ["#4B5563", "#9CA3AF", "#374151", "#F9FAFB", "#111827"],
        "btn_bg": "#C9A227", "btn_color": "#111827",
        "input_border": "#E3C566",
        "card_border": "#4B5563",
        "tag_bg": "#FBF3DC", "tag_color": "#8F6E14",
        "toggle_bg": "#C9A227",
    },
    {
        "id": "c",
        "name": "C 玻璃实验室",
        "desc": "冰蓝玻璃拟态加大量留白，把「证明看得见」做成产品主角——通透、轻盈、像一间公平实验室；绿色只出现在验证结论上。",
        "keywords": ["通透", "理性", "轻盈", "证据可见"],
        "font": "Sora",
        "img_keys": ["c1", "c2", "c3"],
        "img_labels": ["牌桌氛围", "证明时刻", "胜利瞬间"],
        "primary": ["#3B82F6", "#93C5FD", "#1D4ED8", "#DBEAFE", "#1E3A8A"],
        "secondary": ["#64748B", "#CBD5E1", "#475569", "#F1F5F9", "#0F172A"],
        "btn_bg": "#3B82F6", "btn_color": "#fff",
        "input_border": "#93C5FD",
        "card_border": "#CBD5E1",
        "tag_bg": "#DBEAFE", "tag_color": "#1D4ED8",
        "toggle_bg": "#3B82F6",
    },
    {
        "id": "d",
        "name": "D 街机嘉年华",
        "desc": "日落橙与洋红的饱和碰撞、圆角大形状与彩带时刻——把德州做成朋友局派对游戏，赌场联想最低、社交感最强。",
        "keywords": ["欢乐", "社交", "活泼", "零门槛"],
        "font": "Baloo 2",
        "img_keys": ["d1", "d2", "d3"],
        "img_labels": ["牌桌氛围", "证明时刻", "胜利瞬间"],
        "primary": ["#FF6B35", "#FFA580", "#D14A0F", "#FFE8DC", "#7A2E08"],
        "secondary": ["#EC4899", "#F9A8D4", "#BE185D", "#FCE7F3", "#831843"],
        "btn_bg": "#FF6B35", "btn_color": "#fff",
        "input_border": "#FFA580",
        "card_border": "#FFE8DC",
        "tag_bg": "#FFE8DC", "tag_color": "#D14A0F",
        "toggle_bg": "#FF6B35",
    },
]

# ← EDIT: 产品信息
project_title = "ProofPlay · 娱乐向德州"
persona_line = "Persona: 娱乐向休闲玩家 · 和朋友来一局公平的德州"
jtbd_line = "JTBD: 打一局德州时，我要亲眼看见牌局没被操纵，才能安心玩下去"

# ← EDIT: 组件文案（必须匹配产品语境）
BTN_PRIMARY = "快速开局"
BTN_SECONDARY = "创建牌桌"
INPUT_PLACEHOLDER = "输入房间号"
CARD_TITLE = "第 128 手 · 已验证"
CARD_DESC = "σ 证明全部通过 · 3.2s 出证"
TAG_A = "已验证"
TAG_B = "Play 筹码"

project_slug = "proofplay"

# ─── 以下禁止修改 ───────────────────────────────────────────

LOCKED_CSS = """* { margin: 0; padding: 0; box-sizing: border-box; }
body {
  font-family: "PingFang SC", -apple-system, sans-serif;
  background: #FFFFFF;
  color: #1F2937;
  padding: 48px 40px;
  min-height: 100vh;
}
.container { max-width: 100%; margin: 0 auto; }
.scheme-nav {
  display: flex;
  gap: 0;
  margin-bottom: 48px;
  border-bottom: 1px solid #D1D5DB;
}
.scheme-tab {
  padding: 10px 24px;
  font-size: 13px;
  font-weight: 400;
  color: #6B7280;
  cursor: pointer;
  border-bottom: 2px solid transparent;
  transition: all 0.2s;
}
.scheme-tab:hover { color: #1F2937; }
.scheme-tab.active {
  color: #1F2937;
  font-weight: 600;
  border-bottom-color: #1F2937;
}
.scheme-panel { display: none; }
.scheme-panel.active { display: block; }
.mood-row {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  margin-bottom: 40px;
}
.mood-img {
  height: 100px;
  display: flex;
  align-items: flex-end;
  padding: 8px;
}
.mood-img span {
  font-size: 9px;
  color: #fff;
  background: rgba(0,0,0,0.4);
  padding: 2px 6px;
}
.row-type {
  display: flex;
  align-items: center;
}
.type-display {
  flex: 0 0 50%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.type-display .aa {
  font-size: 120px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: -2px;
}
.type-display .font-name {
  font-size: 11px;
  color: #6B7280;
  margin-top: 10px;
}
.intro {
  flex: 1;
  padding-left: 40px;
}
.intro h2 {
  font-size: 15px;
  font-weight: 600;
  color: #1F2937;
  margin-bottom: 10px;
}
.intro p {
  font-size: 13px;
  color: #6B7280;
  line-height: 1.7;
  margin-bottom: 2px;
}
.intro .keywords {
  display: flex;
  gap: 6px;
  margin-top: 12px;
}
.intro .kw {
  font-size: 10px;
  padding: 2px 8px;
  border: 1px solid #D1D5DB;
  color: #4B5563;
}
.divider {
  height: 1px;
  background: #D1D5DB;
  margin: 40px 0;
}
.row-colors {
  display: flex;
  gap: 40px;
}
.row-colors > div {
  flex: 1;
  min-width: 25%;
}
.color-group {
  display: flex;
  gap: 0;
  height: 160px;
  width: 100%;
}
.color-strip {
  height: 100%;
}
.color-module-title {
  font-size: 11px;
  font-weight: 600;
  color: #6B7280;
  margin-bottom: 10px;
  text-transform: uppercase;
  letter-spacing: 1px;
}
.row-comps {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 0;
}
.comp-col {
  padding: 0 15px;
  border-right: 1px solid #D1D5DB;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
.comp-col:first-child { padding-left: 0; }
.comp-col:last-child { border-right: none; padding-right: 0; }
.comp-col-title {
  font-size: 10px;
  color: #6B7280;
  text-transform: uppercase;
  letter-spacing: 0.8px;
  margin-bottom: 4px;
}
.btn {
  display: inline-block;
  padding: 6px 16px;
  font-size: 11px;
  font-weight: 600;
  border: none;
  cursor: pointer;
  text-align: center;
  white-space: nowrap;
}
.input-demo {
  padding: 6px 10px;
  border: 1px solid #D1D5DB;
  font-size: 11px;
  background: #F9FAFB;
  width: 120px;
  color: #6B7280;
}
.card-demo {
  border: 1px solid #D1D5DB;
  padding: 10px;
  max-width: 140px;
}
.card-demo .card-title {
  font-size: 11px;
  font-weight: 600;
  margin-bottom: 3px;
}
.card-demo .card-desc {
  font-size: 10px;
  color: #6B7280;
}
.tag {
  display: inline-block;
  padding: 2px 6px;
  font-size: 9px;
  font-weight: 500;
}
.toggle {
  width: 30px; height: 16px;
  border-radius: 8px;
  position: relative;
}
.toggle::after {
  content: '';
  position: absolute;
  width: 12px; height: 12px;
  background: #fff;
  border-radius: 50%;
  top: 2px; right: 2px;
}
.header {
  margin-bottom: 32px;
}
.header h1 {
  font-size: 18px;
  font-weight: 600;
  margin-bottom: 6px;
}
.header p {
  font-size: 12px;
  color: #6B7280;
}"""


def render_scheme(s, active=False):
    active_cls = " active" if active else ""
    # ImageGen 降级（技能预案）：b64 为空时，mood 四格全部用 CSS 线性渐变
    # （primary→secondary 各档色阶），不阻断流程。
    grad_specs = [
        (135, s["primary"][0], s["secondary"][0]),
        (45, s["primary"][1], s["secondary"][1]),
        (160, s["primary"][2], s["secondary"][2]),
        (135, s["primary"][0], s["secondary"][0]),
    ]
    mood_html = ""
    for (angle, c1, c2), label, key in zip(
        grad_specs, s["img_labels"] + ["色彩延伸"], s["img_keys"] + [None]
    ):
        if b64 and key and b64.get(key):
            mood_html += (
                f'<div class="mood-img" style="background:url(data:image/jpeg;base64,'
                f'{b64[key]}) center/cover no-repeat;"><span>{label}</span></div>\n'
            )
        else:
            mood_html += (
                f'<div class="mood-img" style="background:linear-gradient({angle}deg, '
                f'{c1}, {c2});"><span>{label}</span></div>\n'
            )
    flexes = [8, 4, 3, 2, 2]
    pri = "".join(f'<div class="color-strip" style="flex:{fx};background:{c};"></div>' for c, fx in zip(s["primary"], flexes))
    sec = "".join(f'<div class="color-strip" style="flex:{fx};background:{c};"></div>' for c, fx in zip(s["secondary"], flexes))
    kw = "".join(f'<span class="kw">{k}</span>' for k in s["keywords"])

    return f'''<div class="scheme-panel{active_cls}" id="panel-{s['id']}">
  <div class="mood-row">{mood_html}</div>
  <div class="row-type">
    <div class="type-display">
      <div class="aa" style="font-family:'{s['font']}',sans-serif;">Aa</div>
      <div class="font-name">{s['font']}</div>
    </div>
    <div class="intro">
      <h2>{s['name']}</h2>
      <p>{s['desc']}</p>
      <div class="keywords">{kw}</div>
    </div>
  </div>
  <div class="divider"></div>
  <div class="row-colors">
    <div><div class="color-module-title">Primary</div><div class="color-group">{pri}</div></div>
    <div><div class="color-module-title">Secondary</div><div class="color-group">{sec}</div></div>
  </div>
  <div class="divider"></div>
  <div class="row-comps">
    <div class="comp-col">
      <div class="comp-col-title">Buttons</div>
      <button class="btn" style="background:{s['btn_bg']};color:{s['btn_color']};">{BTN_PRIMARY}</button>
      <button class="btn" style="background:transparent;color:{s['btn_bg']};border:1px solid {s['btn_bg']};">{BTN_SECONDARY}</button>
    </div>
    <div class="comp-col">
      <div class="comp-col-title">Input</div>
      <input class="input-demo" style="border-color:{s['input_border']};" value="{INPUT_PLACEHOLDER}" readonly>
    </div>
    <div class="comp-col">
      <div class="comp-col-title">Card</div>
      <div class="card-demo" style="border-color:{s['card_border']};">
        <div class="card-title">{CARD_TITLE}</div>
        <div class="card-desc">{CARD_DESC}</div>
      </div>
    </div>
    <div class="comp-col">
      <div class="comp-col-title">Tags</div>
      <span class="tag" style="background:{s['tag_bg']};color:{s['tag_color']};">{TAG_A}</span>
      <span class="tag" style="background:{s['tag_bg']};color:{s['tag_color']};">{TAG_B}</span>
      <div class="toggle" style="background:{s['toggle_bg']};"></div>
    </div>
  </div>
</div>'''


tabs_html = ""
for i, s in enumerate(schemes):
    ac = " active" if i == 0 else ""
    tabs_html += f'<div class="scheme-tab{ac}" onclick="switchTab(\'{s["id"]}\')">{s["name"]}</div>'

panels_html = ""
for i, s in enumerate(schemes):
    panels_html += render_scheme(s, active=(i == 0))

html = f'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{project_title} — Design System Mood Board</title>
<style>
{LOCKED_CSS}
</style>
</head>
<body>
<div class="container">
  <div class="header">
    <h1>{project_title} &mdash; Design System Mood Board</h1>
    <p>{persona_line} &middot; {jtbd_line}</p>
  </div>
  <div class="scheme-nav">{tabs_html}</div>
  {panels_html}
</div>
<script>
function switchTab(id) {{
  document.querySelectorAll('.scheme-tab').forEach(function(t) {{ t.classList.remove('active'); }});
  document.querySelectorAll('.scheme-panel').forEach(function(p) {{ p.classList.remove('active'); }});
  event.currentTarget.classList.add('active');
  document.getElementById('panel-' + id).classList.add('active');
}}
</script>
</body>
</html>'''

import os
os.makedirs("spark-output/board", exist_ok=True)
board_path = f"spark-output/board/{project_slug}-moodboard.html"
with open(board_path, "w", encoding="utf-8") as f:
    f.write(html)
print(f"Done: {os.path.getsize(board_path)/1024:.0f} KB")
