import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSsrLocaleOverride } from '@/lib/i18n';
import { CURATED_EMPLOYEES, HUB_SQUAD_RECIPES } from './hubCatalog';
import {
  HubEmployeesTab,
  HubImportStatusBanner,
  HubSquadsTab,
  isHubImportActionDisabled,
} from './HubCatalogTabs';

describe('HubCatalogTabs & isHubImportActionDisabled (pure Node SSR)', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('disables import actions when host is offline or another import is in flight', () => {
    expect(isHubImportActionDisabled(false, null)).toBe(true);
    expect(isHubImportActionDisabled(true, 'preset-xuzhi')).toBe(true);
    expect(isHubImportActionDisabled(true, null)).toBe(false);
  });

  it('renders missing official skill hints and offline disable state in HubEmployeesTab', () => {
    const sample = CURATED_EMPLOYEES.slice(0, 2);
    const html = renderToStaticMarkup(
      <HubEmployeesTab
        category="all"
        searchQuery=""
        filteredEmployees={sample}
        installedOfficialSkills={new Set(['other-skill'])}
        hostOnline={false}
        importingKey={null}
        onCategoryChange={vi.fn()}
        onSearchChange={vi.fn()}
        onTriggerImport={vi.fn()}
      />,
    );
    expect(html).toContain(`data-testid="hub-emp-card-${sample[0].presetId}"`);
    expect(html).toContain(`data-testid="hub-hire-${sample[0].presetId}"`);
    expect(html).toContain('disabled=""');
    expect(html).toContain('（本机未装）');
  });

  it('renders squad member relay chains and locks buttons while importing in HubSquadsTab', () => {
    const firstRecipe = HUB_SQUAD_RECIPES[0];
    const html = renderToStaticMarkup(
      <HubSquadsTab
        installedOfficialSkills={new Set(['other-skill'])}
        hostOnline
        importingKey={firstRecipe.recipeId}
        onTriggerImport={vi.fn()}
      />,
    );
    expect(html).toContain(`data-testid="hub-squad-card-${firstRecipe.recipeId}"`);
    expect(html).toContain(`data-testid="hub-deploy-squad-${firstRecipe.recipeId}"`);
    expect(html).toContain(firstRecipe.members[0].nameZh);
    expect(html).toContain('disabled=""');
  });

  it('renders error and hub-import-success with warnings in HubImportStatusBanner', () => {
    const errHtml = renderToStaticMarkup(
      <HubImportStatusBanner importError="主机未响应" importResult={null} workspaceName="核心区" onClose={vi.fn()} />,
    );
    expect(errHtml).toContain('主机未响应');
    expect(errHtml).not.toContain('data-testid="hub-import-success"');

    const okHtml = renderToStaticMarkup(
      <HubImportStatusBanner
        importError={null}
        importResult={{ label: '爆款视频团队', createdAgentIds: ['a1', 'a2'], createdGroupIds: ['g1'], warnings: ['已降权为 ask'] }}
        workspaceName="核心区"
        onClose={vi.fn()}
      />,
    );
    expect(okHtml).toContain('data-testid="hub-import-success"');
    expect(okHtml).toContain('爆款视频团队');
    expect(okHtml).toContain('已降权为 ask');
  });
});
