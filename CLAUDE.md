# PT1801 打铃时间表 — 项目说明

- **本项目例外**：这是放在 GitHub Pages 的纯静态网页，没有 exe、没有后端、没有 `config/`、没有日志；全局规范里打包、config.ini、服务器的部分不适用。
- 网页分两页（同一个 index.html，用 `#bells` 切换，`body[data-page]`）：首页「排打铃」= 新手三步（选星期和时间 → 结果说明 + 时间表 → 下载 + 改回平常），给负责时间的同事用；`#bells`「进阶」= 铃声文件名、导入、逐条修改、前后对比，给懂 PT1801 的人。新手页不要加技术词。
- 不保存草稿、不吃缓存（维护者定 2026-12-31）：每次打开都从底稿重新开始，`localStorage` 只存主题；index.html 用 `Date.now()` 参数载入 css / js。改了还没下载就离开 → `beforeunload` 先问（`hasUndownloadedChanges`）。
- 结构：`index.html`、`css/style.css`、`js/core.js`（逻辑，浏览器和 Node 测试共用）、`js/app.js`（界面）、`tests/`（`node --test tests/`）。
- 版本号唯一来源：`js/core.js` 的 `APP_VERSION`。
- 网页一打开读 `template/PT1801_MkII_template.json`（设备备份，**`serialNumber` 改成空的**，维护者定 2026-12-29：Restore 时只选恢复排程）。原始备份 `PT1801_MkII_*.json` 含序号，在 `.gitignore`，不可进 git 或网站。
- PT1801 文件格式（从文件推断）：`timestamp` = 当天秒数；`recurrence` 位 0 = 星期一 … 位 6 = 星期日；`tasks[0].taskType 3` = 播放音乐，`taskData` 50 字节 = 第 1 字节（原文件都是 0）+ UTF-8 文件名 + 补 0。
- 打铃规则在 `js/core.js` 的 `TIMETABLES`、`FIXED_BELLS`；改规则要先问维护者，并保持测试「08:00 生成 = 原文件」通过（底稿换了就跟着更新）。
- 音乐类别（维护者定 2026-12-31）：上课（默认，下课、小休也用它）/ 放学 / 晨读 / 关门，固定铃的类别写在 `FIXED_BELLS` 的 `cat`。每类的音乐打开网页时照底稿最常用的填。每条铃存 `role`（角色），音乐由角色决定（`applyRoles`），`role = ''` = 其它（自己填）。
- 放学时间一定不变（维护者定 2026-12-31）：一二三五 15:55，星期四少一节（`THU_VARIANT`）15:20。`buildWeek(开始, 晚开始的星期)` 每天各算时间表，打铃按天合并；没勾的天照 08:00；默认只勾星期一（`DEFAULT_LATE_DAYS`）。15:55 放学铃只打一二三五（维护者定 2026-12-31）；网站底稿的 15:55 已照这个改成 `recurrence 23`，其它照设备文件。底稿 = 维护者给的 31.12.2026 设备文件，08:00 生成必须完全等于底稿（32 条）。
