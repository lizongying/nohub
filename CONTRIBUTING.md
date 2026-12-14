# 贡献指南

欢迎改进 nohub 本身，也欢迎提交社区仓库。两类改动的目标分支不同：

| 改动 | 目标分支 |
| --- | --- |
| 只改 `repos/<host>/<owner>.noml` 的收录记录 | `repos` |
| 代码、workflow、文档与页面等 | `main` |

收录类 PR 由作者本人提交，合并前会做作者校验；其余 PR 走正常 review。面向普通用户的介绍见 [`README.md`](README.md)，清单格式规范见 [`docs/noml-format.md`](docs/noml-format.md)。

## 提交前检查

- 仓库公开可访问。
- `workspace.noml` 是纯字符串映射（不能放对象值，否则 `no build` 会报错）。
- 每个包的 `package.noml` 字段完整，且 `name` 与 workspace 键一致。
- 写了 `version` 就要是语义化版本；不写则自动取仓库 tag。
- 许可证合规。
- 清单需能被 `no fmt` 解析。

单个包不合法时 nohub 只跳过该包并告警，同仓库其他包照常收录，仓库标记为 `partial`；请在收到告警后尽快修正。审核反馈会附带具体原因，在仓库里修正后重新触发同步即可。若对格式、收录规则或同步策略有疑问，欢迎在 issue 中讨论。

## 同步实现与触发

同步程序是 **Nolang 实现**：`sync/main.no` 是 CLI 入口，`sync/core.no` 是同步逻辑，AST 依赖与编译器版本见 `sync/package.noml`。CI 用 `build-nolang` 从当前源码构建 linux/amd64 二进制后运行，不依赖已发布的旧版本。调度由 **GitHub Actions** 完成，不需要常驻服务：实现统一在 `.github/workflows/sync.yml`（main），`repos` 分支上只有一个薄封装 `.github/workflows/sync-repos.yml` 负责把 push 转发过来。触发源包括：`repos` 分支的 `repos/**` push、main 上的源码/页面变更、每日定时与手动触发。无论哪种触发，工作流都会先从 `repos` 分支取种子到工作区 `repos/`，再跑同步程序拉取上游清单、回写快照与 `latest.noml` 并提交（产物只发 gh-pages，不回写 main）。任务对每个 `active` 仓库：

1. 由 `<host>/<owner>/<name>` 推导仓库地址，用 `git ls-remote` 拿到全部 ref 与默认分支。
2. 列出**全部语义化 tag**，每个 tag 都是一个仓库版本（无 tag 时退化为分支 HEAD 短 SHA，只产生一个版本）；只对版本最高的 10 个抓取快照，更早的版本不处理。
3. 对每个**尚未同步**的版本拉取 `workspace.noml`；若不存在，回退到根目录的 `package.noml`（单包仓库）。
4. 遍历 `workspace.noml` 的键值，逐个拉取 `package.noml`。
5. **逐包**校验字段与版本标签；为每个版本写入快照，包级 `latest.noml` 与根 `latest.noml` 只指向最新版本，并把同步状态记入 `state/sync.noml`。声明 `publish: false` 的包按作者意愿**不同步**：不落快照、不进 `latest.noml` 与站点索引，只记入 `skipped`，也不计入部分失败。

同步采用增量方式：`state/sync.noml` 里记录过的版本直接跳过，只抓新增 tag；保留窗口内的旧版本快照与包级版本索引保持不变，上次失败的最新版本会自动重试。全部命中缓存时连同步时间都不刷新，因此每日任务在无新版本时不会产生空提交。需要修复被改写的旧 tag 时，用 `--force` 全量重抓。**每个仓库只保留最新的 10 个版本**：超出窗口的老版本快照目录会在同步时清理，包级 `latest.noml` 的 `versions` 索引也随之收敛到这 10 个（`state/sync.noml` 只记录窗口内的已处理版本，窗口外版本不参与遍历，不会被重新抓回）。校验以包为单位做隔离——单个包不合法只跳过它自己，同仓库其他包照常入库，该仓库标记为 `partial`；一个包都没通过才整仓 `error`。仓库之间也互不影响，失败原因与告警都记入 `state/sync.noml`。

## 本地运行同步

同步程序用 Nolang 编写，源码在 `sync/`，编译器版本与 AST 依赖见 `sync/package.noml`。本地运行需要先把种子从 `repos` 分支解到工作区（CI 已自动完成这一步）：

```bash
git fetch origin repos
git archive origin/repos repos | tar -x
```

再用 `no build sync` 构建出二进制（CI 用 `build-nolang` 产出 `dist/sync-linux-amd64`），然后运行：

```bash
./dist/sync-linux-amd64 sync                    # 全量同步
./dist/sync-linux-amd64 sync github.com/o/r     # 只同步一个仓库（增量，不清理）
./dist/sync-linux-amd64 sync nocalc             # 简写，缺省 github.com
./dist/sync-linux-amd64 sync --dry-run          # 只报告，不写盘
./dist/sync-linux-amd64 sync --strict           # 有失败或部分成功时以非零码退出
./dist/sync-linux-amd64 sync --force            # 忽略增量状态，重新抓取全部版本
./dist/sync-linux-amd64 sync --root <dir>       # 指向另一个实例仓库
```

## 同步产物与内部状态

同步产出按**仓库版本**留存为不可变快照，路径与索引记录一一对应：

```
workspaces/<host>/<owner>/<repo>/<version>/workspace.noml
packages/<pkg>/<host>/<owner>/<repo>/<version>/package.noml
packages/<pkg>/<host>/<owner>/<repo>/latest.noml
latest.noml
state/sync.noml
```

`<version>` 是仓库的语义化 tag（如 `v0.4.28`、`v0.4.27`…），同步为版本最高的 10 个 tag 各写一份快照，更早的 tag 不落盘、已有快照会清理；无 tag 时退化为分支 HEAD 短 SHA，只写一份。旧 tag 上若还没有 `workspace.noml` / `package.noml`，该版本只跳过并告警。`latest.noml` 分两层：根目录一份是全局版本指针，数组元素形如 `'glossary:v0.4.28@github.com/lizongying/nolang'`（只列最新版本）；`packages/<pkg>/<host>/<owner>/<repo>/latest.noml` 是包级指针 `{ version, commit, synced-at, versions }`，记录最新仓库版本、commit、本次同步时间，以及最多 10 条版本索引（升序），供索引构建与详情页读取。`state/sync.noml` 记录每个仓库的上次同步时间、状态、窗口内已处理版本、跳过的包与告警。删除作者记录里的仓库时，对应快照与两层 `latest.noml` 一并清理。
