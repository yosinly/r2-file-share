# Security Policy

## Reporting a vulnerability

请勿在公开 Issue、讨论区或 Pull Request 中发布密码、Cookie、访问令牌、Cloudflare API Token 或可被利用的漏洞细节。

请通过维护者的私下联系方式报告安全问题：`[请填写私下联系方式]`。

## Deployment checklist

- 将 `ADMIN_PASS` 配置为 Worker Secret，不要写入源码、README、截图或提交记录。
- 使用独立且高强度的管理员密码，并保护 Cloudflare 账号与 R2 权限。
- 保持 R2 Bucket 私有，除非你明确需要公开访问。
- 不要把真实用户文件、提取码或个人数据提交到仓库。
- 在公开部署前审查访问控制、上传限制、有效期校验和滥用防护。
