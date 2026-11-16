# New API 定制版维护

本仓库保留 [QuantumNous/new-api](https://github.com/QuantumNous/new-api) 的提交历史、许可证和署名，在此基础上维护人民币充值及 LinuxDO 邀请注册。定制代码与维护流程由 Codex AI-assisted 实施。

## 仓库与版本

- 私有仓库：`devhunk/new-api`。`origin` 指向私有仓库，`upstream` 指向官方仓库。
- `main` 为定制版本；人民币充值与邀请码改动独立提交。功能分支合入后仍保留其提交。
- 升级来源是官方 `GET /repos/QuantumNous/new-api/releases/latest`，不跟随开发主分支。GitHub 标记为 Latest 的版本允许名称含 RC，但不接受 API 标为 `draft` 或 `prerelease` 的对象。
- `scripts/custom-upstream-version.json` 记录上次整合的官方发布标签及 SHA。升级通过 merge 保留定制提交，遇冲突中止。
- 每次镜像构建使用 `上游版本+custom.提交前12位` 作为运行版本，保留官方版本比较与更新提示能力。镜像标签为完整提交 SHA；实际部署固定到 `ghcr.io/devhunk/new-api@sha256:…`。

## 自动发现官方更新

`Custom check official releases` 每天 UTC 02:00（北京时间 10:00）执行；GitHub 的定时任务可能延迟。也可以手动运行。

有新版本时更新唯一分支 `upgrades/official-latest` 和同一条升级 PR，执行后端、真实 SQLite/MySQL/PostgreSQL、前端检查，并将 `Custom validation` 状态附到候选提交。没有新版本时直接结束。该工作流不会合并或部署。

PR 自动由仓库的 `GITHUB_TOKEN` 创建。仓库 **Settings → Actions → General → Workflow permissions** 必须允许 GitHub Actions 创建 pull request；不需要自动批准 PR。

## 一键更新

在私有仓库 **Actions → Custom one-click update → Run workflow**，选择 `main` 和模式：

| 模式 | 行为 |
| --- | --- |
| `update`（默认） | 整合官方 Latest，验证后快进 main、构建并部署；无新官方版本时不构建、不部署 |
| `current` | 验证并部署当前 main；用于首次安装定制版本或发布已经合入 main 的自定义修复 |
| `rollback` | 使用服务器记录的上一镜像；数据库结构有变动时停止，交由维护者核对备份 |

所有检查通过后才允许 main 快进。推进使用明确的旧 SHA lease；验证期间 main 有新提交则中止，重新运行即可。工作流不执行强制覆盖历史。main 分支保护可要求 `Custom validation` 成功并保持分支最新；一键工作流会先把实际成功状态附到同一个候选 SHA，再执行快进。此流程不兼容额外的“所有更改必须通过 PR 合并”要求；启用该要求时应先按仓库规则合并 PR，再选择 `current` 部署。不要为此放开强制推送或绕过检查。

后续镜像在 GitHub 的 Linux ARM64 runner 构建并推送到私有 GHCR。本次实施在本地 Mac 构建验证；Mac 不安装常驻 runner。

## 首次设置

仓库或 `production` Environment 中配置以下 Secrets（不提交到源码）：

| Secret | 内容 |
| --- | --- |
| `DEPLOY_HOST` | 已有服务器地址 |
| `DEPLOY_USER` | 能执行免密 `sudo -n python3`、Docker 和 Compose 的部署用户 |
| `DEPLOY_SSH_KEY` | 对应部署私钥 |
| `DEPLOY_KNOWN_HOSTS` | 已经核对的服务器 SSH host key；使用现有可信 known_hosts，不在运行时自动信任扫描结果 |

镜像推送和服务器拉取使用本次运行的短期 `GITHUB_TOKEN`；不需要把 GHCR 长期密码保存到服务器。首次包发布后确认 GHCR package 保持 **Private**，并允许本仓库 Actions 访问。

以下 Repository/Environment Variables 可选，默认适配当前服务器：

| Variable | 默认值 |
| --- | --- |
| `DEPLOY_PORT` | `22` |
| `DEPLOY_COMPOSE_FILE` | `/opt/ai-relay/compose.yaml` |
| `DEPLOY_SERVICE` | `new-api` |
| `DEPLOY_HEALTH_URL` | `http://127.0.0.1:3000/api/status` |

`production` Environment 可按需设置审核规则。首次线上切换单独运行 `current`，日常自动检查不会替换线上容器。原有官方 Docker Hub / GitCode 发布工作流不用于定制发布，不向定制仓库配置它们的发布凭据。

## 服务器数据与恢复

部署脚本只操作指定 New API 服务，`up --no-deps --no-build` 不更新 Magpie、Cloudflare Tunnel、数据库或其他服务。现有 `/data`、`/app/logs` 挂载保留。

本部署流程适配已核验的本地 SQLite：拉取新镜像后停止 New API，将完整 `/data`、Compose、`.env` 和旧部署状态备份至 `/opt/ai-relay/backups/new-api/<UTC时间>-<进程号>/`，检查 SQLite 完整性，再启动新镜像。数据库和配置备份只保存在服务器的 root 私有目录，不上传 GitHub。

脚本保存旧镜像和数据库结构指纹。健康检查必须返回 `success=true` 且运行版本与本次镜像版本完全一致。失败且结构未变时恢复旧容器配置；结构已变时停止服务，保留备份，禁止自动覆盖数据库或让旧版本直接访问新结构。

- 部署状态：`/opt/ai-relay/.custom-new-api-state.json`。
- 镜像覆盖配置：`/opt/ai-relay/.custom-new-api-image.json`；后续手动 Compose 操作也必须显式带上此 `-f` 文件，否则原 Compose 的镜像设置会重新生效。
- `rollback` 仅在结构指纹相同且上一镜像仍存在时执行；不删除或恢复用户数据。
- 如升级修改结构，维护者先核对备份及之后是否产生新数据，再在停服状态下制定恢复方案；脚本不会静默丢弃升级后数据。
- `SQL_DSN` 或 `LOG_SQL_DSN` 改为外部数据库后，自动部署会提前中止，必须先增加并验证相应数据库的一致性备份流程。
- 备份与上一镜像不会自动删除，避免失去恢复点；定期核对磁盘并由维护者按保留策略清理。

## 必要检查

`Custom validation` 验证：三个 Go 模块独立 vet/build、`make test`、`TestLinuxDOInvite` 在三种真实数据库上的行为、人民币充值数据库矩阵，以及前端全量 typecheck/test/build 和定制 JS/TS 文件 lint。自动升级与一键更新都复用同一验证工作流。

官方 `v1.0.0-rc.51` 源码本身存在全局 lint 错误，本定制不为此批量修改上游源码。`scripts/custom-frontend-lint.py` 根据记录的 `upstream_sha` 与候选 `HEAD` 比较，自动检查 `web/` 下所有新增、复制、修改或重命名的 TS/TSX/JS/JSX/MJS/CJS 文件；后续定制改动自动纳入。检查仍使用原 `.oxlintrc.json`，不禁用规则。全量类型检查、测试和构建保持不变。

维护脚本离线回归：

```bash
python3 -W error::ResourceWarning scripts/custom-pipeline-test.py -v
```

这组测试覆盖没有更新、保留定制历史、重复检测、合并冲突、main 并发变化、API/镜像拉取失败、备份失败、健康失败、兼容回退和迁移后拒绝盲目回退；不会连接生产服务器。真实 GHCR、SSH 和容器切换仍需要在首次部署时验收，不应仅凭离线测试宣称生产更新成功。

## 认证设计参考与本次验证记录

本功能按 [OWASP ASVS 5.0.0](https://asvs.owasp.org/) 中适用的认证、会话和访问控制要求设计，并核对 [Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)、[Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)、[OAuth2](https://cheatsheetseries.owasp.org/cheatsheets/OAuth2_Cheat_Sheet.html) 及 [CSRF Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html) 指南。此处记录本次修改涉及的控制与验收，不代表全站已完成 ASVS 合规评估。

| 适用控制 | 实现与回归范围 |
| --- | --- |
| 服务端准入与授权 | LinuxDO 身份、等级来自服务端授权记录；总注册开关、LinuxDO 开关和等级在提交时复核；管理接口沿用现有 RootAuth 权限 |
| OAuth state 与登录 CSRF | OAuth state 和待注册凭证分别绑定发起浏览器；提交仅接受同源 JSON，并校验 Origin、Fetch Metadata 和浏览器 cookie；测试跨浏览器及跨站请求 |
| 一次性、过期与重放 | 待注册凭证限时 10 分钟；凭证消费、邀请码核销、用户创建同事务提交；测试过期、重放、并发以及建号失败回滚 |
| 凭据与审计保密 | 邀请码只存摘要，明文只在生成时展示；待注册记录不保存 OAuth access token、callback code 或邀请码明文；日志记录非秘密 ID |
| 现有身份保证 | 已有账号保留禁用、登录会话及现有安全验证流程；低等级老用户不再经过注册等级门槛；推广码独立于准入邀请码 |

认证与数据库验收命令由 `Custom validation` 执行并记录具体结果：

```bash
for dialect in sqlite mysql postgres; do
  TEST_SECURITY_DIALECT="$dialect" go test ./controller -run '^TestLinuxDOInvite' -count=1 -v
done
go test ./controller -run '^TestCNYTopUpDatabaseMatrix$' -count=1 -v
```

MySQL 和 PostgreSQL 使用真实实例及测试专用 DSN；前述命令的通过情况以本次本地验证日志及候选提交的 Actions 结果为准，不能把未配置 DSN 时的跳过视为通过。

本次维护工作流验证已在本地 Mac 执行：

- 官方 `actionlint 1.7.12`（darwin/arm64，发布包 SHA256 已核对）检查三个 `custom-*.yml`：退出码 0。
- `python3 -W error::ResourceWarning scripts/custom-pipeline-test.py -v`：18 项通过，覆盖版本整合、API/拉取/备份/健康失败、安全回退，以及定制前端文件筛选与参数注入防护。
- 调用可复用验证的两个 job 显式授予 `contents: read`、`statuses: write`；仅报告 job 使用写状态权限。`workflow_call` 报告指定候选 SHA，普通 PR 报告 head SHA；状态由后端及前端实际结论决定。

临时 actionlint 工具位于任务临时目录，不安装至系统；任务结束后与其他临时构建依赖统一清理。
