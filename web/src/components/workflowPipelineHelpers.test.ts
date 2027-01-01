import { describe, expect, it } from 'vitest';
import {
  formatWorkflowStepTitle,
  getNextWorkflowGateMode,
  getWorkflowStepClasses,
  isWorkflowStepClickable,
  isWorkflowStepFocused,
  resolveWorkflowHandoffConnector,
} from './workflowPipelineHelpers';

describe('workflowPipelineHelpers', () => {
  it('classifies clickable and focused workflow step statuses', () => {
    expect(isWorkflowStepClickable('done')).toBe(true);
    expect(isWorkflowStepClickable('waiting_approval')).toBe(true);
    expect(isWorkflowStepClickable('blocked')).toBe(true);
    expect(isWorkflowStepClickable('running')).toBe(false);
    expect(isWorkflowStepClickable('pending')).toBe(false);

    expect(isWorkflowStepFocused('running')).toBe(true);
    expect(isWorkflowStepFocused('waiting_approval')).toBe(true);
    expect(isWorkflowStepFocused('blocked')).toBe(true);
    expect(isWorkflowStepFocused('done')).toBe(false);
    expect(isWorkflowStepFocused('pending')).toBe(false);
  });

  it('computes step density/status classes and formatted titles across all 5 states', () => {
    expect(getWorkflowStepClasses('pending', true).densityCls).toContain('max-w-[164px]');
    expect(getWorkflowStepClasses('running', true).densityCls).toContain('max-w-[216px]');
    expect(getWorkflowStepClasses('running', false).pillCls).toContain('bg-[var(--accent-soft)]');
    expect(getWorkflowStepClasses('waiting_approval', false).pillCls).toContain('#fef3c7');
    expect(getWorkflowStepClasses('blocked', false).pillCls).toContain('#fee2e2');
    expect(getWorkflowStepClasses('done', false).pillCls).toContain('bg-emerald-500/12');
    expect(getWorkflowStepClasses('pending', false).pillCls).toContain('bg-[var(--fill-2)]');

    expect(formatWorkflowStepTitle(0, 'PRD', 'PM', 'Product')).toBe('1. PRD · PM (Product)');
    expect(formatWorkflowStepTitle(2, 'QA', 'Tester')).toBe('3. QA · Tester');
  });

  it('resolves handoff light-rail colors, done/idle arrows, and gate mode toggling', () => {
    expect(resolveWorkflowHandoffConnector('done', 'running')).toMatchObject({
      kind: 'active_rail',
      stroke: '#0a84ff',
      state: 'running',
    });
    expect(resolveWorkflowHandoffConnector('done', 'waiting_approval')).toMatchObject({
      kind: 'active_rail',
      stroke: '#f59e0b',
      state: 'waiting_approval',
    });
    expect(resolveWorkflowHandoffConnector('done', 'blocked')).toMatchObject({
      kind: 'active_rail',
      stroke: '#ef4444',
      state: 'blocked',
    });
    expect(resolveWorkflowHandoffConnector('done', 'done')).toEqual({ kind: 'done_arrow' });
    expect(resolveWorkflowHandoffConnector('running', 'pending')).toEqual({ kind: 'idle_arrow' });

    expect(getNextWorkflowGateMode('checkpoint')).toBe('auto');
    expect(getNextWorkflowGateMode('auto')).toBe('checkpoint');
  });
});
