import { describe, expect, it } from 'vitest';
import { STATUS_LABELS } from './api';

describe('desktop api contract', () => {
  it('maps every sidecar status to a Chinese label', () => {
    expect(STATUS_LABELS.notPaired).toBe('未配对');
    expect(STATUS_LABELS.running).toBe('运行中');
    expect(STATUS_LABELS.externalRunning).toBe('外部节点运行中');
    expect(STATUS_LABELS.crashed).toBe('异常退出');
    expect(STATUS_LABELS.stopped).toBe('已停止');
  });
});
