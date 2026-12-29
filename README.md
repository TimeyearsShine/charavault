# CharaVault · 角色素材库

管理多角色人设图、立绘、语音、场景的自建素材库。部署在你自己的服务器上，电脑和手机用浏览器登录即可多端同步。每个文件可以选择存在 **服务器** 或 **百度网盘**。

## 功能

- **作品 IP → 角色 / 精灵 文件夹结构**：
  - 作品 IP（如「鸣潮」）下可以建 **角色** 和 **精灵**，还能放设定资料等公共素材
  - **角色**文件夹自带固定分区：四视图 / 身体部位细节 / 表情差分 / 语音 / 角色立绘 / 其他，打开角色就能一页看全
  - **皮肤分支**：每个角色默认是「原皮」，可以再添加皮肤（如「夏日泳装」），每个皮肤都有一整套分区；上传自动命名为 `角色名_皮肤名_分区_01`，网盘目录为 `作品/角色/皮肤/分区/`
  - **精灵**（如「奇波」）和 **场景**（如「阿特拉斯咖啡店」）没有分区，按名称建文件夹，直接把图拖进去就行
  - 角色分区还包括 **武器**、**道具**
  - 把文件拖到哪个分区就直接传到哪个分区；已有素材也可以拖到别的分区 / 角色上
  - 存到百度网盘时，网盘目录同样按 `作品/角色/分区/` 整理
- **角色主页**：每个角色有封面、代表色、人设设定文字，以及该角色的全部素材
- **正方形封面**：角色 / 精灵 / 作品 / 皮肤都能单独上传封面，内置裁剪框（拖动定位、滚轮缩放），作品页以正方形角色卡展示
- **传素材时不打扰**：页面原地更新，已有图片不重载、滚动位置不变；切换页面时封面贯穿过渡（系统开启「减少动态效果」时自动关闭动画）
- **BGM 专栏**：侧栏单独一栏，可自建分类；歌单式列表，连续播放、上一首 / 下一首；拖入总文件夹时按子文件夹自动分类；网盘和本地目录为 `BGM/分类/曲名`
- **字体库**：侧栏单独一栏，支持 TTF / OTF / TTC；自动识别字体名和字重，同家族收成一组，识别不准的可手动分组（拖拽、批量、重命名）；可输入文字预览；桌面客户端一键安装到当前用户（可设为上传后自动安装），剪辑软件里直接选用；网盘和本地目录为 `字体/`
- **语音表格与批量导入**：文件名形如 `角色_05s_01_日常代表.wav` 的语音按「风格 × 时长」排成表格；把「按角色分好的总文件夹」拖进作品页即可一次导入到各角色（自动跳过 txt / csv 和已传过的文件）
- **分类 + 标签 + 角色** 三种维度组织素材（一张图可以属于多个角色）；注册时自动建好「人设图 / 立绘 / 表情差分 / 语音 / 参考资料」
- **双存储**：上传时选择存服务器或直传百度网盘；已有素材可随时互相转存
- **从百度网盘导入**：浏览网盘目录，把已有文件直接加入素材库（只建索引，不重复占空间）
- **多端实时同步**：一台设备上的修改会实时推送到其他已登录的设备
- 瀑布流浏览、缩略图大小调节、大图浏览、语音直接播放
- 拖拽上传、Ctrl+V 粘贴上传、拖拽素材到左侧角色 / 分类上快速归类
- 多选批量操作（Ctrl / Shift 点击）、回收站、评分、收藏、备注、搜索
- 深色 / 浅色主题，适配手机

缩略图始终保存在服务器上，所以即使原文件存在百度网盘，浏览列表也很快；只有查看原图、播放语音时才会从网盘取文件（由服务器转发）。

## 桌面客户端（Windows / macOS）

`desktop/` 目录是基于 Electron 的桌面版，界面直接连接你部署好的服务器，数据照样多端同步。桌面版额外支持：

- **把素材直接拖出窗口**：像 Eagle 一样，按住图片 / 语音拖到微信、QQ、Photoshop、剪映或文件夹里即可使用（多选可一起拖）
- **Ctrl+C 复制**：图片复制为图像，可直接粘贴进聊天框 / PS；语音等其他文件在 Windows 上复制为文件，可在文件夹里粘贴
- **本地素材库（一键下载 / 自动下载）**：在「设置 → 本地素材库」选一个文件夹，一键把全部素材按 `作品/角色/皮肤/分区/文件名` 下载到电脑；开启自动下载后，新素材会自动下载。之后查看、播放、拖出、复制都直接读本地文件，不再从服务器或网盘读取
- 详情面板「更多 → 在文件夹中显示」
- 菜单「文件 → 更换服务器地址」

下载：在本仓库的 **Releases** 页面下载 `CharaVault-Setup-x.y.z.exe`（Windows）或 `.dmg`（macOS）。首次打开时输入服务器地址（例如 `https://vault.example.com`）并登录即可。

> 安装包没有代码签名：Windows 可能提示“已保护你的电脑”，点「更多信息 → 仍要运行」；macOS 需在「系统设置 → 隐私与安全性」中允许打开。

**自己打包：**

```bash
cd desktop
npm install
node node_modules/electron/install.js   # npm 11 默认不执行安装脚本时，手动下载 Electron
npm start                               # 开发运行
npm run dist:win                        # 生成 dist/CharaVault-Setup-x.y.z.exe
```

