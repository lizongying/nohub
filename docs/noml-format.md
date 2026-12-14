# nohub noml 格式规范

本文件定义 nohub 使用的 noml 格式。目标是：**用户提交一个 GitHub repo，nohub 自动同步该 repo 的 `workspace.noml` 与 `package.noml`，按仓库版本留存清单快照**。源码仍留在各自独立 repo，nohub 只保存清单快照；面向用户的搜索/预览/文档入口由 `no` CLI 读取站点根级 `index.noml`（与 gh-pages 搜索页首屏同一份数据）提供，nohub 自身只做同步。

noml 不是新造格式，它复用 Nolang 工具链（`no`）的配置格式：`package.noml` / `workspace.noml` 本身就被 `no build` / `no run` 消费。nohub 与 `no` 读同一份文件，因此社区仓库不需要为 nohub 维护额外清单。

---

## 定位：规范 + 参考实现，多实例

nohub 不是唯一的官方单点，而是**一套 registry 规范 + 一个参考实现**。本文件定义规范：三类 noml 文件、同步与索引流程，以及索引如何被客户端消费。任何实现只要遵守这套规范，就能对外提供 nohub 兼容的 registry。

- **公共实例**：参考实现部署在 `lizongying/nohub`，是默认的公共源。
- **自建实例**：任何人随时可以 clone 参考实现、指向自己 `repos` 分支中的种子目录部署私有实例，目录结构与公共实例完全一致。
- **实例隔离**：权限、审核、包可见性由每个实例自己管控；实例之间不互相同步作者记录或索引，也不共享用户与权限。A 实例的私有包不会出现在 B 实例。
- **多源客户端**：`no` 客户端维护一个源列表，每个源指向一个 nohub 实例；搜索与安装时叠加所有源。包引用沿用 `<pkg>@<host>/<owner>/<repo>`，结果带来源实例，客户端按源优先级或显式指定解析。

规范约束的是**结构与协议**，不是部署位置：同一个 `repos/<host>/<owner>.noml` 既存在于公共实例的 `repos` 分支，也可以存在于某个私有实例的 `repos` 分支，两者互不相干。

---

## 1. 三类文件与职责

| 文件 | 位置 | 谁写 | 谁读 | 作用 |
| --- | --- | --- | --- | --- |
| `workspace.noml` | 仓库根目录 | 社区仓库 | `no`、nohub | 登记仓库内有哪些包、各在哪个路径 |
| `package.noml` | 每个包目录 | 社区仓库 | `no`、nohub | 单个包的元数据与编译选项 |
| `repos/<host>/<owner>.noml` | nohub 的 `repos` 孤儿分支（main 不跟踪 `repos/`） | 作者本人（GitHub 登录校验） | nohub 同步任务 | 记录该作者名下「同步哪些 repo、哪个分支、什么节奏」 |

`workspace.noml` 与 `package.noml` 是**社区仓库自持**的，随源码一起版本化；`repos/<host>/<owner>.noml` 是 **nohub 侧**的作者收录记录，存放在该 nohub 实例仓库的 `repos` 分支上（不放在社区仓库，也不在 main），且只有作者本人能创建、修改、删除。每个实例只维护自己的 `repos` 分支，不同实例的同名文件互不相干。

nohub 的同步只读前两者，作者记录负责驱动同步。同步产出分两类：写进包索引的元数据，以及按仓库版本留存的清单快照（见 6.8）。

---

## 2. noml 语法（复用 `no`）

noml 是 Nolang 字面量语法，不是 JSON、也不是 TOML。规则如下：

- 顶层是对象，`{` 与 `}` 各独占一行，成员一行一个，**换行即分隔，不用逗号**。
- 键：默认裸标识符，规则同 Nolang 变量名——下划线或小写字母开头，后续可含小写字母、数字、中划线、下划线；不能以数字开头。不符合规则的键写成单引号字符串键。
- 值：单引号字符串（`\` 转义 `\' \\ \n \t \r`）、`true` / `false`、`nil`、裸数字（整数/小数/指数）、对象 `{…}`、数组 `[…]`。
- 空值是 `nil` 而**不是** `null`：noml 本质是 Nolang 字面量，Nolang 没有 `null`，写 `null` 会被拒绝。
- 数组：元素用逗号分隔，支持尾随逗号；`[`、元素、`,`、`]` 都可跨行。
- 注释：`;` 到行尾（字符串内的 `;` 除外）；多行注释放在一对独立成行的 `;;` 之间。
- 成员注解：`#{key = value, …}`，只能独立成行写在成员上方，或写在成员同一行的尾随位置。
- 解析产出：`map[string]any` / `[]any` / `string` / `float64` / `bool` / `nil`。

一份最小对象长这样：

