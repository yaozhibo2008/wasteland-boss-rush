# 废土终局：铁锈巨像

**在线试玩：https://yaozhibo2008.github.io/wasteland-boss-rush/**

单人 3D 废土首领连战。扮演废土幸存者「张延盛」，在日落废料场迎战铁锈重锤手与辐射收割者。

若 Pages 尚未启用，请到仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**，然后重新跑一次 `Deploy GitHub Pages` 工作流。

## 截图

以下为实际游戏画面。`public/og.jpg` 是宣传封面图，不是实机截图。

![标题页](docs/screenshot-title.png)

![铁锈重锤手战斗](docs/screenshot-combat.png)

![辐射收割者战斗](docs/screenshot-reaper.png)

![手机横屏操作](docs/screenshot-mobile.png)

## 操作

- `WASD` / 方向键：移动
- `空格`：跳跃 / 二段跳
- 左键 / `J`：三段连斩
- 右键 / `K`：废料能量弹
- `Shift` / `L`：残影闪避（极限闪避触发子弹时间）
- `Q` / 按住 `C`：蓄力聚气
- `E` / `R`：奥义·废土裂空斩（能量满）
- 按住左键并拖过阈值：环绕视角（按下瞬间已出招）
- 滚轮：缩放镜头
- `Esc`：暂停
- 触屏设备：左下虚拟摇杆，右下攻击 / 闪避 / 跳跃 / 能量弹 / 奥义；竖屏会提示旋转至横屏

## 开发

```bash
npm install
npm run dev
npm run build
```

道具模型 `drum_steel_a01`、`crate_green_a01`、`tools_jerryCan_c01` 来自 NVIDIA SimReady Assets，许可 CC BY 4.0。详见 `public/models/props/ATTRIBUTION.md`。
