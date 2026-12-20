# R2 文件分享云盘

**推荐仓库名称：** `r2-file-share`  
**项目定位：** 基于 Cloudflare Workers + R2 的轻量文件分享工具。

一个基于 **Cloudflare Workers + Cloudflare R2** 的轻量文件分享云盘。项目以单个 Worker 脚本为核心，提供后台文件管理、上传、分享链接、提取码和有效期设置。

> 这是个人部署型项目。部署者需要自行准备 Cloudflare 账号、Workers 和 R2 Bucket，并承担自己的存储、请求及流量费用。

## 功能

- 后台登录与文件列表
- 上传文件到 Cloudflare R2
- 为分享链接设置提取码
- 设置文件有效期字段
- 搜索文件、复制分享链接、修改分享设置和删除文件
- 粉白色页面与磨砂玻璃风格

## 技术与依赖

- Cloudflare Workers（模块语法）
- Cloudflare R2
- Animate.css 4.1.1（通过 CDN 加载）

## 部署

### 1. 创建 R2 Bucket

在 Cloudflare Dashboard 中进入 **R2 Object Storage**，创建一个 Bucket。记下 Bucket 名称。

### 2. 创建 Worker 并绑定 R2

本仓库的 Worker 代码位于 `src/index.js`。项目建议仓库名称：`r2-file-share`。

使用 Wrangler 部署时：

1. 将 `wrangler.toml.example` 复制为 `wrangler.toml`。
2. 将 `bucket_name` 改成你刚创建的 R2 Bucket 名称。
3. 安装并登录 Wrangler：

   ```bash
   npm install -D wrangler
   npx wrangler login
   ```

4. 设置管理员密码（命令会提示输入，不要把密码写进源码或提交到 Git）：

   ```bash
   npx wrangler secret put ADMIN_PASS
   ```

5. 部署：

   ```bash
   npx wrangler deploy
   ```

如果使用 Cloudflare Dashboard 在线编辑器部署，请将 `src/index.js` 内容粘贴到 Worker，并在 **Settings → Bindings** 中添加 R2 Bucket：

- Variable name：`BUCKET`
- R2 Bucket：选择刚创建的 Bucket

然后在 **Settings → Variables and Secrets** 中添加 Secret：

- Name：`ADMIN_PASS`
- Value：自行设置的强密码

### 3. 后台入口

默认后台路径为：

```text
/admin-login
```

可在 `src/index.js` 顶部的 `CONFIG.ADMIN_PATH` 修改。修改后请记住新的路径。

## 上传大小限制

**当前源码没有自行设置单文件大小上限。** 实际上传先经过 Worker，因此通常由 Cloudflare 域名所在套餐的最大请求体限制决定：

| Cloudflare 域名套餐 | Worker 入站请求体上限 |
|---|---:|
| Free | 100 MB |
| Pro | 100 MB |
| Business | 200 MB |
| Enterprise | 最高可自行调整至 5 GB |

注意：这是整个 HTTP 请求体上限，不是纯文件大小；上传使用 `multipart/form-data`，还会包含表单边界和其他字段。因此文件本身必须略小于上述数值。对 Free/Pro 部署，建议把单个文件控制在 **90 MB 左右或更小**，不要把 100 MB 当作可稳定上传的文件大小。超出请求体上限时，Cloudflare 通常会返回 `413 Request entity too large`。

R2 存储本身的限制更高：单次单段上传上限为 **5 GiB**，对象最大可达 **5 TiB**；但本项目目前通过 Worker 接收完整表单，再调用一次 `BUCKET.put()`，没有实现客户端直传或 R2 分片上传，所以不能直接享受 R2 的大对象上限。要支持更大的文件，需要另外实现 R2 预签名直传或 Multipart Upload。

以上限制以 Cloudflare 官方文档为准：

- [Workers Limits](https://developers.cloudflare.com/workers/platform/limits/)
- [R2 Limits](https://developers.cloudflare.com/r2/platform/limits/)

## 当前版本需要留意的事项

- **有效期尚未真正拦截下载：** 当前代码会保存有效期时间并在后台列表显示，但下载接口尚未检查是否过期。因此目前不能把它视为可靠的自动过期删除/失效功能。公开部署前建议补上服务端校验。
- **提取码以 R2 对象自定义元数据形式保存：** 请保护好 R2 管理权限和 Cloudflare 账号，不要向不可信人员开放 Bucket 管理权限。
- 当前版本未实现 R2 Multipart Upload；较大的文件会受到 Worker 入站请求体上限影响。
- 请使用 HTTPS 部署，并为 `ADMIN_PASS` 设置独立、足够强的密码。
- `ADMIN_PATH` 只是后台入口路径，不是身份验证措施；不要把它当成密码的替代品。
- 部署者应自行评估访问控制、滥用防护、备份和费用风险。

## 开源协议

本项目采用 MIT License，具体条款见根目录 `LICENSE`。发布前请将其中的版权持有人占位符替换为你实际使用的作者名或 GitHub ID。只有在你拥有或已取得项目代码授权的前提下，才能为相应代码授予该许可证；第三方组件仍受其各自许可证约束。

## 免责声明

本软件按“现状”提供，不提供任何明示或默示担保。部署者应自行确认其存储和分享内容合法，并自行承担部署、使用、数据丢失、费用和安全风险。