```noml
{
  name: 'demo'
  version: 'v0.1.0'
  tags: ['a', 'b',]
  compiler: {
    version: 'v0.4.19'
  }
}
```

示例文件见 `examples/workspace.noml`、`examples/package.noml`、`examples/repos/github.com/lizongying.noml`、`examples/latest.noml`，均通过 `no fmt` 校验。

---

## 3. workspace.noml

工作区清单，位于仓库根目录。它是**包短名 → 仓库相对路径**的纯字符串映射，值指向含 `package.noml` 的目录。

```noml
{
  glossary: '/glossary'
  noui: '/noui'
  test1: '/example/test1'
}
```

字段约定：

| 项 | 约定 |
| --- | --- |
| 键 | 包短名，必须与目标目录内 `package.noml` 的 `name` 一致 |
| 值 | 仓库相对路径，以 `/` 开头，指向含 `package.noml` 的目录 |
| 值类型 | 必须是字符串 |

**为什么不能有元数据键**：`no build` 通过 `LoadWorkspaceFile` 读取本文件，要求每个值都是字符串，遇到对象值会直接报错。因此工作区级元数据（仓库名、描述、主页等）不放在这里，而是由作者记录 `repos/<host>/<owner>.noml` 承载；包级元数据由各自的 `package.noml` 承载。

一个仓库如果只有一个包，也可以不写 `workspace.noml`，直接在根目录放 `package.noml`；nohub 对这种「单包仓库」有回退处理（见第 6 节）。

---

## 4. package.noml

包清单，位于每个包目录。它同时被 `no` 与 nohub 读取：`no` 用它的编译相关字段，nohub 用它的元数据字段。nohub 的扩展字段以「未知键」形式存在——`no` 的 `DecodeInto` 会跳过未知键，因此扩展对 `no` 完全透明。

```noml
{
  name: 'glossary'
  version: 'v0.1.0'
  description: 'Nolang 词条化知识库…'
  keywords: ['nolang', 'glossary', 'mcp', 'knowledge-base']
  author: 'lizongying'
  email: 'lizongying@msn.com'
  organization: ''
  repository: 'https://github.com/lizongying/nolang'
  homepage: ''
  license: 'Apache-2.0'
  dependencies: []
  dev-dependencies: []

  ; ── nohub 扩展（no 忽略）──
  category: 'knowledge-base'
  docs: ''
  readme: '/README.md'
  tag_pattern: 'v{version}'
  publish: true

  ; ── no 编译选项 ──
  compiler: {
    version: 'v0.4.19'
    link-libs: []
    anonymous-fn-type: false
  }
  output: './dist'
  ignore: ['dist']
}
```

### 4.1 通用字段（与 `no` 一致）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `name` | str | 包名，实例内唯一标识 |
| `version` | str | 缺省取仓库版本 | 当前收录版本；**可缺省**，缺省时回落到同步解析出的仓库版本（见第 7 节） |
| `description` | str | 一句话描述，用于搜索与预览 |
| `keywords` | []str | 关键词，用于搜索 |
| `author` / `email` / `organization` | str | 作者信息 |
| `repository` | str | 源码仓库地址 |
| `homepage` | str | 主页 |
| `license` | str | SPDX 许可证标识 |
| `main` | str | 入口文件（`no` 用） |
| `dependencies` / `dev-dependencies` | []str | 依赖，元素形如 `'key:version'`、`'key'`、`'/local/path'`、`'key@github.com/owner/repo'` |
| `ignore` | []str | 忽略模式 |
| `alias` / `mirrors` | map / []str | 别名与下载镜像 |
| `compiler` | obj | 编译选项：`version`、`link-libs`、`anonymous-fn-type` |
| `output` | str | 输出目录 |

### 4.2 nohub 扩展字段（`no` 忽略）

| 字段 | 类型 | 缺省 | 说明 |
| --- | --- | --- | --- |
| `category` | str | 由 workspace 路径推断 | 分类，用于搜索筛选与频道归类 |
| `docs` | str | `homepage` → `repository` | 文档入口 URL；留空则按回退链取值 |
| `readme` | str | `/README.md` | 仓库相对路径，预览时展示 |
| `tag_prefix` | str | `''` | tag 前缀，详见第 7 节 |
| `tag_pattern` | str | 用 `version` 作 tag | tag 模板，`{version}` 占位 |
| `publish` | bool | `true` | 是否对外可见；`false` 的包不同步、不写入快照与索引，搜索页也不展示（记入 skipped） |

依赖元素沿用 `no` 的 `SplitDepSpec` 规则：以最后一段路径之后的最右侧 `:` 切分 key 与 version；version 可省略（默认 `*`）；支持 `nogit:v0.1.33@github.com/o/r` 内嵌版本形式。

---

## 5. repos/<host>/<owner>.noml（作者收录记录）

