# 更新到 10.0.2.131 的操作手册

本文件记录**把当前本地改过的源码发布到测试服务器**的实际步骤（2026-12-10 实测通过）。
目标机器：`10.0.2.131:22`，服务名 `octop.service`，对外端口 `8088`。

> 原则：服务器上的代码 = 本地当前工作区的代码。**不要 `git clone`/`git pull` 原始仓库覆盖部署目录**，一律用 tar 把本地当前文件传上去。

---

## 0. 环境速览

| 项 | 值 |
|---|---|
| 源码目录 | `/opt/genesis-harness`（唯一发布目录，解压必须在此目录下进行） |
| Python | `/opt/genesis-harness/.venv`（CPython 3.12.13，可编辑安装 `octop==1.0.3b10`） |
| 服务单元 | `/etc/systemd/system/octop.service`（`User=root`，`ExecStart=.../octop run --host 0.0.0.0 --port 8088`，`Restart=always`） |
| 环境变量 | `/opt/genesis-harness/deploy/octop.env`（权限 0600，含 DB DSN 与初始管理员口令） |
| 数据目录 | `OCTOP_HOME=/var/lib/octop`（agent 工作区在 `/var/lib/octop/agents/<agent_id>`；**不能放在 `/root` 下**，见坑 ⑩） |
| 日志 | `/var/log/octop-service.log` |
| 数据库 | PostgreSQL `10.0.6.130:5432/genesis_lite`，业务 schema `genesis_harness`（DSN 里带 `search_path`） |
| 离线轮子 | `/opt/wheelhouse`（213 个 wheel / 198MB），**服务器无外网 pip 源** |
| 磁盘 | `/` 用量 50G/99G |

本机对应目录：`/Users/limingze/dev/code/gennlife/genesis-harness`。

登录方式（密码走环境变量，不写进仓库）：

```bash
export SSHPASS='<服务器密码>'
sshpass -e ssh -o StrictHostKeyChecking=no root@10.0.2.131
```

长期建议改用 SSH key，并把服务器 root 口令轮换掉。

---

## 1. 只改前端（最常用，一次 3～5 分钟）

### 1.1 本地构建

```bash
cd /Users/limingze/dev/code/gennlife/genesis-harness/dashboard
npm run build          # = tsc -b && vite build，产物输出到 ../src/octop/dashboard
```

### 1.2 打包上传（只打构建产物，不打整个仓库）

```bash
cd /Users/limingze/dev/code/gennlife/genesis-harness
tar -czf /tmp/dash.tgz src/octop/dashboard
scp /tmp/dash.tgz root@10.0.2.131:/tmp/
```

### 1.3 服务器替换并重启

```bash
cd /opt/genesis-harness            # 必须 cd 进来再解压，见坑 ①
rm -rf src/octop/dashboard
tar -xzf /tmp/dash.tgz             # 解出 src/octop/dashboard/
systemctl restart octop
```

### 1.4 验证（缺一不可）

```bash
grep -o 'app-entry[^"]*\.js' /opt/genesis-harness/src/octop/dashboard/index.html | head -1
#   → 必须与上一次不同；哈希没变 = 没发布成功

systemctl is-active octop          # → active
curl -s -o /dev/null -w 'health=%{http_code}\n' http://127.0.0.1:8088/api/health   # → health=200
```

再开浏览器做一次真实确认（页面渲染 + 需要时看截图）；登录态相关改动还要确认接口返回。

---

## 2. 改后端 Python 代码

纯业务代码改动不需要重新安装包（venv 里是 editable 安装，`src/` 改了重启即生效）：

```bash
# 本地
cd /Users/limingze/dev/code/gennlife/genesis-harness
tar -czf /tmp/src.tgz src
scp /tmp/src.tgz root@10.0.2.131:/tmp/

# 服务器
cd /opt/genesis-harness
tar -xzf /tmp/src.tgz
systemctl restart octop
```

如果同时改了 `pyproject.toml` / 新增了入口点 / 改了依赖版本，需要重装：

```bash
# 服务器
cd /opt/genesis-harness
.venv/bin/pip install --no-index --find-links=/opt/wheelhouse -e .
systemctl restart octop
```

数据库迁移：SQL 成对文件在 `src/octop/infra/db/migrations/`，PostgreSQL 用 `.pg.sql`；当前 `_schema_version=28`，改完记得同步断言。

