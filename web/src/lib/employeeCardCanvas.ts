import { GRADS, type ShareableEmployeePayload } from '@musedesk/core';
import {
  buildOfficialSkillsSvg,
  buildRedLinesBoxSvg,
  buildStrengthChipsSvg,
  escapeXml,
  measureVisualUnits,
  sanitizeFilenamePart,
  truncateUnits,
  wrapText,
} from './employeeCardLayout';

export interface RenderEmployeeCardSvgOptions {
  locale: string;
}

const CARD_FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Helvetica Neue', sans-serif";

/**
 * Pure client-side 420x520 Apple-style SVG employee card renderer.
 * Zero external fonts or remote image URLs; all dynamic text is strictly XML-escaped.
 */
export function renderEmployeeCardSvg(
  draft: ShareableEmployeePayload,
  opts: RenderEmployeeCardSvgOptions,
): string {
  const isZh = opts.locale === 'zh-CN';
  const [g0, g1] = GRADS[((draft.grad ?? 0) % GRADS.length + GRADS.length) % GRADS.length];

  const avatarChar = escapeXml(Array.from((draft.name || 'AI').trim())[0] || 'A');
  const nameText = escapeXml(truncateUnits(draft.name || 'AI 员工', 18));
  const roleText = escapeXml(truncateUnits(draft.role || (isZh ? 'AI 员工' : 'AI Employee'), 28));
  const summaryLines = wrapText(
    draft.summary || (isZh ? '已配置清晰的工作规程与专业能力。' : 'Configured with clear rules and domain skills.'),
    34,
    3,
  );
  const strengths = (draft.strengths || []).slice(0, 4);
  const redLines = (draft.redLines || []).slice(0, 3);
  const skills = (draft.officialSkills || []).slice(0, 4);
  const extraSkills = Math.max(0, (draft.officialSkills || []).length - skills.length);

  const strengthChipsSvg = buildStrengthChipsSvg(strengths, CARD_FONT_STACK);
  const { svg: redLinesSvg, nextSkillsY } = buildRedLinesBoxSvg(redLines, strengths.length > 0, isZh, CARD_FONT_STACK);
  const skillsSvg = buildOfficialSkillsSvg(skills, extraSkills, nextSkillsY, opts.locale, CARD_FONT_STACK);

  const footerText = escapeXml(
    isZh
      ? 'MuseDesk · 粘贴口令 10 秒复刻同款 AI 员工'
      : 'MuseDesk · Paste code to clone this AI employee in 10s',
  );
  const nameUnits = measureVisualUnits(draft.name || 'AI 员工');
  const aiBadgeX = Math.min(358, 112 + Math.round(Math.min(nameUnits, 18) * 11.5) + 10);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="520" viewBox="0 0 420 520" role="img" aria-label="${nameText}">`,
    `<defs>`,
    `<linearGradient id="md-top-band" x1="0%" y1="0%" x2="100%" y2="100%">`,
    `<stop offset="0%" stop-color="${g0}" stop-opacity="0.18" />`,
    `<stop offset="100%" stop-color="${g1}" stop-opacity="0.16" />`,
    `</linearGradient>`,
    `<linearGradient id="md-avatar-grad" x1="0%" y1="0%" x2="100%" y2="100%">`,
    `<stop offset="0%" stop-color="${g0}" />`,
    `<stop offset="100%" stop-color="${g1}" />`,
    `</linearGradient>`,
    `<clipPath id="md-card-clip"><rect x="1" y="1" width="418" height="518" rx="28" /></clipPath>`,
    `</defs>`,
    `<g clip-path="url(#md-card-clip)">`,
    `<rect x="0" y="0" width="420" height="520" fill="#ffffff" />`,
    `<rect x="0" y="0" width="420" height="96" fill="url(#md-top-band)" />`,
    `<text x="392" y="34" text-anchor="end" font-size="12" font-weight="700" fill="#5e6373" letter-spacing="0.4" font-family="${CARD_FONT_STACK}">MuseDesk</text>`,
    `<circle cx="64" cy="96" r="34" fill="url(#md-avatar-grad)" stroke="#ffffff" stroke-width="4" />`,
    `<text x="64" y="106" text-anchor="middle" font-size="26" font-weight="700" fill="#ffffff" font-family="${CARD_FONT_STACK}">${avatarChar}</text>`,
    `<text x="112" y="108" font-size="21" font-weight="700" fill="#14161f" font-family="${CARD_FONT_STACK}">${nameText}</text>`,
    `<rect x="${aiBadgeX}" y="92" width="26" height="17" rx="6" fill="#f2f3f7" stroke="rgba(20,22,31,0.12)" />`,
    `<text x="${aiBadgeX + 13}" y="104" text-anchor="middle" font-size="10" font-weight="700" fill="#5e6373" font-family="${CARD_FONT_STACK}">AI</text>`,
    `<text x="112" y="130" font-size="13" font-weight="500" fill="#5e6373" font-family="${CARD_FONT_STACK}">${roleText}</text>`,
    ...summaryLines.map(
      (line, idx) =>
        `<text x="28" y="${168 + idx * 20}" font-size="13" fill="#14161f" font-family="${CARD_FONT_STACK}">${escapeXml(line)}</text>`,
    ),
    ...strengthChipsSvg,
    redLinesSvg,
    ...skillsSvg,
    `<rect x="0" y="466" width="420" height="54" fill="#f7f8fa" />`,
    `<line x1="0" y1="466" x2="420" y2="466" stroke="rgba(20,22,31,0.06)" />`,
    `<circle cx="34" cy="493" r="8" fill="#eaf3ff" />`,
    `<path d="M34 488.5 L38 490.5 V493.5 C38 495.8 36.2 497.5 34 498.2 C31.8 497.5 30 495.8 30 493.5 V490.5 Z" fill="#0071e3" />`,
    `<text x="50" y="497" font-size="11.5" font-weight="600" fill="#3a3f4b" font-family="${CARD_FONT_STACK}">${footerText}</text>`,
    `</g>`,
    `<rect x="1" y="1" width="418" height="518" rx="28" fill="none" stroke="rgba(20,22,31,0.08)" stroke-width="1.5" />`,
    `</svg>`,
  ].join('');
}

/**
 * Pure local 2x Canvas (840x1040) PNG export from an SVG employee card.
 * Performs zero network requests and revokes all created object URLs.
 */
export async function downloadEmployeeCardPng(svgMarkup: string, employeeName: string): Promise<void> {
  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to render card SVG into image'));
      el.src = svgUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = 840;
    canvas.height = 1040;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, 840, 1040);

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('PNG export failed'));
      }, 'image/png');
    });

    const pngUrl = URL.createObjectURL(pngBlob);
    try {
      const link = document.createElement('a');
      link.href = pngUrl;
      link.download = `musedesk-card-${sanitizeFilenamePart(employeeName)}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setTimeout(() => URL.revokeObjectURL(pngUrl), 1500);
    }
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