每个作者（GitHub 用户或组织）对应一份文件，**路径即身份**：`repos/github.com/lizongying.noml`。文件内容是该作者名下仓库的 **noml 数组**，元素是仓库短名。同步任务按它驱动。它不放在社区仓库里，而是集中在 nohub 的 `repos` 孤儿分支；改动通过向 `repos` 分支开 PR 完成，PR 目标分支不是 main。

```noml
[
  'nolang',
  'notools',
]
```

元素 `<name>` 对应仓库 `https://<host>/<owner>/<name>`。全部用缺省配置时，数组就是一份仓库名单，例如上面这份表示同步 `github.com/lizongying/nolang` 与 `github.com/lizongying/notools`。

缺省配置：

| 项 | 缺省 |
| --- | --- |
| `branch` | 仓库默认分支 |
| `workspace` | `/workspace.noml` |
| `sync` | `daily`（时区 `Asia/Shanghai`） |
| `status` | `active` |

需要给单个仓库覆盖配置时，把该元素写成对象，未写的字段仍取缺省：

```noml
[
  'nolang',
  {
    name: 'notools'
    branch: 'dev'
    workspace: '/noml/workspace.noml'
    sync: {
      schedule: 'daily'
      timezone: 'Asia/Shanghai'
    }
  },
]
```

对象字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | str | 是 | 仓库短名，与路径 `<owner>/<name>` 一致 |
| `branch` | str | 否 | 同步分支或 tag，缺省取仓库默认分支 |
| `workspace` | str | 否 | 工作区清单的仓库相对路径，缺省 `/workspace.noml` |
| `status` | str | 否 | `active` / `paused`，缺省 `active` |
| `sync` | obj | 否 | `schedule` 与 `timezone`，缺省 `daily` / `Asia/Shanghai` |

作者文件只声明「同步哪些仓库、怎么同步」，是**作者可写**的（通过向 `repos` 分支开 PR）；同步状态（`last-sync-at`、`last-sync-status`、`last-sync-error`）与包索引由 nohub 内部维护，不回写作者文件，也不写回 `repos` 分支，作者也无权修改。只有作者本人能创建、修改、删除这份文件，规则见第 6 节。

---

## 6. 提交、作者授权与每日同步

```mermaid
flowchart LR
    U[开发者登录 GitHub] --> V{登录账号 == 路径 owner?}
    V -->|否| X[拒绝]
    V -->|是| C[写入作者记录]
    C --> P{仓库 push 权限?}
    P -->|否| X
    P -->|是| A[准入审核]
    A -->|通过| S[(作者记录)]
    A -->|驳回| U
    S --> D[GitHub Actions\n即时 + 每日]
    D --> W[拉取 workspace.noml]
    W -->|不存在| P2[回退根 package.noml]
    W -->|存在| L[逐个拉取 package.noml]
    P2 --> Q[校验 + tag 解析]
    L --> Q
    Q --> SN[(版本快照\nworkspaces/ packages/)]
    SN --> I[(包索引)]
    I --> E[搜索 / 预览 / 文档入口]
```

### 6.1 作者身份校验

nohub 通过 GitHub 登录确定开发者身份，路径 `repos/<host>/<owner>.noml` 中的 `<owner>` 就是作者标识。在参考实现里，作者基于最新 `repos` 分支新建分支并开 PR（base 选 `repos`），校验器读取 PR 作者 login 与目标文件。校验链如下：

1. 开发者用 GitHub 账号提交 PR（或用 GitHub App / OAuth 登录），nohub 取得 GitHub login。
2. 目标路径的 `<owner>` 与登录 login 完全相等，否则拒绝写入。大小写不敏感，但归一化后必须一致。
3. 对数组里每个仓库，调 GitHub API 确认它存在且登录账号有 push 权限（`permissions.push` 为 true，或账号是该 org 的 owner），防止作者把他人仓库挂到自己名下。
4. 可选加强：校验仓库 `package.noml` 的 `author` 或 `repository` 字段与登录账号一致。

`<owner>` 既可以是 GitHub 用户，也可以是组织。组织场景下，登录账号需是组织成员且对目标仓库有 push 权限。

### 6.2 CRUD 规则

| 操作 | 规则 |
| --- | --- |
| 创建 | 登录 login == `<owner>`，且该文件尚不存在 |
| 修改 | 登录 login == `<owner>` |
| 删除 | 登录 login == `<owner>` |
| 读取 | 公开，无需登录 |

所有写操作都以向 `repos` 分支开 PR 的方式进行。只有作者本人能创建、修改、删除自己的收录记录。他人即使提交 PR，也会在合并前被同一套校验拦下。作者的判断只看 GitHub 身份，不看邮箱或 `package.noml` 里的 `author` 字段——后者可被随意填写，不能作为授权依据。

