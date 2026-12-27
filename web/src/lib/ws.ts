import { HostSocketClient, type WsConnectionStatus } from '@musedesk/core';

export type { WsConnectionStatus };
export const hostWS = new HostSocketClient();
