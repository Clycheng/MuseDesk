# Contributing to MuseDesk / 参与贡献

Thank you for your interest in contributing to **MuseDesk**! We welcome bug fixes, engine driver improvements, UI/UX refinements, and documentation enhancements.

感谢你关注并愿意参与 **MuseDesk** 的共建！欢迎提交 Bug 修复、AI 引擎驱动增强、前端体验优化以及文档改进。

---

## Development Setup / 本地开发

```bash
# 1. Frontend (React 19 + TypeScript + Vite 6 + Tailwind v4)
cd web && npm install && npm run dev

# 2. Cloud server (Go 1.26 + Gin + GORM)
cd cloud && go test -v ./... && go run ./cmd/musedesk-server

# 3. Host daemon (Go 1.26 + Cobra + SQLite)
cd node && go test -v ./... && go run ./cmd/musedesk-node doctor
```

---

## Contributor License Agreement (CLA) / 贡献者许可协议

By submitting a Pull Request, patch, issue comment containing code, or any other contribution ("Contribution") to this repository, you agree to the following terms:

向本仓库提交 Pull Request、补丁或任何代码/文档贡献（以下称“贡献”）即表示你同意以下条款：

1. **Ownership & Authority（原创与授权资格）**：You represent that your Contribution is your original work (or you have sufficient legal rights to submit it), and that submitting it does not violate any third-party intellectual property rights or employment agreements.
2. **Broad Dual-Licensing Grant（双向及商业发行授权）**：You retain copyright ownership of your Contribution, and you hereby grant the MuseDesk copyright holder (**Clycheng / MuseDesk**) a **perpetual, worldwide, non-exclusive, irrevocable, royalty-free, transferable, and sublicensable copyright and patent license** to use, reproduce, modify, distribute, and relicense your Contribution under:
   - the repository's public license ([PolyForm Noncommercial License 1.0.0](./LICENSE)),
   - any future open-source or source-available license chosen by the project, and
   - **proprietary / commercial licenses** (including MuseDesk Cloud and Enterprise editions).
3. **No Obligation（无合并义务）**：Submitting a Contribution does not obligate the maintainers to accept or merge it.

> If you are contributing on behalf of an employer, please ensure you have authorization from your employer before submitting a Pull Request.