每次创建、修改、删除成功后，nohub 会**立即触发一次同步**（见 6.4），不必等每日任务。

### 6.3 实现方式

两种可选，可叠加：

- **GitHub App**：nohub 作为 GitHub App 安装到作者仓库，用 installation token 调 GitHub API 校验权限并直接写文件。权限模型清晰，推荐。
- **OAuth + PR**：作者登录后，nohub 把改动开成 **base 为 `repos` 分支**的 PR，由作者本人 review 并 merge；合并前由 main 上的 `pull_request_target` 校验器再校验一次身份。实现简单，但首次接入需要作者安装 App 或授权。

无论哪种方式，每次变更都要记录审计信息：actor（GitHub login）、时间、变更 diff。仓库转移或账号改名时，需作者重新认证并迁移记录路径。

### 6.4 同步触发与执行（GitHub Actions）

同步程序是 **Nolang 实现**（`sync/main.no` 入口、`sync/core.no` 逻辑），由 nohub 仓库里的 **GitHub Actions 工作流**执行，不需要常驻服务：先经 `build-nolang` 从当前源码构建 linux/amd64 二进制，再运行同步；编译器版本与 AST 依赖见 `sync/package.noml`。作者记录落在 `repos` 分支上，工作流感知到改动后自动跑同步并回写快照。实现统一在 main 的 `.github/workflows/sync.yml`，`repos` 分支上只有一个薄封装把 push 转调过来；无论哪种触发，都先从 `repos` 分支取种子到工作区 `repos/` 再同步。

四个触发源：

- **即时同步**：`repos` 分支上的薄封装监听 `push` 且 `paths: repos/**`，调用 main 的 `sync.yml`。作者每次创建 / 修改 / 删除作者记录并合并后自动触发，对受影响的仓库执行一次增量同步。创建、修改触发拉取与写入，删除触发清理（见 6.8）。
- **每日同步**：工作流的 `schedule` cron（缺省每日一次，时区 `Asia/Shanghai`）兜底，用于发现上游新增 tag、修复失败。同步按版本增量：`state/sync.noml` 已记录的版本直接跳过，只抓新增 tag；没有新版本时不写文件也不刷新同步时间，因此不产生空提交。上次同步失败时最新版本会重试。
- **手动 / API**：`workflow_dispatch` 或 `workflow_call` 触发，可只同步指定仓库或强制全量重抓。
- **main 源码变更**：`push` 到 main 且改动 `web/` 或 `sync/` 时重新同步并部署页面。

参考工作流 `.github/workflows/sync.yml`（示意，实际以仓库文件为准）：

```yaml
name: sync
on:
  workflow_call:
    inputs:
      repo: { description: '只同步 host/owner/repo，留空则全量', required: false, type: string }
      force: { description: '忽略增量状态，重新抓取全部版本', required: false, type: boolean, default: false }
  schedule:
    - cron: '0 0 * * *'          # 每日 00:00 UTC = Asia/Shanghai 08:00
  workflow_dispatch:
    inputs:
      repo:
        description: '只同步 host/owner/repo，留空则全量'
        required: false
      force:
        description: '忽略增量状态，重新抓取全部版本'
        type: boolean
        required: false
        default: false
  push:
    branches: [main]
    paths: ['web/index.html', 'sync/core.no']

permissions:
  contents: write

jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          ref: main
      - name: 从 repos 分支取种子
        run: |
          git fetch --depth 1 origin +refs/heads/repos:refs/remotes/origin/repos
          git archive origin/repos repos | tar -x
      - name: 构建 Nolang 版 sync
        uses: lizongying/nolang/.github/actions/build-nolang@main
        with:
          version: 'v0.4.68'
          entry: sync
          name: sync
          targets: linux/amd64
          cc: zig
          output-dir: dist
      - name: 同步清单
        env:
          FORCE: ${{ inputs.force && '--force' || '' }}
        run: ./dist/sync-linux-amd64 sync ${{ inputs.repo }} --strict $FORCE
      - name: 重建索引
        run: ./dist/sync-linux-amd64 build-index
      - name: 回写快照
        run: |
          git add workspaces packages latest.noml state web/data.js web/index.noml web/noml.js
          git diff --cached --quiet && exit 0
          git -c user.name='nohub-bot' \
              -c user.email='nohub-bot@users.noreply.github.com' \
              commit -m 'sync: update manifests'
          git push

      # 搜索页部署在 gh-pages：页面文件 + 根级 noml 数据（packages/ workspaces/ latest.noml）。
      - name: 同步搜索页（gh-pages）
        continue-on-error: true
        run: |
          set -e
          SRC=$(git rev-parse HEAD)
          git fetch --depth 1 origin +refs/heads/gh-pages:refs/remotes/origin/gh-pages
          git checkout -B gh-pages origin/gh-pages
          git rm -rf -q . || true
          for f in index.html app.js styles.css noml.js; do git show "$SRC:web/$f" > "$f"; done
          git show "$SRC:latest.noml" > latest.noml
          git show "$SRC:web/index.noml" > index.noml
          git archive "$SRC" packages workspaces | tar -x
          git add -A
          git diff --cached --quiet && exit 0
          git -c user.name='nohub-bot' \
              -c user.email='nohub-bot@users.noreply.github.com' \
              commit -m 'pages: sync web + noml data'
          git push origin gh-pages
```

