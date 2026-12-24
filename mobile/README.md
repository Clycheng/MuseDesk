# MuseDesk Mobile (Open Source · Expo + React Native)

Official open-source iOS & Android companion app for **MuseDesk**, sharing protocol types, WebSocket relay transport, quota math, and Open-Core plugin contracts from [`@musedesk/core`](../packages/core).

## Features (100% Open Source, Zero User/Payment Bloat)
- **Self-Hosted Direct Connect**: Connect to any self-hosted `musedesk-relay` using server URL + `MUSEDESK_ACCESS_TOKEN` (stored securely in iOS Keychain / Android Keystore via `expo-secure-store`).
- **Dynamic Island Remaining Quota Bar**: Real-time SVG battery-style remaining rings for Claude Code, Codex, and Antigravity (`Gemini / 5h / Claude·GPT` breakdown).
- **Live Streaming Chat & 1-Tap Execution Mode**: Switch between `⚡ 自动` (auto-execute) and `🛡 审批` (manual command approval with haptic feedback & push alerts), or switch AI engines mid-conversation without losing shared context.
- **Historical Session Takeover**: Search, preview, and adopt existing Claude Code / Codex / Antigravity sessions directly from your phone (native resume or cross-engine handoff).
- **Shared Docs Hub**: Read, pin, and create shared Markdown specs visible to all three AI engines.

## Quick Start
```bash
cd mobile
npm install
npx expo start
```
Scan the QR code in Expo Go (iOS / Android), or build standalone native packages with `eas build`.

## Open-Core Plugin Boundary
This open-source app contains **no multi-tenant user accounts, no subscription tiers, and no payment/IAP SDKs**. Commercial distributions inject proprietary `AuthAdapter`, `BillingAdapter`, and custom login/billing screens through `<MuseDeskMobileApp plugins={...} AuthGateComponent={...} />` from a separate private repository.
