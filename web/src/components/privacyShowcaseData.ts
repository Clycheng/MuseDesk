export type PrivacyIconKey = 'code' | 'database' | 'key' | 'hardDrive' | 'eyeOff' | 'wifi' | 'shield';
export type PickFourLangFn = (zh: string, en: string, ja?: string, ko?: string) => string;

export interface PrivacyLocalVaultItem {
  iconKey: PrivacyIconKey;
  label: string;
}

export interface PrivacyGuaranteeItem {
  iconKey: PrivacyIconKey;
  badge: string;
  title: string;
  desc: string;
}

export interface CloudMetadataRow {
  label: string;
  schema: string;
}

export interface ImageStreamStep {
  title: string;
  subtitle: string;
  titleCls: string;
}

export function buildPrivacyLocalVaultItems(pick: PickFourLangFn): PrivacyLocalVaultItem[] {
  return [
    { iconKey: 'code', label: pick('源代码与 Git 仓库', 'Source Code & Git Repos', 'ソースコード・Git', '소스 코드 & Git') },
    { iconKey: 'database', label: pick('全部聊天与历史索引 (SQLite)', 'All Chat & History Index (SQLite)', '全チャット履歴 (SQLite)', '전체 대화 & 기록 (SQLite)') },
    { iconKey: 'key', label: pick('三端 API Key 与登录凭证', 'CLI API Keys & OAuth Tokens', 'APIキー・認証情報', 'CLI API 키 & 로그인 토큰') },
    { iconKey: 'hardDrive', label: pick('文档与截图附件原文件', 'Docs & Screenshot Attachments', 'ドキュメント・画像', '문서 & 스크린샷 파일') },
  ];
}

export function buildPrivacyGuarantees(pick: PickFourLangFn): PrivacyGuaranteeItem[] {
  return [
    {
      iconKey: 'eyeOff',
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
      iconKey: 'key',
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
      iconKey: 'wifi',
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
      iconKey: 'shield',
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
}

export function buildCloudMetadataRows(pick: PickFourLangFn): CloudMetadataRow[] {
  return [
    { label: pick('账号与套餐状态', 'Account & Plan Tier', 'アカウント・プラン', '계정 & 플랜'), schema: 'email · hash' },
    { label: pick('已配对主机标识', 'Paired Host Metadata', 'ホスト識別情報', '페어링 호스트 정보'), schema: 'name · tokenHash' },
    { label: pick('每日轮次计数（不含内容）', 'Daily Turn Counter (No Text)', '日次回数のみ（本文なし）', '일일 횟수 카운트 (본문 제외)'), schema: 'date · count' },
  ];
}

export function buildImageStreamSteps(pick: PickFourLangFn): ImageStreamStep[] {
  return [
    { title: `1. ${pick('点开图片', 'Click Image')}`, subtitle: pick('聊天路径 / 相册抽屉', 'Chat pill / Drawer'), titleCls: 'text-sky-500' },
    { title: `2. ${pick('加密直读', 'TLS Stream')}`, subtitle: pick('仅限图片 · ≤12MB', 'Images only · ≤12MB'), titleCls: 'text-indigo-500' },
    { title: `3. ${pick('关闭即焚', 'Zero Trace')}`, subtitle: pick('云端/本地零复制', 'No copies left'), titleCls: 'text-emerald-600 dark:text-emerald-400' },
  ];
}