工作流回写 `workspaces/`、`packages/`、`latest.noml`、`state/`、`web/data.js`、`web/index.noml`、`web/noml.js`，只发布到 gh-pages，不碰 main 也不碰 `repos/` 分支，因此不会自我触发。`repos` 分支上的 push 由薄封装转调同一实现，触发即时同步。`schedule` 在仓库长期无活动时可能被 GitHub 停用，所以即时同步（repos push）是主要触发来源；改动其他 `web/`、`.github/` 文件时，需在 Actions 页面手动 `Run workflow` 才会部署 gh-pages。本地运行同步前同样要先 `git fetch origin repos` 并 `git archive origin/repos repos | tar -x`，把种子解到工作区。

### 6.5 命令行

同步逻辑是 Nolang 实现，入口为 `sync/main.no`、核心逻辑在 `sync/core.no`；本地用 `no build sync` 构建，工作流用 `build-nolang` 构建后调用二进制：

```bash
./dist/sync-linux-amd64 sync                        # 全量同步（会清理已移除仓库的快照）
./dist/sync-linux-amd64 sync github.com/o/r         # 只同步一个仓库（增量，不清理）
./dist/sync-linux-amd64 sync owner/repo             # 简写，缺省 github.com
./dist/sync-linux-amd64 sync nocalc                 # 只写仓库名亦可
./dist/sync-linux-amd64 sync --dry-run              # 只报告，不写盘
./dist/sync-linux-amd64 sync --strict               # 有失败或部分成功时以非零码退出
./dist/sync-linux-amd64 sync --force                # 忽略增量状态，重新抓取全部版本
./dist/sync-linux-amd64 sync --root <dir>           # 指向另一个实例仓库
```

`--root` 让同一份代码可以驱动任意 nohub 实例（公共实例或私有实例），目录结构要求一致。

### 6.6 同步步骤与状态

任务对作者文件里每个 `status` 为 `active` 的仓库执行：

1. 由 `<host>/<owner>/<name>` 推导出仓库地址，用 `git ls-remote --symref` 一次拿到全部 ref 与默认分支。
2. 列出该仓库的**全部 release tag**（严格 `v<major>.<minor>.<patch>`，升序），每个 tag 都是一个仓库版本；预发布/构建元数据 tag（如 `v0.1.48-diagnostic.38`）与无 `v` 前缀的 tag 一律过滤。没有 release tag 时退化为分支 HEAD 短 SHA，只产生一个版本。state 中已记录的版本直接跳过，只处理新出现的版本（上次失败时最新版本重试；`--force` 则全部重抓）。
3. 对**每个待处理版本**以该 tag 为 ref，拉取 `workspace`（缺省 `/workspace.noml`）指向的 `workspace.noml`。
4. 若该文件不存在，回退到仓库根目录的 `package.noml`，把仓库当作单包处理。
5. 若有 `workspace.noml`，遍历其键值，逐个拉取 `<repo>/<path>/package.noml`。
6. 对**每一份**清单单独做字段校验（第 8 节）。单个包不合法只跳过它自己，不连坐整个仓库。
7. 校验通过的包写入该版本的快照（见 6.8）；包级 `latest.noml` 只指向**最新**版本，根 `latest.noml` 也只汇总最新版本。
8. 旧版本抓不到任何清单（上游早期 tag 尚未引入 `workspace.noml`）时只跳过该版本并告警；最新版本抓不到则整仓失败。
9. 把每个仓库的同步状态写入 `state/sync.noml`。

同步是幂等且增量的：清单内容未变化时不重写文件；版本全部命中缓存时连 `last-sync-at` 都不刷新，避免每日任务产生空提交。包级 `latest.noml` 的 `versions` 索引以磁盘现状为底稿，但只保留版本最高的 10 个条目；更早版本的快照目录与索引条目一并清理。单个仓库失败不影响其他仓库；单个包失败把该仓库标记为 `partial`，失败原因记进 `state/sync.noml` 与告警。

`state/sync.noml` 是 nohub 内部状态，**不是**规范要求的三类文件之一，参考实现用它记录上次同步结果，`versions` 同时作为增量同步的已处理版本清单，便于排查与跳过旧版本：

