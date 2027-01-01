import { getOfficialSkillLabel } from '@musedesk/core';

export function escapeXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function charVisualWidth(ch: string): number {
  return (ch.codePointAt(0) ?? 0) > 0x2e7f ? 1.85 : 1;
}

export function measureVisualUnits(text: string): number {
  return Array.from(text).reduce((acc, c) => acc + charVisualWidth(c), 0);
}

export function wrapText(text: string, maxUnits: number, maxLines: number): string[] {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const lines: string[] = [];
  let cur = '';
  let units = 0;
  for (const ch of Array.from(clean)) {
    const w = charVisualWidth(ch);
    if (units + w > maxUnits && cur.length > 0) {
      if (lines.length === maxLines - 1) { lines.push(`${cur.replace(/\s+$/, '')}…`); return lines; }
      lines.push(cur.trimEnd());
      cur = ch.trimStart();
      units = cur ? w : 0;
    } else { cur += ch; units += w; }
  }
  if (cur.trim()) lines.push(cur.trim());
  return lines.slice(0, maxLines);
}

export function truncateUnits(text: string, maxUnits: number): string {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  let cur = '';
  let units = 0;
  for (const ch of Array.from(clean)) {
    const w = charVisualWidth(ch);
    if (units + w > maxUnits) return `${cur.trimEnd()}…`;
    cur += ch;
    units += w;
  }
  return cur;
}

export function sanitizeFilenamePart(name: string): string {
  const clean = String(name || 'employee').trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 32);
  return clean || 'employee';
}

export function buildStrengthChipsSvg(strengths: string[], fontStack: string): string[] {
  let chipX = 28;
  const chipY = 230;
  const out: string[] = [];
  for (const st of strengths) {
    const label = truncateUnits(st, 12);
    const w = Math.max(46, Math.round(measureVisualUnits(label) * 6.4 + 20));
    if (chipX + w > 392) break;
    out.push(
      `<rect x="${chipX}" y="${chipY}" width="${w}" height="24" rx="12" fill="#f2f3f7" />` +
        `<text x="${chipX + w / 2}" y="${chipY + 15.5}" text-anchor="middle" font-size="11" font-weight="600" fill="#3a3f4b" font-family="${fontStack}">${escapeXml(label)}</text>`,
    );
    chipX += w + 8;
  }
  return out;
}

export function buildRedLinesBoxSvg(
  redLines: string[], hasStrengths: boolean, isZh: boolean, fontStack: string,
): { svg: string; nextSkillsY: number } {
  const redBoxY = hasStrengths ? 268 : 234;
  if (redLines.length === 0) return { svg: '', nextSkillsY: redBoxY + 6 };
  const redBoxH = 26 + redLines.length * 22;
  const svg =
    `<rect x="28" y="${redBoxY}" width="364" height="${redBoxH}" rx="14" fill="#f7f8fa" stroke="rgba(20,22,31,0.06)" />` +
    `<text x="42" y="${redBoxY + 19}" font-size="10.5" font-weight="700" fill="#5e6373" font-family="${fontStack}">${escapeXml(isZh ? '核心工作红线' : 'Core Rules')}</text>` +
    redLines
      .map((line, idx) => `<text x="42" y="${redBoxY + 40 + idx * 22}" font-size="11.5" fill="#1f232e" font-family="${fontStack}">• ${escapeXml(truncateUnits(line, 33))}</text>`)
      .join('');
  return { svg, nextSkillsY: redBoxY + redBoxH + 16 };
}

export function buildOfficialSkillsSvg(
  skills: string[], extraSkills: number, skillsY: number, locale: string, fontStack: string,
): string[] {
  if (skills.length === 0 || skillsY + 44 >= 454) return [];
  const isZh = locale === 'zh-CN';
  const out = [`<text x="28" y="${skillsY}" font-size="10.5" font-weight="700" fill="#5e6373" font-family="${fontStack}">${escapeXml(isZh ? '官方专业技能' : 'Official Skills')}</text>`];
  let sx = 28;
  let sy = skillsY + 10;
  const itemsToRender = [...skills.map((id) => getOfficialSkillLabel(id, locale)), ...(extraSkills > 0 ? [`+${extraSkills}`] : [])];
  for (const rawLabel of itemsToRender) {
    const label = truncateUnits(rawLabel, 14);
    const w = Math.max(44, Math.round(measureVisualUnits(label) * 6.4 + 20));
    if (sx + w > 392) { sx = 28; sy += 30; }
    if (sy + 24 > 456) break;
    out.push(
      `<rect x="${sx}" y="${sy}" width="${w}" height="24" rx="12" fill="#eaf3ff" />` +
        `<text x="${sx + w / 2}" y="${sy + 15.5}" text-anchor="middle" font-size="11" font-weight="600" fill="#005bb5" font-family="${fontStack}">${escapeXml(label)}</text>`,
    );
    sx += w + 8;
  }
  return out;
}