**自动发布：** 推送 `v` 开头的标签（如 `git tag v1.0.1 && git push origin v1.0.1`），GitHub Actions 会自动打包 Windows / macOS 安装包和服务端压缩包，并发布到 Releases。

> 拖出、复制功能依赖网页端代码，服务器也需要更新到同一版本。

## 环境要求

- Node.js **22.13 或更高**（使用 Node 自带的 SQLite，不需要编译任何原生模块）
- 任意 Linux / Windows 服务器

## 部署

```bash
# 1. 把 CharaVault 文件夹上传到服务器，例如 /opt/charavault
cd /opt/charavault
npm install --omit=dev

# 2. 创建配置
cp config.example.json config.json
nano config.json        # 修改 publicUrl、端口、百度网盘参数

# 3. 启动
npm start
```

浏览器打开 `http://服务器IP:8080`，**第一个注册的账号**就是你的账号。注册完自己的账号后，建议把 `config.json` 里的 `allowRegister` 改为 `false` 并重启服务，防止别人注册。

### 长期运行（任选其一）

**pm2：**

```bash
npm i -g pm2
pm2 start server/index.js --name charavault
pm2 save && pm2 startup
```

**systemd**（`/etc/systemd/system/charavault.service`）：

```ini
[Unit]
Description=CharaVault
After=network.target

[Service]
WorkingDirectory=/opt/charavault
ExecStart=/usr/bin/node server/index.js
Restart=always
User=www-data

[Install]
WantedBy=multi-user.target
```

### Nginx 反向代理 + HTTPS（推荐）

```nginx
server {
    listen 443 ssl;
    server_name vault.example.com;
    # ssl_certificate ...; ssl_certificate_key ...;

    client_max_body_size 1024m;          # 允许大文件上传

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
    location /api/events {               # 实时同步需要关闭缓冲
        proxy_pass http://127.0.0.1:8080;
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
```

使用域名后，记得把 `config.json` 的 `publicUrl` 改为 `https://vault.example.com`。

## 配置说明（config.json）

| 字段 | 说明 |
|---|---|
| `port` | 监听端口，默认 8080 |
| `host` | 监听地址，默认 `0.0.0.0`；用 Nginx 反代时建议设为 `127.0.0.1`，只允许本机访问 |
| `publicUrl` | 外部访问地址，用于生成百度授权回调地址，**必须与浏览器里访问的地址一致** |
| `dataDir` | 数据目录（数据库、服务器存储的文件、缩略图），默认 `./data` |
| `allowRegister` | 是否允许注册新账号（没有任何账号时始终允许注册） |
| `maxUploadMB` | 单文件上传上限（MB） |
| `baidu.appKey` / `baidu.secretKey` | 百度网盘开放平台的应用密钥 |
| `baidu.appName` | 开放平台里的应用名称，文件会存放在网盘的 `/apps/应用名/` 下 |

## 接入百度网盘

1. 打开 [百度网盘开放平台](https://pan.baidu.com/union)，登录后进入「控制台」，完成开发者认证（个人开发者即可）。
2. 创建应用，类型选择「软件」。创建后在应用详情中可以看到 **AppKey** 和 **SecretKey**。
3. 在应用的安全设置里，把「授权回调页 / 回调地址」填写为：
   ```
   {你的 publicUrl}/api/baidu/callback
   ```
   例如 `https://vault.example.com/api/baidu/callback`。部分应用类型只允许填域名，建议使用域名访问。
4. 用管理员账号（第一个注册的账号）登录网页，打开「设置 → 百度网盘」，填写 AppKey、SecretKey、应用名称并保存，立即生效，无需重启。
   （也可以写进 `config.json` 后重启服务；网页里保存的值优先。）
5. 保存后点击「授权绑定」，跳转到百度官方页面授权即可。授权有效期约 30 天，到期前服务器会自动续期。

> 每个账号绑定自己的网盘。上传到网盘的文件保存在 `/apps/应用名/用户名/年-月/` 目录下。
> 按百度开放平台的规则，应用只能写入 `/apps/应用名/` 目录，但可以读取整个网盘，所以「从网盘导入」可以选任意文件夹。
> 普通用户单个分片最大 4MB，程序已经自动分片上传；如果网盘里已有相同文件会直接秒传。

## 备份

只需要备份 `data/` 目录（其中 `vault.db` 是数据库，`files/` 是存在服务器上的文件，`thumbs/` 是缩略图）。网盘里的文件本身就在百度网盘上。

## 目录结构

```
server/            Node.js 服务端
  index.js         启动入口
  routes.js        所有 HTTP 接口 + 实时同步推送
  assets.js        素材查询
  store.js         素材新建 / 转存 / 删除
  baidu.js         百度网盘驱动（授权、分片上传、下载转发、目录浏览）
  auth.js          登录、密码加密、令牌
  db.js            SQLite 数据表
web/               前端（原生 JS，无需构建）
  index.html  style.css  js/app.js  js/dialogs.js  js/lib.js
```

## 快捷键

`/` 搜索 · `空格` 预览 / 播放 · `← →` 切换 · `Delete` 删除 · `Ctrl+A` 全选 · `Esc` 取消选择 · `Ctrl+V` 粘贴上传