```noml
{
  'github.com/lizongying/nolang': {
    last-sync-at: '2026-11-20T08:00:00.000Z'
    last-sync-status: 'ok'
    last-sync-error: nil
    repo-version: 'v0.4.28'
    commit: '49ab71ed60ae719418f2351986be71748fa843fe'
    branch: 'main'
    versions: ['v0.1.0', 'v0.2.0', 'v0.4.27', 'v0.4.28']
    packages: ['test1', 'test2', 'test', 'glossary']
    skipped: []
    warnings: [
      'test1: 缺少 license',
    ]
  }
}
```

`last-sync-status` 取值 `ok` / `partial` / `error` / `skipped`；`skipped` 列出被跳过的包及原因。

### 6.7 仓库地址解析

仓库地址由路径推导：`https://<host>/<owner>/<name>`。同步时按 GitHub 的 raw 地址规则拼出文件地址；`branch` 决定取哪个 ref 的文件。非 GitHub 托管的平台只要提供等价的 raw 文件访问即可，否则准入阶段驳回。

### 6.8 版本快照存储

同步不是只写索引，而是把清单按**仓库版本**留存为可寻址的快照。快照存放在 nohub 实例自己的仓库里，源码仍不落地。

```
workspaces/<host>/<owner>/<repo>/<version>/workspace.noml
packages/<pkg>/<host>/<owner>/<repo>/<version>/package.noml
packages/<pkg>/<host>/<owner>/<repo>/latest.noml
latest.noml
```

- `<host>/<owner>/<repo>` 由作者记录路径解析。
- `<pkg>` 是 `workspace.noml` 的键，必须与 `package.noml` 的 `name` 一致。
- `<version>` 是**仓库版本**：同步时用 `git ls-remote` 取该仓库的**全部 release tag**（严格 `vX.Y.Z`，如 `v0.4.28`、`v0.4.27`…；`v0.1.48-diagnostic.38` 这类预发布 tag 不算版本），只为版本最高的 10 个 tag 各写一份快照，更早的 tag 不落盘且已有快照会清理；仓库没有 tag 时退化为 `branch` HEAD 的短 SHA，只写一份。它决定快照目录的名字，与 `package.noml` 里包自报的 `version` 字段可以不同。
- `latest.noml` 分两层：
  - **全局**：仓库根目录一份，noml 数组，每个元素是一条 `<pkg>:<version>@<host>/<owner>/<repo>` 规格（与 `no` 的依赖写法 `key:version@host/owner/repo` 一致），供搜索与安装快速列出所有包的最新版本。
  - **包级**：`packages/<pkg>/<host>/<owner>/<repo>/latest.noml`，对象 `{ version, commit, synced-at, versions }`，记录该包当前最新的仓库版本、commit 与本次同步时间，供索引构建读取 `latestCommit` / `latestSyncedAt`；`versions` 是最多 10 条 `{ version, commit }` 的升序索引，对应磁盘上保留的快照版本。

```noml
[
  'glossary:v0.4.28@github.com/lizongying/nolang',
  'nogit:v0.1.35@github.com/lizongying/notools',
  'noimg:v0.1.35@github.com/lizongying/notools',
]
```

一次同步对某个仓库产出（以两个 tag 为例）：

```
workspaces/github.com/lizongying/nolang/v0.4.27/workspace.noml
workspaces/github.com/lizongying/nolang/v0.4.28/workspace.noml
packages/glossary/github.com/lizongying/nolang/v0.4.27/package.noml
packages/glossary/github.com/lizongying/nolang/v0.4.28/package.noml
packages/noui/github.com/lizongying/nolang/v0.4.27/package.noml
packages/noui/github.com/lizongying/nolang/v0.4.28/package.noml
packages/glossary/github.com/lizongying/nolang/latest.noml
```

并在根目录 `latest.noml` 写入/更新对应条目，例如 `'glossary:v0.4.28@github.com/lizongying/nolang'`（只列最新版本）。

同步按**全部 release tag（严格 `vX.Y.Z`）**计算版本，但每次只补齐版本最高的 10 个 tag 的快照；窗口外的老版本不抓取，磁盘上已有的对应目录会在同步时清理。旧 tag 上若还没有 `workspace.noml` / `package.noml`，该版本只跳过并告警。

快照在**保留窗口内是不可变**的：同一 `<version>` 目录一旦写入就不再修改；版本更新写新目录，`latest.noml` 原子指向新版本，仅保留最新 10 个版本，更早的目录与索引条目会被清理。删除作者记录里的仓库时，同步任务清理该仓库的 `workspaces/...` 与 `packages/...` 目录（含包级 `latest.noml`），并从根 `latest.noml` 移除对应条目、从索引移除；已安装用户不受影响，因为源码始终在原仓库。

---

## 7. 版本标签解析

