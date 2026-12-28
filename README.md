# 广轻智慧校园 · 青龙面板脚本（gdipu-qinglong）

广东轻工职业技术大学（广轻）智慧校园活动查询与报名自动化脚本，适配 [青龙面板](https://github.com/whyour/qinglong)。

> **声明：本项目仅供学习、交流与自动化技术研究使用，与学校官方无关。请遵守学校网络与活动报名规则，合理设置并发与频率；使用本脚本产生的一切后果由使用者自行承担。详见[免责声明](#免责声明)。**

[![Node](https://img.shields.io/badge/Node.js-%3E%3D%2018-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![QingLong](https://img.shields.io/badge/QingLong-Panel-1f6feb)](https://github.com/whyour/qinglong)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

---

## 功能特性

| 脚本 | 作用 | 主要能力 |
| --- | --- | --- |
| [`gdipu_activity_list.js`](gdipu_activity_list.js) | 查活动、查报名时间、获取活动 `wid` | 未来 30 天活动列表；关键词 / 日期 / 仅报名中筛选；`--enroll` 报名时间表；`--json`；`--capture` 离线解码抓包 |
| [`gdipu_activity_enroll.js`](gdipu_activity_enroll.js) | 卡点抢活动报名 | 多账号自动登录、服务器对时、按报名开始时间分波并发、自动通过 Cap 人机验证（capToken 换报名 ticket）、开炸前复核、通知推送、演练模式 |
| [`gdipu_cap_check.js`](gdipu_cap_check.js) | 检查 Cap 验证服务与上游是否有更新 | 学校 challenge / JWT / 静态资源哈希检查、实际求解测试、上游 releases / commit 检查、与基线及上次状态对比、变化通知；不需要账号密码 |

- **单文件、零第三方依赖**：只使用 Node.js 内置模块（`crypto` / `zlib` / `os` / `worker_threads` / `fetch`），不需要 `npm install`。
- **多账号**：`GDIPU_USER` / `GDIPU_PASS` 用 `&` 或换行分隔，一一对应。
- **统一前缀**：所有环境变量统一使用 `GDIPU_` 前缀（旧版 `GDIP_` 前缀已废弃，升级时请一并修改）。
- **自动过人机验证**：内置 Cap 盾求解逻辑，支持新协议 SHA-256 PoW 与旧协议 hashwx，报名前多线程预热一次性 `capToken` 池；开炸时每个请求先用 `capToken` 调 `issueEnrollTicket` 换取一次性 `enrollTicket`，再带 `enrollTicket` 提交报名。
- **Cap 更新监控**：`gdipu_cap_check.js` 可定时检查学校验证服务与上游 [`tiagozip/cap`](https://github.com/tiagozip/cap) 是否有变化，只在变化或异常时提醒。
- **通知**：调用青龙内置通知（兼容旧版 `$notification` 与新版 `QLAPI.systemNotify`），也可通过 `GDIPU_NOTIFY_CMD` 自定义通知命令。
- **安全默认**：支持 `GDIPU_DRY_RUN=1` 演练模式，不实际发送报名请求。

---

## 仓库文件

```text
gdipu-qinglong/
├── gdipu_activity_list.js    # 活动列表 / 报名时间查询 / 获取 wid
├── gdipu_activity_enroll.js  # 卡点抢活动报名（含自动 Cap 人机验证）
├── gdipu_cap_check.js        # Cap 更新检查（可选，不需要账号密码）
├── README.md                 # 使用说明
├── LICENSE                   # MIT License
└── .gitignore
```

> 运行 Cap 检查脚本后，会在脚本目录生成 `gdipu_cap_check_state.json`（只保存版本、哈希和时间等状态元数据），该文件已加入 `.gitignore`，不会提交到仓库。

---

## 环境要求

- **Node.js 18 或更高版本**（青龙面板自带 Node.js；本地运行请先执行 `node -v` 确认）。
- 已部署的青龙面板（[whyour/qinglong](https://github.com/whyour/qinglong)）。
- 网络可以访问学校网关 `zhxygateway.gdipu.edu.cn` 和验证服务 `verify.gdipu.edu.cn`。
- 运行 Cap 更新检查脚本还需要能访问 `api.github.com`（可选配置 `GITHUB_TOKEN` 避免匿名限流）。
- 不需要安装任何 npm 依赖。

---

## 使用流程

> 下面以「活动在 **12:30:00** 开始报名」为例，完整走一遍从部署到开抢的流程。

### 第 1 步：把脚本放到青龙面板

**方式 A：面板上传（推荐，最简单）**

1. 打开青龙面板 → 左侧「脚本管理」。
2. 在脚本根目录上传（或新建并粘贴）以下三个文件：
   - `gdipu_activity_list.js`
   - `gdipu_activity_enroll.js`
   - `gdipu_cap_check.js`（可选，用于检查 Cap 是否更新）
3. 如果放进子目录（例如 `gdipu-qinglong/`），后续任务命令要写成 `task gdipu-qinglong/gdipu_activity_enroll.js`。

**方式 B：订阅管理拉取（适合后续自动更新）**

1. 青龙面板 → 「订阅管理」→ 新建订阅：
   - 名称：`gdipu-qinglong`
   - 类型：`公开仓库` / `Public repository`
   - URL：`https://github.com/YeShenRenAnRan/gdipu-qinglong.git`
   - 分支：`main`
   - 定时规则：`0 0 * * *`（每天同步一次即可）
   - 白名单：`gdipu_`
   - 文件扩展名：`js`
2. 保存后手动运行一次订阅，脚本会出现在「脚本管理」中。

> **订阅自动添加的任务**：新版青龙的订阅默认开启「自动添加任务」，会读取脚本头部的注释自动创建以下任务：
>
> | 任务名称 | 脚本 | 默认定时规则 |
> | --- | --- | --- |
> | `核对cap` | `gdipu_cap_check.js` | `0 9 * * *`（每天 09:00） |
> | `查看活动列表` | `gdipu_activity_list.js` | `0 8 * * *`（每天 08:00） |
> | `抢活动` | `gdipu_activity_enroll.js` | `26,56 * * * *`（每小时 26 分、56 分） |
>
> 自动添加的「抢活动」命令默认没有 `now`，请在任务编辑里把命令改成 `task <脚本路径>/gdipu_activity_enroll.js now`，跳过青龙随机延迟。路径以「脚本管理」中显示的实际目录为准（不同青龙版本可能是 `gdipu-qinglong/` 或 `YeShenRenAnRan_gdipu-qinglong_main/`）。
>
> 如果订阅已经自动生成过旧任务（例如名字是 `gdipu_activity_enroll.js`、`w, name` 等），**先删除旧任务，再重新运行一次订阅**，就会按新名称和定时规则重新创建；也可以直接在定时任务里手动修改名称和定时规则。

> 不同青龙版本的订阅字段名称可能略有差异（如「分支 / Branch」「文件扩展名 / File extension」）。旧版青龙也可以在容器内执行：
> `ql repo https://github.com/YeShenRenAnRan/gdipu-qinglong.git "gdipu_" "" "" main "js"`

**方式 C：在青龙容器内直接拉取 / 复制**

```bash
# 进入青龙容器（容器名以实际为准，常见为 qinglong）
docker exec -it qinglong bash

# 新版青龙脚本目录通常为 /ql/data/scripts，旧版可能是 /ql/scripts
cd /ql/data/scripts

# 拉取仓库（会在 scripts 下生成 gdipu-qinglong 目录）
git clone https://github.com/YeShenRenAnRan/gdipu-qinglong.git
```

或者在宿主机复制：

```bash
docker cp gdipu-qinglong/. qinglong:/ql/data/scripts/gdipu-qinglong/
```

> 旧版青龙请把 `/ql/data/scripts` 换成 `/ql/scripts`，以面板「脚本管理」实际显示的路径为准；容器名用 `docker ps` 查看。

### 第 2 步：配置环境变量

打开青龙面板 → 「环境变量」→ 新建变量，至少配置以下三个：

| 变量名 | 是否必填 | 示例值 | 说明 |
| --- | --- | --- | --- |
| `GDIPU_USER` | 必填（用账号密码登录时） | `20230001` | 学号；多账号用 `&` 或换行分隔，例如 `20230001&20230002` |
| `GDIPU_PASS` | 必填（用账号密码登录时） | `your_password` | 密码；与 `GDIPU_USER` 一一对应，多账号同样用 `&` 或换行分隔 |
| `GDIPU_WID` | 必填（二选一） | `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx` | 活动 `wid`；多个活动用 `&`、`,`、`\|`、`;`、空格或换行分隔 |

说明：

- 如果暂时不知道 `GDIPU_WID`，可以先只配置 `GDIPU_USER` / `GDIPU_PASS`，再执行第 3 步查询。
- 也可以用 `GDIPU_KEYWORD`（活动名关键词，多个用 `|` 分隔）让报名脚本自动发现活动，但**推荐直接填 `GDIPU_WID`，最准确**。
- 如果不想保存密码，可以只配置 `GDIPU_TOKEN`（登录后的 JWT，约 8 小时过期；只支持单账号）。
- 密码中如果包含 `&`，请改用换行分隔，或改用 `GDIPU_TOKEN`。

### 第 3 步：查询活动，拿到 `GDIPU_WID`

**在青龙面板里运行**（推荐）：

```bash
task gdipu_activity_list.js --enroll
```

如果青龙的 `task` 命令不方便带参数，也可以直接用默认参数：

```bash
task gdipu_activity_list.js
```

或者进入容器手动执行：

```bash
docker exec -it qinglong node /ql/data/scripts/gdipu_activity_list.js --enroll
```

**本地运行**（Linux / macOS）：

```bash
export GDIPU_USER='20230001'
export GDIPU_PASS='your_password'
node gdipu_activity_list.js --enroll
```

**本地运行**（Windows PowerShell）：

```powershell
$env:GDIPU_USER='20230001'
$env:GDIPU_PASS='your_password'
node .\gdipu_activity_list.js --enroll
```

`--enroll` 会按报名开始时间输出报名时间表，示例格式如下（具体活动以实际查询结果为准）：

```text
═══ 报名时间表（按报名开始时间）═══
报名开始             报名截止             名额        状态      活动
12-24 12:30         12-24 23:30         54/56       未开始    ××××活动
12-25 09:00         12-25 18:00         12/30       未开始    ××××讲座
...
GDIPU_WID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
```

把最后一行输出的 `GDIPU_WID=...` 复制到青龙环境变量 `GDIPU_WID` 中即可（有多个活动就填多个，用 `&` 分隔）。

常用查询参数：

```bash
node gdipu_activity_list.js --enroll          # 报名时间表（最常用）
node gdipu_activity_list.js --open            # 只看此刻正在报名的活动
node gdipu_activity_list.js --upcoming=3      # 只看 3 天内要开报的
node gdipu_activity_list.js 讲座               # 按关键词过滤（活动名 + 发起单位）
node gdipu_activity_list.js --days=60         # 查未来 60 天
node gdipu_activity_list.js --json            # 输出 JSON
```

如果提示「报名时间不可用（回退接口）」，说明当前 JWT 没有拿到完整字段，请优先使用 `GDIPU_USER` + `GDIPU_PASS` 完整登录，或者使用 `--capture` 解码抓包（见[列表脚本参数](#列表脚本命令行参数)）。

### 第 4 步：演练一次（强烈建议）

首次使用前，先在青龙环境变量中增加：

```text
GDIPU_DRY_RUN=1
```

然后手动运行一次报名任务：

```bash
task gdipu_activity_enroll.js now
```

演练模式会完成：自动登录 → 服务器对时 → 拉取活动详情 → 按报名时间分波 → 打印倒计时与并发配置，**不会真正发送报名请求**。确认日志中的时间、名额、`wid` 都正确后，把 `GDIPU_DRY_RUN` 改回 `0` 或删除。

### 第 5 步：添加定时任务，正式开抢

青龙面板 → 「定时任务」→ 新建任务：

| 字段 | 填写内容 |
| --- | --- |
| 名称 | `抢活动` |
| 命令 | `task gdipu_activity_enroll.js now`（订阅自动创建的任务，在命令末尾补上 `now`；路径以脚本管理显示为准） |
| 定时规则 | `26,56 * * * *`（每小时 26 分、56 分各执行一次；也可按活动时间自定义） |

> 仓库脚本头部已经写入了青龙自动任务元数据，订阅自动创建的「抢活动」任务默认就是 `26,56 * * * *`。这个规则会在每个整点、半点的活动前 4 分钟拉起（例如 10:00 开始的活动由 09:56 的任务拉起），足够完成默认 2 分钟的 Cap 预热。若活动恰好在 `:26` 或 `:56` 开报，该规则会卡点启动、没有预热时间，建议临时加一条提前 3~5 分钟的任务。

**其他定时规则示例**（青龙使用面板时区，通常为 Asia/Shanghai）：

| 报名开始时间 | 建议定时规则（5 段：分 时 日 月 周） | 说明 |
| --- | --- | --- |
| 每天 12:30 | `25 12 * * *` | 12:25 拉起，提前 5 分钟 |
| 每天 09:00 | `55 8 * * *` | 08:55 拉起 |
| 每周一 19:30 | `25 19 * * 1` | 周一 19:25 拉起 |
| 每天 08:00 | `55 7 * * *` | 07:55 拉起 |

> **为什么要加 `now`？**
> 青龙默认的 `RandomDelay` 配置可能会让定时任务随机延迟（常见最长 300 秒），导致错过准点。在命令后加 `now` 可以跳过随机延迟、立即运行并记录日志。例如：`task gdipu_activity_enroll.js now`。
>
> 青龙也支持 6 段 cron（最前面加「秒」），例如每天 12:25:00 可写成 `0 25 12 * * *`。

**关键时间说明（默认值）**：

- 脚本会提前 `GDIPU_CAP_LEAD_MS = 120000`（2 分钟）开始预热 Cap token 池。
- 提前 `GDIPU_PRE_START_MS = 60000`（1 分钟）进入待命。
- 相对报名开始时间提前 `GDIPU_BURST_AT_MS = 100`（100 毫秒）开始发送报名请求。
- 因此**定时任务至少提前 2 分钟拉起**，推荐提前 **3~5 分钟**，给登录、对时、token 池预热留足时间。

**关于长时间等待（默认超过 15 分钟直接退出）**：每一波开始前，脚本都会检查距离该波待命点（报名开始前约 2 分钟，含 Cap 预热）还有多久：

- 如果**超过 `GDIPU_PAUSE_OVER_MS`（默认 15 分钟）**，脚本会直接退出（退出码 0），等待下一次定时任务拉起，而不是挂在后台睡眠。
- 如果**不超过 15 分钟**，脚本会在进程内等待到待命点，正常执行抢活动。
- 多波活动时，如果下一波距离当前时间超过 15 分钟，脚本会在当前波处理完后退出；请保证后面还有定时任务会再次拉起。
- 请至少安排一个定时任务在报名开始前 15 分钟内运行（推荐提前 3~5 分钟）。如果想让脚本睡眠等待到点恢复，设置 `GDIPU_PAUSE_EXIT=0`；如果想让任何等待都直接退出，设置 `GDIPU_PAUSE_OVER_MS=0`。

### 第 6 步：查看日志与结果

- 在青龙面板「定时任务」中点击对应任务的「日志」，查看本次运行结果。
- 看到 `✔ 报名成功` 或 `✔ 此前已报名` 即表示成功。
- 如果配置了青龙通知（系统设置 → 通知设置），脚本会在抢到 / 未抢到 / 脚本退出等待或暂停时发送通知。
- 没有抢到时可查看日志中的失败原因：`FULL`（名额已满）、`EARLY`（未到时间）、`CLOSED`（已截止）、`TIMEOUT`（等待 capToken 超时）、`capFail`（换票失败或人机验证未通过）等。

### 第 7 步：定期检查 Cap 是否更新（可选）

如果担心学校升级验证服务导致脚本失效，可以再建一个检查任务：

| 字段 | 填写内容 |
| --- | --- |
| 名称 | `核对cap` |
| 命令 | `task gdipu_cap_check.js` |
| 定时规则 | `0 9 * * *`（每天 09:00 检查一次，可按需调整） |

这个脚本不需要 `GDIPU_USER` / `GDIPU_PASS` / `GDIPU_WID`，只访问公开接口。默认情况下：

- 第一次运行会记录当前状态；如果一切正常且与发布基线一致，不会发送通知；
- 之后只在检测到变化、与发布基线不一致或检查异常时通知；
- 如果同目录存在 `gdipu_activity_enroll.js`，会自动实际求解一次 `capToken` 做验证（约 1 秒）；没有该文件时会跳过，不会报错。

更详细的检查项、环境变量和输出说明见 [Cap 更新检查脚本](#cap-更新检查脚本)。

---

## 完整时间线（示例）

以 12:30:00 开始报名、定时任务 12:25 拉起为例：

```text
12:25:00  任务启动，读取环境变量，自动登录，校准服务器时钟
12:28:00  进入待命并开始预热 Cap token 池（Cap 默认提前 120 秒；关闭 Cap 时按 GDIPU_PRE_START_MS 提前 60 秒）
12:28:00  刷新 JWT、预取活动详情并复核名额、预加密报名请求
12:29:59.9 开始发送报名请求（提前 100 毫秒，并发 worker：一次性 capToken 换票后报名）
12:30:00  报名开始，持续尝试直到成功 / 满员 / 截止 / 超过轰炸窗口
```

> 同一台机器上的所有账号、所有波次共用同一个 Cap token 池（token 与账号无关，约 1 token/秒/台机器）。

---

## 环境变量说明

所有变量均在青龙面板「环境变量」中配置，**不要写进脚本文件或提交到 Git**。

### 基础配置

| 变量名 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `GDIPU_USER` | 条件必填 | 无 | 学号；多账号用 `&` 或换行分隔 |
| `GDIPU_PASS` | 条件必填 | 无 | 密码；与 `GDIPU_USER` 一一对应，分隔符同上 |
| `GDIPU_TOKEN` | 可选 | 无 | 直接填登录后的 JWT（约 8 小时过期；单账号） |
| `GDIPU_WID` | 二选一 | 无 | 活动 `wid`；多个用 `&` `,` `\|` `;` 空格或换行分隔 |
| `GDIPU_KEYWORD` | 二选一 | 无 | 未填 `GDIPU_WID` 时用于自动发现活动；多个关键词用 `\|` 分隔 |
| `GDIPU_DEVICE` | 可选 | 随机生成 | 设备号；不填则每次运行随机生成 |
| `GDIPU_TZ` | 可选 | `+08:00` | 服务器时区偏移 |
| `GDIPU_DRY_RUN` | 可选 | `0` | `1` = 演练模式，只对时/分波/倒计时，不实际发送报名 |
| `GDIPU_NOTIFY_CMD` | 可选 | 无 | 自定义通知命令，例如 `notify`；脚本会执行 `命令 "标题" "内容"` |

### 调度与并发

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `GDIPU_PRE_START_MS` | `60000` | 提前多少毫秒进入待命（刷新 token、预加密请求） |
| `GDIPU_BURST_AT_MS` | `100` | 相对报名开始提前多少毫秒开始发送请求 |
| `GDIPU_CONCURRENCY` | `5` | 单个活动的并发 worker 数 |
| `GDIPU_RATE_MS` | `30` | 每个 worker 每次请求后的间隔毫秒数；`0` = 不限速 |
| `GDIPU_GLOBAL_QPS` | `0` | 全账号、全活动合计 QPS 上限；`0` = 不限 |
| `GDIPU_MAX_REQUESTS` | `3000` | 单个活动最多发送多少次请求 |
| `GDIPU_BURST_WINDOW_MS` | `30000` | 单个活动轰炸时长上限（毫秒） |
| `GDIPU_DISCOVER_MS` | `3000` | 自动发现模式下列表轮询间隔（毫秒） |
| `GDIPU_MIN_LEFT` | `1` | 剩余名额低于此值时不抢 |
| `GDIPU_MULTI` | `first` | `first` = 抢到任一活动即停；`all` = 每个活动都抢 |
| `GDIPU_SAME_TIME_MS` | `1500` | 报名开始时间相差多少毫秒以内视为「同一波并发抢」 |
| `GDIPU_PAUSE_OVER_MS` | `900000` | 距下一波待命点超过多少毫秒则退出/暂停（默认 15 分钟） |
| `GDIPU_PAUSE_EXIT` | `1` | `1` = 直接退出进程，等待下一次定时任务拉起（默认）；`0` = 睡眠等待到点恢复 |
| `GDIPU_RECHECK` | `1` | `1` = 开炸前复核活动详情（时间 / 名额）；`0` = 不复核 |

### 人机验证（Cap 盾）

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `GDIPU_CAP` | `1` | `1` = 自动过人机验证；`0` = 关闭（旧流程，仅调试用；当前报名接口需要换票，关闭后会返回「请先完成人机验证」） |
| `GDIPU_CAP_LEAD_MS` | `120000` | 报名开始前多少毫秒开始预热 token 池 |
| `GDIPU_CAP_POOL_MAX` | `120` | 预生成 token 池上限 |
| `GDIPU_CAP_WORKERS` | `min(12, CPU核数)` | 求解线程数 |
| `GDIPU_CAP_SPLIT` | `1` | 每个挑战拆分线程数（新协议默认自动按求解线程数拆分） |
| `GDIPU_CAP_CONCURRENCY` | `floor(workers/4)` | 同时进行的 token 签发流水线数 |
| `GDIPU_CAP_ENDPOINT` | `https://verify.gdipu.edu.cn/83f715a1c3/` | 验证服务地址（学校更换地址时修改） |

---

## Cap 更新检查脚本

`gdipu_cap_check.js` 用来判断「学校 Cap 有没有更新、当前报名脚本还能不能用」。它不参与抢活动，也不需要学号、密码或 JWT，可以单独定时运行。

### 检查内容

| 检查项 | 说明 |
| --- | --- |
| 学校 challenge 接口 | 请求 `GDIPU_CAP_ENDPOINT + challenge`，检查返回结构（`c / s / d`）、`behavior` 开关、JWT 字段、行为策略 `bh` 和站点 key `sk` |
| 学校静态资源 | 下载 `/assets/widget.js`、`/assets/cap_wasm_bg.wasm`、`/assets/hashwx.wasm`，计算大小与 SHA-256 |
| 脚本内嵌 wasm | 如果同目录有 `gdipu_activity_enroll.js`，对比脚本内嵌的 `cap_wasm_bg.wasm` / `hashwx.wasm` 与学校当前资源是否一致 |
| Cap 求解测试 | 默认 `auto`：同目录有可求解的报名脚本时，实际用 1 个 worker 求解并兑换 1 个 `capToken`，验证当前协议仍可用 |
| 上游版本 | 查询 [`tiagozip/cap`](https://github.com/tiagozip/cap) 的最新 releases（`capd` / `widget` / `capjs-core` / `gate`）与最新 commit |
| 变化对比 | 与脚本内置的发布基线、上次检查的状态文件对比，列出发生变化的检查项 |

> **学校版本和上游版本不一致是正常的。** 例如学校当前仍是 `widget 0.1.66`，而上游最新是 `0.1.70`（`capd 4.2.0`），这表示学校还没升级，并不代表你的脚本需要立刻修改。脚本是否还能用，以「求解测试」结果为准。

### 环境变量

以下变量均为可选，不配置也能直接运行：

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `GDIPU_CAP_ENDPOINT` | `https://verify.gdipu.edu.cn/83f715a1c3/` | 学校 Cap 地址；与报名脚本共用 |
| `GDIPU_CAP_ASSETS_BASE` | Endpoint 同源的 `/assets/` | 静态资源目录；学校更换资源路径时修改 |
| `GDIPU_CAP_CHECK_SOLVE` | `auto` | `auto` = 有报名脚本就实际求解一次；`1` = 强制求解（缺少报名脚本会报错）；`0` = 跳过求解测试 |
| `GDIPU_CAP_CHECK_NOTIFY` | `change` | `change` = 发现变化 / 基线不一致 / 异常时通知（首次运行与基线一致时不通知）；`always` = 每次运行都通知；`off` = 不通知 |
| `GDIPU_CAP_CHECK_STATE` | 脚本目录 `gdipu_cap_check_state.json` | 状态文件路径；设为 `off` 可关闭状态记录（此时每次都会按首次运行处理） |
| `GDIPU_CAP_CHECK_TIMEOUT` | `15000` | 单次 HTTP 请求超时（毫秒） |
| `GDIPU_CAP_UPSTREAM` | `1` | `1` = 检查上游 GitHub releases / commit；`0` = 跳过上游检查 |
| `GDIPU_CAP_UPSTREAM_REPO` | `tiagozip/cap` | 上游仓库；一般无需修改 |
| `GITHUB_TOKEN` | 无 | 可选，GitHub 公开仓库只读 token 即可；不填时匿名调用 API 有每小时 60 次的限制 |
| `GDIPU_NOTIFY_CMD` | 无 | 自定义通知命令；与报名脚本共用，例如 `notify` |

### 输出示例

```text
═══ 广轻 Cap 更新检查 · 2026/12/26 15:18:24 ═══
脚本版本 1.0.0 | 发布基线 2026-12-26 | 检查地址 https://verify.gdipu.edu.cn/83f715a1c3/

【学校 Cap】
  challenge: 200 OK | {c:80,s:32,d:4} | behavior=true | instrumentation 35968 字符
  JWT: keys=bh,c,d,ei,exp,iat,n,s,sk | bh={"b":1,"s":0,"r":1,"th":0.75,"ag":0,"va":0} | sk=83f715a1c3
  widget.js: 57588 B | sha256 897e168a9df0… | 基线一致 | 基线版本 0.1.66
  cap_wasm_bg.wasm: 22608 B | sha256 e4f3c00246a7… | 基线一致 | 基线版本 0.0.8 | 脚本内嵌一致
  hashwx.wasm: 12541 B | sha256 b1a0dbb3ef44… | 基线一致 | 脚本内嵌一致
  求解测试: 通过 | 629 ms | token 58 字符 | stats made=1 failed=0 used=1

【上游】tiagozip/cap
  capd: 4.1.5 (2026-12-20) | 基线一致
  widget: 0.1.69 (2026-12-18) | 基线一致
  capjs-core: 0.1.26 (2026-12-18) | 基线一致
  gate: 0.1.1 (2026-12-22) | 基线一致
  最新 commit: d8bb2c9 (2026-12-22) fix(gate): stop crashes and policy bypasses, release 0.1.1 | 基线一致

【结果】
  检查执行：正常
  与上次检查相比：首次检查，已记录当前状态
  与发布基线相比：一致
  通知：无变化 / 无异常

结论：未发现更新，当前 Cap 状态与基线 / 上次检查一致。
```

> 上面是默认 `change` 模式下首次运行的示例：状态已记录，但因为没有变化或异常，所以不发送通知。如果设置 `GDIPU_CAP_CHECK_NOTIFY=always` 会每次都发送；设置为 `off` 时通知行显示「通知已关闭」。

### 退出码与通知

- **退出码 `0`**：检查流程正常执行（即使发现版本变化或基线不一致，也仍然返回 `0`）。
- **退出码 `1`**：检查过程发生异常（例如网络请求失败、challenge 接口返回非 200、资源下载失败、求解测试失败等）。
- 通知走青龙内置通知渠道（与报名脚本相同），也可以设置 `GDIPU_NOTIFY_CMD`；默认 `change` 模式下首次运行且基线一致时不通知，之后只在变化或异常时通知。
- 状态文件只记录版本号、哈希、时间等元数据，**不包含学号、密码、JWT**；默认已被 `.gitignore` 忽略。
- 如果脚本目录不可写（少数青龙部署方式），请把 `GDIPU_CAP_CHECK_STATE` 指到可写路径，或设为 `off`。

### 发现更新时怎么办

1. 先看「求解测试」是否仍然通过；通过说明当前报名脚本大概率还能用。
2. 如果只是上游版本变化，而学校资源 / challenge 未变，通常不需要修改脚本，等仓库更新即可。
3. 如果学校 challenge 结构、`behavior`、静态资源或 `bh` 变化，且求解测试失败，请先确认 `GDIPU_CAP_ENDPOINT` 是否仍正确，再关注仓库更新或在 GitHub 提 Issue。
4. 检查频率不需要太高，每天一次或每周一次即可；频繁运行会增加学校验证服务请求次数。

---

## 列表脚本命令行参数

`gdipu_activity_list.js` 支持以下参数：

| 参数 | 说明 |
| --- | --- |
| 无参数 | 列出未来 30 天所有活动，并带报名开始/结束时间 |
| `<关键词>` | 按活动名 / 发起单位关键词过滤 |
| `--enroll` | 报名时间单独成表（最常用） |
| `--open` | 只看此刻正在报名的活动 |
| `--upcoming=N` | 只看 N 天内要开始报名的活动 |
| `--from=YYYY-MM-DD --to=YYYY-MM-DD` | 自定义活动日期范围 |
| `--days=60` | 从今天起查询多少天（默认 30） |
| `--sort=start\|enroll\|end\|name` | 排序方式（默认按活动开始时间） |
| `--json` | 输出 JSON |
| `--capture=<文件>` | 离线解码抓包 / 导出的响应文件，提取报名时间 |
| `--stale` | 兼容模式：直接使用旧接口 |
| `--debug` | 打印接口原始字段与请求 body（排查用） |
| `--limit=200` | 最多显示多少条（默认 100） |

**账号来源优先级**：`GDIPU_TOKEN` → `GDIPU_USER` + `GDIPU_PASS` 自动登录 → 同目录 `token.txt`。

**离线解码抓包**：

```bash
node gdipu_activity_list.js --capture="<抓包或响应文件>" --enroll
```

支持 `request.txt` 抓包、`decrypted_response.json`、纯 hex 密文行等格式；抓包文件中出现的 JWT 会自动用于派生 SM4 密钥。**抓包文件可能包含个人 JWT，请勿上传到 GitHub 或公开分享。**

---

## 通知配置

- **青龙内置通知**：在青龙面板「系统设置 → 通知设置」中配置任一通知渠道（Server酱、Telegram、钉钉、企业微信、飞书、PushPlus 等）。脚本会自动调用青龙内置通知接口。
- **自定义通知命令**：如果使用自己的通知脚本，可设置环境变量 `GDIPU_NOTIFY_CMD`（例如 `notify`），脚本会执行：

  ```bash
  notify "标题" "内容"
  ```

- 触发时机：报名成功、未抢到汇总、脚本退出等待 / 暂停提醒；以及运行 `gdipu_cap_check.js` 时首次检查、发现变化或检查异常。
- 通知失败不会影响抢活动主流程。

---

## 常见问题

### 1. 提示「请配置 GDIPU_WID 或 GDIPU_KEYWORD」

报名脚本需要知道抢哪个活动。先运行 `task gdipu_activity_list.js --enroll` 拿到 `wid`，再填入 `GDIPU_WID`；或者配置 `GDIPU_KEYWORD`。

### 2. 登录失败 / 提示账号密码数量不一致

- `GDIPU_USER` 和 `GDIPU_PASS` 的账号数量必须一致，都用 `&` 或换行分隔。
- 密码中如果包含 `&`，请改用换行分隔，或使用 `GDIPU_TOKEN`。
- 检查学号、密码是否正确，以及能否在校园网/外网正常登录智慧校园。

### 3. 提示「报名时间不可用（回退接口）」

列表脚本的接口 A 对 JWT 鉴权较严，偶尔会返回 `1001 没有登录`。请使用 `GDIPU_USER` + `GDIPU_PASS` 走完整登录，或使用 `--capture=<抓包文件>` 离线解码。

### 4. Cap 人机验证相关

- 默认 `GDIPU_CAP=1` 自动开启，**不需要手动填任何验证码**。
- 当前报名流程是「换票」：先用一次性 `capToken` 调 `issueEnrollTicket` 换取一次性 `enrollTicket`，再带 `enrollTicket` 调 `addActivityEnrollApply`。旧版脚本把 `capToken` 直接放在报名请求里，会收到「请先完成人机验证」，请更新到最新版脚本。
- 必须提前至少 `GDIPU_CAP_LEAD_MS`（默认 2 分钟）启动任务，推荐提前 3~5 分钟。
- 日志提示「等待 capToken 超时」：说明 token 池还没预热够，或机器 CPU 不足。可以适当增大 `GDIPU_CAP_WORKERS`、提前启动时间，或降低并发 `GDIPU_CONCURRENCY`。
- 日志提示「换取报名票据失败」或仍提示「请先完成人机验证」：先运行 `gdipu_cap_check.js` 确认求解测试通过；如果求解测试正常但换票仍失败，可能是学校升级了报名换票接口，需要按最新 H5 流程更新脚本。
- 如果学校更换了验证服务地址，请更新 `GDIPU_CAP_ENDPOINT`。
- 只有在确认接口不需要验证或排查问题时才设置 `GDIPU_CAP=0`。

### 5. 定时任务没有按点执行

- 检查定时规则是否使用面板时区（Asia/Shanghai）。
- 在命令后加 `now`，跳过青龙的随机延迟：`task gdipu_activity_enroll.js now`。
- 确认任务已启用，且脚本路径与任务命令一致（子目录要带相对路径）。
- 检查青龙日志中是否提示找不到脚本或 Node.js 版本过低。

### 6. 为什么提前很久启动后一直没动静？

- 默认距下一波待命点超过 15 分钟时，脚本会直接退出（退出码 0），交给下一次定时任务拉起，不会一直挂在后台。
- 距待命点不超过 15 分钟时，脚本会在进程内等待，日志中会打印「待命中」。
- 多波活动时，如果下一波超过 15 分钟，当前波结束后脚本也会退出；请安排后续定时任务再次拉起。
- 想恢复睡眠等待：设置 `GDIPU_PAUSE_EXIT=0`；想调整阈值：设置 `GDIPU_PAUSE_OVER_MS`（例如 `1800000` 表示 30 分钟）。

### 7. 多账号 / 多活动怎么配？

- 多账号：`GDIPU_USER=学号1&学号2`，`GDIPU_PASS=密码1&密码2`（数量一致）。
- 多活动：`GDIPU_WID=wid1&wid2`；同一时间开始的活动会并发抢，不同时间按波次依次处理。
- 多账号时每个账号会独立执行发现 / 报名流程，共享同一个 Cap token 池。
- `GDIPU_TOKEN` 只支持单账号，多账号请用账号密码登录。

### 8. 想降低请求频率 / 更稳妥一点？

适当调整：

```text
GDIPU_CONCURRENCY=2
GDIPU_RATE_MS=100
GDIPU_GLOBAL_QPS=5
GDIPU_MAX_REQUESTS=300
GDIPU_BURST_WINDOW_MS=15000
```

先用 `GDIPU_DRY_RUN=1` 演练确认，再正式运行。

### 9. 如何更新脚本？

- 手动上传方式：重新下载仓库最新脚本，覆盖青龙「脚本管理」中的旧文件。
- 订阅方式：在「订阅管理」中运行一次订阅即可拉取最新版本。
- 更新后建议先 `GDIPU_DRY_RUN=1` 演练一次。

### 10. `gdipu_cap_check.js` 提示「发现更新」怎么办？

先看「求解测试」结果：

- **求解测试通过**：说明当前报名脚本仍能完成 Cap 验证，可以先继续使用；上游版本变化只是参考信息。
- **求解测试失败**：说明学校验证流程可能已不兼容，先检查 `GDIPU_CAP_ENDPOINT` 是否正确，再等待仓库更新或在 GitHub 提 Issue。

### 11. 检查脚本的「求解测试」显示跳过？

- 默认 `GDIPU_CAP_CHECK_SOLVE=auto`：只有同目录存在 `gdipu_activity_enroll.js` 且能加载其 Cap 求解函数时才会测试；没有报名脚本时会显示「跳过」，属于正常情况。
- 想关闭求解测试可设置 `GDIPU_CAP_CHECK_SOLVE=0`。
- 如果设置了 `GDIPU_CAP_CHECK_SOLVE=1` 但没有报名脚本，检查脚本会报错并返回退出码 `1`。

---

## 安全与隐私

- 脚本只直连学校网关和验证服务，不会把学号、密码、JWT 上传到任何第三方服务器。
- 凭据只保存在青龙环境变量或本地 `token.txt` 中；`.gitignore` 已忽略 `token.txt`、`.env`、日志、抓包文件和 Cap 检查状态文件。
- `gdipu_cap_check.js` 只读取公开验证接口与 GitHub 公开 API，不需要账号密码；其状态文件只保存版本、哈希、时间等元数据，不包含学号、密码或 JWT。
- **请勿**将 `token.txt`、抓包文件、环境变量截图、含 JWT 的日志提交到 GitHub 或公开分享。
- 开源仓库中不包含任何个人账号、密码或 JWT。

---

## 免责声明

1. 本项目仅供学习、交流与自动化技术研究使用，**禁止用于商业用途或任何违反学校规定、法律法规的用途**。
2. 本项目与广东轻工职业技术大学及任何学校官方部门无关，未获得学校授权或认可。
3. 使用本脚本前请自行确认符合学校网络使用规定和活动报名规则；请合理设置并发与请求频率，避免对学校服务器造成影响。
4. 因使用、修改或分发本脚本产生的一切后果（包括但不限于报名失败、账号受限、数据丢失等）由使用者自行承担，作者不承担任何责任。
5. 学校接口、验证机制或活动规则可能随时更新，脚本可能失效，欢迎通过 Issue / PR 反馈。
6. 使用本项目即视为已阅读并同意本声明。

---

## License

[MIT](LICENSE) © 2026 YeShenRenAnRan