---

## 3. 变更依赖

服务器不能上网，新增依赖必须先在本地把轮子备好：

```bash
# 本地
pip download -d /tmp/whl '<pkg>==<version>'        # 纯 sdist 包（没有 wheel）还要带编译工具链
scp /tmp/whl/* root@10.0.2.131:/opt/wheelhouse/

# 服务器
cd /opt/genesis-harness
.venv/bin/pip install --no-index --find-links=/opt/wheelhouse '<pkg>==<version>'
systemctl restart octop
```

本次安装 `crcmod` 就是 sdist，在服务器上现场编译的。

---

## 4. 踩坑清单（都是本次真实踩到的）

1. **解压路径**：必须在 `cd /opt/genesis-harness` 之后 `tar -xzf`，不要 `tar -xzf ... -C /opt`，否则会多出一层 `/opt/src/octop/dashboard`。
2. **tar 时间戳告警**：`tar: ... 时间戳是未来的 N 秒之后` 无害（服务器时钟比本机慢约 30 秒），不影响文件内容。
3. **前端哈希**：每次构建 `app-entry.<hash>.js` 都会变；哈希没变说明没发布成功，先看服务器上的 `index.html`。
4. **重启有冷启动时间**：`systemctl restart` 后约 20 秒才监听成功；curl 要重试几次，别 sleep 2 秒就断言失败。
5. **浏览器缓存**：旧 `index.html` 被缓存时页面仍是老版本；用第 1.4 步的哈希校验 + 强制刷新（Cmd+Shift+R）。
6. **没有外网源**：服务器 `pip install` 必须带 `--no-index --find-links=/opt/wheelhouse`。
7. **不要用 git 覆盖**：部署内容必须来自本地当前工作区（含未提交改动），不要 `git clone`/`git reset --hard` 原始仓库。
8. **本地 dev 与线上共用同一个 PG schema**（`genesis_harness`）：本地后端(:8088)/前端(:5173) 与线上同时跑会互相写库，发布期间建议只留一个。
9. **服务以 root 运行**、`deploy/octop.env` 权限 0600：已知待整改项（改非 root 用户、改密钥托管）。
10. **`OCTOP_HOME` 不能放在 `/root` 下**：服务以 root 跑时默认 `OCTOP_HOME=~/.octop=/root/.octop`，而 `/root/` 在工作区路径白名单的拒绝前缀里（`src/octop/infra/gateway/media/backend_files.py` 的 `_DENIED_HOST_DOWNLOAD_PREFIXES`），结果是**所有** agent 的工作区读写接口一律 403 FORBIDDEN（`/api/agents/<id>/workspace/tree`、文件下载等）。本次已把 `OCTOP_HOME` 迁到 `/var/lib/octop`（原目录打包备份在 `/var/backups/genesis-harness/`）。
11. **`agents.config_json.workspace_dir` 是绝对路径，换机器/换实例必须清掉**：本地 Mac 上创建的 agent 会把 `/Users/<你>/.octop/agents/<id>` 写进库，部署到 Linux 后该路径不存在 → 同样 403。清空该字段后各实例按自己的 `OCTOP_HOME` 推导（`{OCTOP_HOME}/agents/<id>`），可跨机器复用同一套库。
12. **库里其它 `/root/.octop` 引用**：`threads.artifacts` 里存的是产物绝对路径，换 `OCTOP_HOME` 时要一起 `replace('/root/.octop', '<新路径>')`；`trajectory_events` / `thread_messages` 是历史日志，改不改都不影响功能。

---

## 5. 回滚

- 前端：把上一次那份 `dash.tgz` 按 1.3 步骤重新解压 + 重启。
- 后端：把上一版源码 tar 覆盖回去 + 重启。
- 依赖：`pip install --no-index --find-links=/opt/wheelhouse '<pkg>==<旧版本>'`。

---

## 6. 发布检查清单

- [ ] 本地构建/测试通过（前端 `npm run build`，后端 `uv run pytest`）
- [ ] tar 包只包含需要发布的目录
- [ ] 服务器在 `/opt/genesis-harness` 下解压
- [ ] `systemctl is-active octop` = active，`/api/health` = 200
- [ ] 前端：bundle 哈希已变化
- [ ] 浏览器实际看一眼（必要时截图留档）