版本与 git tag 的对应沿用既有的 git tag 依赖设计，由 `package.noml` 的 `version` 与可选的 `tag_prefix` / `tag_pattern` 决定。

解析流程：

1. 取 `package.noml` 的 `version`。**该字段可以缺省**：缺省时用同步解析出的仓库版本（最新语义化 tag，无 tag 时为分支 HEAD 短 SHA）兜底。真实上游仓库里，一个工作区下多个包往往只在 `compiler.version` 里写工具版本，而不各自声明包版本，因此缺省是常态而非例外。
2. 若存在 `tag_pattern`，把 `{version}` 替换为上一步得到的版本得到 tag；否则若存在 `tag_prefix`，tag 为 `tag_prefix + version`；否则 tag 直接等于该版本。
3. 通过 `git ls-remote` 确认该 tag 在仓库中存在，并取得其 commit SHA。
4. 把「版本 ↔ tag ↔ commit」写入索引。

**tag 不可解析只告警，不拒绝写入**：只有包显式声明了 `tag_pattern` 或 `tag_prefix` 时，才要求它命中的 tag 真实存在；未声明时 tag 缺省等于包自报的 `version`，与仓库 tag 本就可以不同，缺失只是信息，不是错误。

仓库新增 tag 后，贡献者更新 `package.noml` 的 `version`（必要时调整 `tag_pattern`）并推送，同步会把新版本写进索引。同步是触发式的（收录记录变更或定时任务），每次触发都扫描全部 tag 并补齐快照，因此不需要逐个 tag 轮询。

注意区分两个「版本」：这里的包版本是 `package.noml` 里声明的版本（缺省则为仓库版本），用于索引的 `version` 字段；快照目录的 `<version>` 是**仓库版本**（同步时逐个语义化 tag 各写一份），与包版本可以不同，见 6.8。

---

## 8. 准入审核

校验分两层：**写入校验**在收录入口执行，决定作者能否创建/修改/删除记录；**同步校验**在每次同步执行，决定能否写入索引。

写入校验（对应第 6.1、6.2 节）在 PR 合并前执行：workflow 定义取自主分支，以 `pull_request_target` 监听 base 为 `repos` 的 PR，只解出 PR head 的 `repos/**` 数据供校验器读取，不执行 head 代码。

| 校验项 | 规则 |
| --- | --- |
| 作者身份 | 登录 GitHub login == 路径 `<owner>` |
| 仓库存在 | 数组里每个 `<name>` 对应 `https://<host>/<owner>/<name>` 存在且公开 |
| 仓库权限 | 登录账号对每个仓库有 push 权限（用户或组织） |
| 文件归属 | 创建时文件不存在；修改/删除时登录账号仍是 `<owner>` |

同步校验（每次拉取清单后，**逐包**执行）：

| 校验项 | 规则 | 不满足时 |
| --- | --- | --- |
| 仓库可访问 | `repository` 公开可读，raw 文件可取 | 整仓失败 |
| 工作区存在 | `workspace.noml` 存在，或根目录存在 `package.noml` | 整仓失败 |
| 清单可解析 | 每份 `package.noml` 是合法 noml 且顶层为对象 | 跳过该包 |
| 名称一致 | `workspace.noml` 的键与对应 `package.noml` 的 `name` 一致 | 跳过该包 |
| 版本合法 | `version` 若写了则必须是语义化版本；**允许缺省**，缺省回落到仓库版本 | 跳过该包 |
| tag 可解析 | 仅当显式声明 `tag_pattern` / `tag_prefix` 时要求命中的 tag 存在 | 告警 |
| 许可证合规 | `license` 若写了则必须是有效 SPDX 标识字符串 | 跳过该包 |
| 许可证存在 | `license` 允许缺省 | 告警 |
| 无重复收录 | 包名在本实例内唯一（跨实例允许同名，由源区分） | 跳过该包 |
| 可见性 | `publish: false` 的包不同步、不展示：不落快照、不进 latest 与索引，只记入 skipped | — |

**失败隔离**：校验以包为单位。单个包不合法只跳过它自己，同一仓库的其他包照常入库，该仓库标记为 `partial`；一个包都没通过时整仓标记 `error` 且不写任何快照。仓库之间也互相隔离，一个仓库失败不影响其他仓库。跳过原因与告警都记入 `state/sync.noml`。

整仓失败（网络、`workspace.noml` 结构非法、单包仓库缺少 `name` 等）时记录具体原因，作者修正仓库内的清单后可重新触发同步。若作者身份校验失败，整个写入请求直接拒绝，不进入同步。

---

## 9. 索引输出

