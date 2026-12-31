import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { GenesisPendingFile } from '@/lib/genesisDraft';
import { type Locale, useI18nStore } from '@/lib/i18n';
import { TalentGenesisBox, type TalentGenesisBoxProps } from './TalentGenesisBox';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const noop = () => {};

function baseProps(overrides: Partial<TalentGenesisBoxProps> = {}): TalentGenesisBoxProps {
  return {
    prereqReady: true,
    prompt: '',
    restoredHint: false,
    files: [],
    fileError: '',
    onChangePrompt: noop,
    onAddFiles: noop,
    onRemoveFile: noop,
    onClearGenesisInput: noop,
    onStartCreateGenesis: noop,
    onOpenImportCode: noop,
    ...overrides,
  };
}

function makeFile(id: string, name: string, size: number): GenesisPendingFile {
  return { id, name, size, ext: '.md', file: {} as File };
}

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('TalentGenesisBox (pure Node renderToStaticMarkup)', () => {
  it('renders empty state with inspiration chips and disabled submit button', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(<TalentGenesisBox {...baseProps()} />);
    expect(html).toContain('data-testid="talent-genesis-box"');
    expect(html).toContain('data-testid="talent-genesis-input"');
    expect(html).toContain('data-testid="talent-file-input"');
    expect(html).toContain('data-testid="talent-open-import-btn"');
    expect(html).toContain('灵感试试：');
    expect(html).not.toContain('>清空<');
    expect(html).toMatch(/data-testid="talent-start-genesis"[^>]*\bdisabled=""/);
  });

  it('renders files, file counter, clear button, error alert, restored hint, and prereq lock', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const files = [makeFile('f1', 'sop.md', 2048), makeFile('f2', 'brief.txt', 512)];

    const activeHtml = renderToStaticMarkup(
      <TalentGenesisBox {...baseProps({ prompt: '跨境增长分析师', files, prereqReady: true })} />,
    );
    expect(activeHtml).not.toContain('灵感试试：');
    expect(activeHtml).toContain('data-testid="talent-file-chip"');
    expect(activeHtml).toContain('sop.md');
    expect(activeHtml).toContain('2/5');
    expect(activeHtml).toContain('>清空<');
    expect(activeHtml).not.toMatch(/data-testid="talent-start-genesis"[^>]*\bdisabled=""/);

    const blockedHtml = renderToStaticMarkup(
      <TalentGenesisBox
        {...baseProps({
          prompt: '跨境增长分析师',
          restoredHint: true,
          fileError: '单份文件超出 10 MB 上限',
          prereqReady: false,
        })}
      />,
    );
    expect(blockedHtml).toContain('data-testid="talent-file-error"');
    expect(blockedHtml).toContain('单份文件超出 10 MB 上限');
    expect(blockedHtml).toContain('已恢复你刚才写的员工描述');
    expect(blockedHtml).toMatch(/data-testid="talent-start-genesis"[^>]*\bdisabled=""/);
  });
});
