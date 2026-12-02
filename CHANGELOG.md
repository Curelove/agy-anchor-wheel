# 📜 版本更新日志 · Changelog

本文档收录 **锚点轮盘 · AnchorWheel** 的主要版本演进记录。完整发行包（`.zip` / `.tar.gz` / `.sha256`）与逐项详情请查阅 [GitHub Releases](https://github.com/Curelove/agy-anchor-wheel/releases) 或仓库内 `docs/releases/` 目录。

---

## [v0.16.1](https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.16.1) · 首次视频预览零阻塞加速、全屏硬件直通抗撕裂、全屏进度条记忆与批注全局撤销重做

> 详细说明：[docs/releases/v0.16.1.md](./docs/releases/v0.16.1.md)

- **根治首次视频预览超时**：将后台多工作区双向引用扫描重构为协作式异步时间片扫描与重叠目录深度去重，不再阻塞视频探测；补充并发探测合并、瞬时超时静默重试与独立模式禁用回环端口避让。
- **全屏视频播放抗撕裂优化**：移除全屏视频上方 9 处 `backdrop-filter: blur` 实时模糊滤镜与常驻 `will-change: transform`，深色底态改为不透明纯黑并停掉隐藏波形的空转帧循环，畅通 Chromium 硬件直通合成路径。
- **全屏进度条与批注面板跨视频记忆**：按归一化比例持久化进度条独立悬浮状态、拖放位置与自定义宽度，新视频一键复原且跨不同屏幕尺寸自动安全钳制防溢出。
- **批注界面统一撤销与重做**：升级为覆盖新建、改字、删批注、删锚点、画图、移动、改色、清空本帧、归档与还原等全部非切工具操作的完整历史栈，新增「重做」按钮与 `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` 快捷键（覆盖视频、音频及全屏面板）。

---

## [v0.16.0](https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.16.0) · 音视频审片台与全屏四边停靠、全局文件检索、点击动效与安全加固

> 详细说明：[docs/releases/v0.16.0.md](./docs/releases/v0.16.0.md)

- **全新音视频审片台与全屏四边停靠工具条**：支持视频逐帧步进、悬停雪碧图预览、同步音轨波形、画面圈选与时间点批注本（一键发给 AI 审片）、独立音频 A-B 循环与 200% 增益；全屏工具条悬停零闪烁、可拖拽停靠四边并自动切换横纵形态，批注面板默认折叠零占屏且支持图形旁行内快注输入；新增自定义媒体快捷键与带 SHA-256 校验的一键托管 FFmpeg 下载。
- **全局跨对话文件检索**：支持跨历史对话按类别、扩展名、工作区、时间范围与关键词快速检索文件并一键打开或跳回原对话。
- **全插件可选点击动效与主题范围设置**：默认关闭零开销，开启后全预览面与弹窗菜单统一响应物理微动效并尊重 `prefers-reduced-motion`；支持选择主题仅作用于控件或覆盖整个预览面板。
- **插件内跨平台一键检查与原地升级**：支持在设置中心或新版本推送卡片直接点击「一键更新」，自动从可信 GitHub Release 拉取 `.tar.gz` + `.sha256`、校验 SHA-256 完整性、纯 Node 安全解包并事务化备份/回滚升级，无损保留全部个人 `data/` 数据。
- **底层安全、解析器与播放链路全面加固**：拦截外网跨域与 DNS 重绑定、随机化会话 CDP 绑定、全面原子写盘防配置/批注损坏、ZIP/XML/OLE2/SQLite/TAR/RTF/PPTX 防死循环与预算上限、直播 MP4 首帧零阻塞加速、流式转码防卡死以及事务型安装升级脚本。

---

## [v0.15.0](https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.15.0) · 三套同系动态轮盘、外观工作室与母页轮盘体验修复

> 详细说明：[docs/releases/v0.15.0.md](./docs/releases/v0.15.0.md)

- **母页圆盘零空位均分与悬停预览**：按当前页实际子文件数精确均分扇区，消除 5 个子文件多出空白第 6 格的问题；母页圆盘扇区、圆心与列表模式全面接入悬停快览并同步当前深浅主题。
- **新增「潮汐涨落」与「琴弦拨响」动态效果 + 三档动效强度**：与「音浪圆球」构成三套同源轮盘动效，并支持按 6 套主题分别记忆 `丰富`（60fps）/ `轻巧`（30fps 低负载）/ `关闭` 三档强度，兼容旧配置无损迁移。
- **可视化「界面外观」卡片面板与自定义下拉菜单**：重做设置页外观区（主题缩略卡 + 动态效果卡 + 实时可交互迷你轮盘），全插件原生 `<select>` 下拉框统一替换为跟随主题配色的自定义浮层菜单。

---

## [v0.14.0](https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.14.0) · 侧边栏直接编辑、AI 差异协同与「音浪圆球」轮盘

> 详细说明：[docs/releases/v0.14.0.md](./docs/releases/v0.14.0.md)

- **侧边栏直接编辑与 AI 修改记录**：支持按需切入编辑 `.md` / `.json` / `.txt` / 代码文件，内置 0.65 秒自动保存、JSON 未闭合保护与外部改动冲突拦截；保存自动记录 Unified Diff 至 `RECENT_USER_EDITS.md`，支持一键「发给 AI 查看」及 `anchor-wheel-edits` 技能读取。
- **右侧栏选区快捷右键菜单**：仅在右侧文档划选文本时弹出，支持复制、附带 `@文件名` 与行号引用到输入框、进入编辑并定位，与左侧对话及 `obsidian-prism` 零冲突。
- **一体化「音浪圆球」动态主题与分类拖拽排序**：轮盘外沿随声波与光标实时形变；设置页支持按住 `⋮⋮` 手柄拖拽重排双侧轮盘分类，并将常见代码文件默认归入「文档」类。

---

## [v0.13.0](https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.13.0) · 主对话窗口 5 向布局轮盘

> 详细说明：[docs/releases/v0.13.0.md](./docs/releases/v0.13.0.md)

- **可选主对话 5 向布局轮盘**：默认关闭、按需开启；在主对话空白处按住触发键可快速控制左栏、右栏与概览面板的展开与收起。
- **全向扇区自定义与防误触保护**：5 个扇区均支持自定义动作与自动对调，内置贴边钳制、多会话隔离与输入框/终端/滚动条避让。

---

## [v0.12.0](https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.12.0) · 防冲突触发组合与自由快捷键录制

> 详细说明：[docs/releases/v0.12.0.md](./docs/releases/v0.12.0.md)

- **修饰键 + 鼠标按键自由组合**：支持为中键、右键、侧键及空白区左键叠加 `Alt / Shift / Ctrl`，彻底化解与 Quicker、鼠标手势软件及无中键笔记本触控板的冲突；保留 `Shift + 右键` 原生菜单逃生口与三档灵敏度预设。
- **自由键帽录制与「按住松手」模式**：支持自定义任意单键或组合键触发导览，并可切换为按住快捷键呼出、松手即确认打开的零鼠标冲突交互。

---

## [v0.11.0](https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.11.0) · 透明 ProRes 视频、防覆盖与 Adobe 工程预览

> 详细说明：[docs/releases/v0.11.0.md](./docs/releases/v0.11.0.md)

- **12-bit 透明 `.mov` 棋盘格直览**：ProRes 4444 Alpha 视频流、海报帧与悬停动态快览自动叠合深灰棋盘格底纹，伴生播放器无法解码时自动接管。
- **聊天区链接防覆盖标签页**：自动将侧栏临时预览标签转为持久标签，点击聊天区文件与 Artifact 卡片不再覆盖当前浏览页。
- **Adobe 工程轻量化预览**：基于有界安全读取支持 `.psd` / `.psb` / `.aep` / `.prproj` / `.ai` / `.mogrt` / `.prtextstyle` / `.sesx` / `.indd` / `.cube` 侧边栏直览。

---

## [v0.10.0](https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.10.0) · 25 种全格式视频流播放与更新推送

> 详细说明：[docs/releases/v0.10.0.md](./docs/releases/v0.10.0.md)

- **全格式视频侧边栏播放**：覆盖 `.mov` / `.mkv` / `.avi` / `.flv` / `.wmv` / `.ts` / `.mxf` 等 25 种封装格式，智能分流 HTTP 206 直推、无损重封装与流式转码，内置倍速与防黑屏兜底。
- **轮盘鼠标按键自定义与非强制更新提醒**：支持改换鼠标右键与侧键触发，内置 GitHub Releases 更新检测与按版本忽略机制。

---

## [v0.9.0](https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.9.0) · 真实 2D 幻灯片画布、官方视觉对齐与全格式扩展

> 详细说明：[docs/releases/v0.9.0.md](./docs/releases/v0.9.0.md)

- **真实 2D 空间版式 PPTX 渲染**：零依赖解析主题色板、母版、版式、图形、图表与 SmartArt，并支持按需调用本机 LibreOffice / PowerPoint / WPS 后台无窗导出 1:1 画面。
- **官方原生视觉对齐与原生优先避让**：复用宿主字体与表面变量，宿主原生已可渲染时自动退让；同步扩展 `.ipynb` / `.sqlite` / `.xls` / `.obj` / `.stl` / `.glb` / 字体 / 字幕 / 压缩包预览。

---

## [v0.8.1](https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.8.1) · 文件夹直达系统资源管理器

> 详细说明：[docs/releases/v0.8.1.md](./docs/releases/v0.8.1.md)

- 补全原生侧栏文件夹 `⋮` 溢出菜单中的「在文件资源管理器中打开 / 在访达中打开」入口，新增顶部伴生条一键打开目录按钮与工作区目录树/面包屑右键菜单。

---

## [v0.8.0](https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.8.0) · 通用文档阅读器（DOCX / XLSX / PDF / EPUB）

> 详细说明：[docs/releases/v0.8.0.md](./docs/releases/v0.8.0.md)

- 推出零第三方 npm 依赖的侧边栏通用文档阅读器，完整还原 `.docx` 样式继承、中文多级编号、合并表格、公式、大纲目录、页内高亮查找与深色 / A4 纸面切换，同步支持 `.xlsx` / `.pdf` / `.epub` / `.rtf` / `.odt` / `.csv` 与压缩包浏览。

---

## v0.7.0 及早期基线 · 双侧轮盘、文件夹增强、反链与编码修复

- 确立 Zero-ASAR 双模式架构（原生右侧栏伴生增强 + 独立 Sidecar 工作台），实现中键双侧分类轮盘、`Tab` 竖向层级树、优先母页 LRU 自动收纳、文件夹视图自然排序与母目录返回、Obsidian 双向反链索引以及多编码自动探测防乱码。