nohub 同步产出的是 `packages/**/package.noml` 快照与 `latest.noml`，Nolang 同步器的 `build-index` 子命令再生成根级 `index.noml`（每包一条最新版本，只带首页列表所需字段）。`no search` / `no info` / `no docs` 与 gh-pages 静态搜索页首屏都 fetch 这份根级 `index.noml` 建索引，点击详情/切换历史版本时才按需读 `packages/**/package.noml`；nohub 自身不提供 CLI 检索命令。每条记录包含：

| 字段 | 来源 |
| --- | --- |
| `name` | `package.noml` |
| `version` / `tag` / `commit` | 版本标签解析结果（`version` 缺省时为仓库版本，见第 7 节） |
| `repo_version` | 同步时解析的仓库版本，即快照目录名（见 6.8） |
| `docs_url` / `snapshot_path` / `latest_commit` / `latest_synced_at` | docs 回退链结果；快照相对路径；包级 `latest.noml` 的 commit 与 synced-at |
| `description` / `keywords` / `category` | `package.noml` |
| `author` / `email` / `organization` | `package.noml` |
| `repository` / `homepage` / `docs` | `package.noml`（docs 按回退链） |
| `readme` | `package.noml` |
| `license` | `package.noml` |
| `workspace` / `path` | `workspace.noml` |
| `source` | 所属 nohub 实例的源标识 |
| `owner` / `host` | 由路径 `repos/<host>/<owner>.noml` 解析 |
| `repo` / `branch` | 作者文件数组元素 + 缺省值 |
| `publish` | `package.noml` |

索引只保存这些元数据，不保存源码。每条记录都对应一份不可变快照 `packages/<name>/<host>/<owner>/<repo>/<repo_version>/package.noml`。

### 9.1 gh-pages 数据布局与前端解析

`build-index` 除 `web/data.js`（本地预览注入）外，还生成根级首页清单 `web/index.noml`：按 `name@host/owner/repo` 分组，每包只保留仓库版本最高的一条，字段为首页列表/搜索所需（`name` / `tag` / `repo` / `version` / `description` / `keywords` / `category` / `license` / `author` / `email` / `repository` / `publish`）。其中 `repo` 是合成字段 `host/owner/repo`，`version` 即仓库版本（不再单列 `repo_version`、`snapshot`、`host`、`owner`）。`publish: false` 的快照不参与分组与展示：同步阶段就不会落盘，构建时对历史遗留快照再过滤一遍。工作流把它和同步产出的 `packages/`、`workspaces/`、`latest.noml` 一起发布到 gh-pages 根级：

```
index.html  app.js  styles.css  noml.js
index.noml                  # 首页清单：packages[] 每包一条最新版本，只带列表字段
latest.noml                 # 根清单：['name:version@host/owner/repo', ...]
packages/<name>/<host>/<owner>/<repo>/
  latest.noml               # 版本索引：version / commit / synced-at / versions[]（升序）
  <repo_version>/package.noml
workspaces/<host>/<owner>/<repo>/<repo_version>/workspace.noml
```

页面（以及 `no` CLI）加载流程：

1. 首屏只 `fetch('index.noml')`（本地预览由注入的 `data.js` 提供同结构索引，跳过 fetch），`window.NOML.parse` 解析后直接渲染列表。每条条目经 `recordFromIndexEntry` 拆出 `host/owner/repo`、标记 `listOnly`。
2. 点击卡片时才延迟 `fetch('packages/<name>/<repo>/latest.noml')` 取版本索引（用于版本切换）与 `fetch('.../<version>/package.noml')` 取完整详情（docs / homepage / organization / dependencies 等首屏没有的字段）。
3. 切换历史版本时再按需 `fetch('<snapshot>')`，交给 `web/noml.js` 的 `window.NOML.parse` 解析（与 `lib/noml.mjs` 同一语法实现）。

`no` 与首屏走同一条路径：默认 source 为 `https://lizongying.github.io/nohub`，只 fetch `<source>/index.noml`，字段映射与 `recordFromIndexEntry` 一致；多实例在 `~/no/sources.noml` 配置（见 README〈实例与多源〉）。

`data.js` 不发布到 gh-pages，因此线上页面与 `no` 始终走 fetch + noml 解析路径；`packages/`、`workspaces/`、`latest.noml` 原样发布，可直接被其它工具 fetch。

---

## 10. 兼容性约定

nohub 与 `no` 共用 `workspace.noml` / `package.noml`，因此有两条硬约束：

1. `workspace.noml` 只能是字符串映射，不能放对象值——否则 `no build` 会因 `LoadWorkspaceFile` 的类型检查失败而报错。
2. `package.noml` 的 nohub 扩展字段必须是 `no` 未知键——`no` 的 `DecodeInto` 会跳过未知键，既不报错也不影响编译。

只要遵守这两条，同一份清单既能被 `no build` / `no run` 使用，也能被 nohub 同步索引，社区仓库无需维护两套文件。
