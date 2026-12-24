import { motion } from 'framer-motion';
import { Code2, Database, EyeOff, HardDrive, KeyRound, Lock, ShieldCheck, Wifi } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';

export function PrivacyShowcase() {
  const { pick } = useT();

  const localVaultItems = [
    { icon: Code2, label: pick('源代码与 Git 仓库', 'Source Code & Git Repos', 'ソースコード・Git', '소스 코드 & Git') },
    { icon: Database, label: pick('全部聊天与历史索引 (SQLite)', 'All Chat & History Index (SQLite)', '全チャット履歴 (SQLite)', '전체 대화 & 기록 (SQLite)') },
    { icon: KeyRound, label: pick('三端 API Key 与登录凭证', 'CLI API Keys & OAuth Tokens', 'APIキー・認証情報', 'CLI API 키 & 로그인 토큰') },
    { icon: HardDrive, label: pick('文档与截图附件原文件', 'Docs & Screenshot Attachments', 'ドキュメント・画像', '문서 & 스크린샷 파일') },
  ];

  const guarantees = [
    {
      icon: EyeOff,
      badge: pick('0 字节正文落盘', '0 Bytes Stored', '0バイト保存', '0바이트 저장'),
      title: pick('不存储任何用户对话与代码', 'Zero User Data Stored in Cloud', '会話・コードはクラウド非保存', '대화·코드 클라우드 미저장'),
      desc: pick(
        '云端数据库里根本没有消息表、代码表或附件表；中继层纯透传不留正文缓存。',
        'Our cloud DB has zero tables for chats, code, or attachments — relay frames pass through without content storage.',
        'クラウドDBに会話・コード・添付テーブル自体が存在せず、中継も本文を保持しません。',
        '클라우드 DB에 대화·코드·첨부 테이블 자체가 없으며 릴레이도 본문을 보관하지 않습니다.',
      ),
    },
    {
      icon: KeyRound,
      badge: pick('密钥永不出机', 'Local Credentials', 'ローカル認証', '로컬 자격증명'),
      title: pick('你的登录态与密钥 100% 留在本机', 'API Keys Never Leave Your Machine', 'APIキーは端末外に出ない', 'API 키는 절대 기기 밖으로 나가지 않음'),
      desc: pick(
        'Claude Code、Codex、Antigravity 全部在本机执行，MuseDesk 从不索要你的大模型 API Key。',
        'All three AI terminals run locally on your machine using your own logins — MuseDesk never asks for your LLM keys.',
        '3つのAIはあなたの端末上で直接動作し、MuseDeskがAPIキーを要求することは一切ありません。',
        '3개 AI 터미널은 내 기기에서 직접 실행되며, MuseDesk는 LLM API 키를 요구하지 않습니다.',
      ),
    },
    {
      icon: Wifi,
      badge: pick('零入站端口', 'Zero Open Ports', 'ポート開放不要', '인바운드 포트 0'),
      title: pick('仅 443 出站加密通道', 'Outbound-Only :443 TLS Tunnel', '443番アウトバウンドTLSのみ', '443 아웃바운드 TLS 전용'),
      desc: pick(
        '6MB 静态守护进程主动外连，无需公网 IP、无需路由器映射，穿透公司与家庭内网更安全。',
        'The 6MB static Go daemon dials outbound over HTTPS/WSS :443 — no public IP, no firewall holes, strict CSWSH origin checks.',
        '6MBの静的バイナリが443番で外向き接続。固定IPやポート開放は一切不要です。',
        '6MB 정적 바이너리가 443 포트로만 아웃바운드 연결하여 공인 IP나 포트 포워딩이 필요 없습니다.',
      ),
    },
    {
      icon: ShieldCheck,
      badge: pick('开源可审计', 'Open-Source Auditable', 'オープンソース監査可能', '오픈소스 감사 가능'),
      title: pick('代码公开透明，随时 3 分钟私有自建', '100% Auditable & Self-Hostable', '完全透明・3分でセルフホスト', '100% 공개 감사 & 3분 셀프호스팅'),
      desc: pick(
        '本机守护进程与自建中继全量开源可审计；对合规要求极高的团队，可一行 Docker 部署到内网。',
        'Inspect every line of node/ and relay/ on GitHub, or deploy your own private server with Docker Compose in 3 minutes.',
        'GitHubで全コードを監査可能。Docker Composeで3分で自社サーバーに構築できます。',
        'GitHub에서 전체 코드를 감사하거나 Docker Compose로 3분 만에 자체 서버에 구축할 수 있습니다.',
      ),
    },
  ];

  return (
    <section id="privacy" className="py-24 sm:py-28" data-chapter="privacy" data-mood="blue">
      <div className="mx-auto max-w-[1180px] px-5 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <span
              className="mb-4 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-semibold"
              style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
            >
              <ShieldCheck size={14} />
              {pick('零数据留存 · 隐私与安全架构', 'Zero-Data-Retention Privacy & Security', 'ゼロデータ保持・プライバシー設計', '제로 데이터 보관 · 보안 아키텍처')}
            </span>
            <h2 className="text-[clamp(32px,4.6vw,54px)] leading-[1.1] font-bold tracking-[-0.035em]">
              {pick('我们不存你的代码，', 'Your code and chats', 'コードも会話も、', '당신의 코드와 대화는')}
              <br />
              {pick('也不存你的任何对话。', 'never live on our servers.', 'サーバーに一切残りません。', '서버에 절대 저장되지 않습니다.')}
            </h2>
          </div>
          <p className="max-w-[44ch] text-[15px] leading-relaxed text-[var(--ink-2)]">
            {pick(
              '云端只负责身份鉴权与加密信令转发；所有源码、历史记录、文档与 AI 密钥 100% 留在你自己的硬盘里。',
              'The cloud relay only authenticates devices and forwards TLS frames. Every repo, chat, document, and API key stays strictly on your own disk.',
              'クラウドは認証とTLS中継のみ担当。コード・履歴・文書・キーは100%あなたの端末内に留まります。',
              '클라우드는 인증과 TLS 중계만 담당하며 모든 코드·대화·문서·키는 100% 내 기기에만 보관됩니다.',
            )}
          </p>
        </div>

        {/* Visual Data Boundary Diagram */}
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={APPLE_SPRING}
          className="mt-10 grid items-stretch gap-4 rounded-[32px] p-5 shadow-[0_26px_70px_-28px_rgba(0,0,0,0.18)] lg:grid-cols-[1.15fr_0.7fr_1.15fr] lg:p-6"
          style={{ background: 'var(--mood-surface)' }}
        >
          {/* Local Vault */}
          <div className="flex flex-col justify-between rounded-[24px] bg-emerald-500/[0.07] p-5 ring-1 ring-emerald-500/20">
            <div>
              <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                <Lock size={12} />
                {pick('你的开发机 · 100% 本地保险库', 'Your Dev Machine · 100% Local Vault', 'あなたの端末 · 100%ローカル保管', '내 개발 머신 · 100% 로컬 보관')}
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {localVaultItems.map(({ icon: Icon, label }) => (
                  <div
                    key={label}
                    className="flex items-center gap-2.5 rounded-2xl px-3.5 py-3 text-xs font-semibold"
                    style={{ background: 'var(--mood-surface)' }}
                  >
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                      <Icon size={14} />
                    </span>
                    <span className="leading-snug">{label}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-4 font-mono text-[11.5px] text-emerald-700/80 dark:text-emerald-300/80">
              ~/.musedesk/data/node.db · 0 bytes synced to cloud DB
            </div>
          </div>

          {/* Stateless Pipe */}
          <div className="flex flex-col items-center justify-center rounded-[24px] p-5 text-center" style={{ background: 'var(--mood-block)' }}>
            <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--mood-accent-soft)] text-[var(--mood-accent)]">
              <ShieldCheck size={24} />
            </div>
            <div className="mt-3 text-sm font-bold">{pick('无状态加密转发管道', 'Stateless TLS Relay', 'ステートレスTLS中継', '무상태 TLS 릴레이')}</div>
            <div className="mt-1 font-mono text-xs text-[var(--ink-2)]">WSS :443 · TLS 1.3</div>
            <div className="mt-3 flex flex-wrap justify-center gap-1.5 text-[11px] font-semibold">
              <span className="rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-emerald-700 dark:text-emerald-300">
                {pick('零正文落盘', 'No DB Storage', 'DB非保存', 'DB 미저장')}
              </span>
              <span className="rounded-full bg-sky-500/12 px-2.5 py-0.5 text-sky-700 dark:text-sky-300">
                {pick('零内容缓存', 'No Content Cache', '本文キャッシュなし', '본문 캐시 없음')}
              </span>
            </div>
          </div>

          {/* Cloud Minimal Metadata */}
          <div className="flex flex-col justify-between rounded-[24px] p-5 ring-1 ring-black/6 dark:ring-white/10" style={{ background: 'var(--mood-block)' }}>
            <div>
              <div className="mb-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold text-[var(--ink-2)]" style={{ background: 'var(--mood-surface)' }}>
                {pick('云端仅保存的极简元数据', 'Only Minimal Metadata on Cloud', 'クラウド側の最小メタデータのみ', '클라우드에 저장되는 최소 메타데이터')}
              </div>
              <ul className="space-y-2 text-xs text-[var(--ink-2)]">
                <li className="flex items-center justify-between rounded-xl px-3 py-2" style={{ background: 'var(--mood-surface)' }}>
                  <span className="font-semibold text-[var(--ink)]">{pick('账号与套餐状态', 'Account & Plan Tier', 'アカウント・プラン', '계정 & 플랜')}</span>
                  <span className="font-mono text-[11px]">email · hash</span>
                </li>
                <li className="flex items-center justify-between rounded-xl px-3 py-2" style={{ background: 'var(--mood-surface)' }}>
                  <span className="font-semibold text-[var(--ink)]">{pick('已配对主机标识', 'Paired Host Metadata', 'ホスト識別情報', '페어링 호스트 정보')}</span>
                  <span className="font-mono text-[11px]">name · tokenHash</span>
                </li>
                <li className="flex items-center justify-between rounded-xl px-3 py-2" style={{ background: 'var(--mood-surface)' }}>
                  <span className="font-semibold text-[var(--ink)]">{pick('每日轮次计数（不含内容）', 'Daily Turn Counter (No Text)', '日次回数のみ（本文なし）', '일일 횟수 카운트 (본문 제외)')}</span>
                  <span className="font-mono text-[11px]">date · count</span>
                </li>
              </ul>
            </div>
            <div className="mt-4 text-[11.5px] font-medium text-[var(--ink-2)]">
              {pick('开源自建版连账号表都没有，纯单机 Token 即可运行。', 'Self-hosted OSS stores zero user accounts — single static token only.', 'オープンソース版はアカウント表すら不要です。', '오픈소스 셀프호스팅은 계정 테이블조차 없습니다.')}
            </div>
          </div>
        </motion.div>

        {/* 4 Guarantees Grid */}
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {guarantees.map((g, idx) => {
            const Icon = g.icon;
            return (
              <motion.div
                key={g.title}
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ ...APPLE_SPRING, delay: idx * 0.05 }}
                className="rounded-[24px] p-5 shadow-[0_14px_36px_-22px_rgba(0,0,0,0.16)]"
                style={{ background: 'var(--mood-surface)' }}
              >
                <div className="mb-3 flex items-center justify-between">
                  <span
                    className="inline-flex h-10 w-10 items-center justify-center rounded-2xl"
                    style={{ background: 'var(--mood-accent-soft)', color: 'var(--mood-accent)' }}
                  >
                    <Icon size={19} />
                  </span>
                  <span className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]" style={{ background: 'var(--mood-block)' }}>
                    {g.badge}
                  </span>
                </div>
                <h3 className="text-[15.5px] leading-snug font-bold tracking-tight">{g.title}</h3>
                <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-2)]">{g.desc}</p>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
