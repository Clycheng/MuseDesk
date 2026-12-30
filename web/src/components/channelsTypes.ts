export interface ChannelStatusItem {
  kind: 'weixin' | 'feishu';
  enabled: boolean;
  configured: boolean;
  state: 'disabled' | 'disconnected' | 'connecting' | 'connected' | 'error';
  accountLabel?: string;
  detail?: string;
  lastError?: string;
}

export interface ChannelsSnapshot {
  defaultThreadId?: string;
  channels?: ChannelStatusItem[];
  feishu?: {
    enabled: boolean;
    appId: string;
    hasAppSecret: boolean;
    domain: string;
  };
  weixin?: {
    enabled: boolean;
    loggedIn: boolean;
    botId?: string;
    userId?: string;
    baseUrl?: string;
  };
}

export interface WeixinQrData {
  qrcode: string;
  imgUrl: string;
  baseUrl: string;
}

export type WeixinQrState = 'idle' | 'wait' | 'scaned' | 'confirmed' | 'expired' | 'error';

export interface FeishuMsg {
  kind: 'ok' | 'err';
  text: string;
}
