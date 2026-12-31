import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, '..');
const distDir = path.join(webRoot, 'dist');
const ssrDir = path.join(webRoot, 'dist-ssr');
const siteOrigin = 'https://musedesk.cc';

function escapeHtmlAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXml(value) {
  return escapeHtmlAttr(value).replace(/'/g, '&apos;');
}

function buildHeadTags(page, serializeJsonLdSafe) {
  const tags = [
    `<meta name="robots" content="${escapeHtmlAttr(page.robots)}" />`,
    `<link rel="canonical" href="${escapeHtmlAttr(page.canonical)}" />`,
  ];
  for (const alt of page.alternates || []) {
    tags.push(
      `<link rel="alternate" hreflang="${escapeHtmlAttr(alt.hreflang)}" href="${escapeHtmlAttr(alt.href)}" />`,
    );
  }
  for (const graph of page.jsonLd || []) {
    tags.push(`<script type="application/ld+json">${serializeJsonLdSafe(graph)}</script>`);
  }
  return tags.join('\n    ');
}

function applyTemplate(template, page, serializeJsonLdSafe) {
  const escapedTitle = escapeHtmlAttr(page.title);
  const escapedDesc = escapeHtmlAttr(page.description);
  const escapedCanon = escapeHtmlAttr(page.canonical);
  const escapedImg = escapeHtmlAttr(page.ogImage);

  let out = template;
  out = out.replace(/<html lang="[^"]*">/, `<html lang="${escapeHtmlAttr(page.lang)}">`);
  out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapedTitle}</title>`);
  out = out.replace(
    /<meta\s+name="description"[\s\S]*?\/>/,
    `<meta name="description" content="${escapedDesc}" />`,
  );
  out = out.replace(
    /<meta\s+property="og:url"[\s\S]*?\/>/,
    `<meta property="og:url" content="${escapedCanon}" />`,
  );
  out = out.replace(
    /<meta\s+property="og:title"[\s\S]*?\/>/,
    `<meta property="og:title" content="${escapedTitle}" />`,
  );
  out = out.replace(
    /<meta\s+property="og:description"[\s\S]*?\/>/,
    `<meta property="og:description" content="${escapedDesc}" />`,
  );
  out = out.replace(
    /<meta\s+property="og:image"[\s\S]*?\/>/,
    `<meta property="og:image" content="${escapedImg}" />`,
  );
  out = out.replace(
    /<meta\s+name="twitter:title"[\s\S]*?\/>/,
    `<meta name="twitter:title" content="${escapedTitle}" />`,
  );
  out = out.replace(
    /<meta\s+name="twitter:description"[\s\S]*?\/>/,
    `<meta name="twitter:description" content="${escapedDesc}" />`,
  );
  out = out.replace(
    /<meta\s+name="twitter:image"[\s\S]*?\/>/,
    `<meta name="twitter:image" content="${escapedImg}" />`,
  );

  const injectedHead = buildHeadTags(page, serializeJsonLdSafe);
  out = out.replace('</head>', `    ${injectedHead}\n  </head>`);
  if (page.html) {
    out = out.replace('<div id="root"></div>', `<div id="root">${page.html}</div>`);
  }
  return out;
}

function writeFileEnsureDir(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function buildSitemapXml(entries, buildAlternateLinks) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
  ];
  for (const entry of entries) {
    const loc = `${siteOrigin}${entry.path}`;
    lines.push('  <url>');
    lines.push(`    <loc>${escapeXml(loc)}</loc>`);
    if (entry.lastModified) {
      lines.push(`    <lastmod>${escapeXml(entry.lastModified)}</lastmod>`);
    }
    const alts = buildAlternateLinks(entry.path, entry.locale, entry.alternatePath);
    for (const alt of alts) {
      lines.push(
        `    <xhtml:link rel="alternate" hreflang="${escapeXml(alt.hreflang)}" href="${escapeXml(alt.href)}" />`,
      );
    }
    lines.push('  </url>');
  }
  lines.push('</urlset>');
  return `${lines.join('\n')}\n`;
}

async function main() {
  const templatePath = path.join(distDir, 'index.html');
  if (!fs.existsSync(templatePath)) {
    throw new Error(`[prerender] Missing client bundle template: ${templatePath}`);
  }
  const ssrEntryPath = path.join(ssrDir, 'entry-server.js');
  if (!fs.existsSync(ssrEntryPath)) {
    throw new Error(`[prerender] Missing SSR bundle: ${ssrEntryPath}`);
  }

  const baseTemplate = fs.readFileSync(templatePath, 'utf8');
  const ssrMod = await import(pathToFileURL(ssrEntryPath).href);
  const wave = process.env.SEO_RELEASE_WAVE === 'W1' ? 'W1' : 'all';

  // 1. Render all 6 public showcase entry points (/, /zh, /use-cases, /zh/use-cases, /vs, /zh/vs)
  //    with real SSR HTML while keeping /assets/index-*.js intact.
  const showcasePaths = ['/', '/zh', '/use-cases', '/zh/use-cases', '/vs', '/zh/vs'];
  for (const showcasePath of showcasePaths) {
    const rendered = ssrMod.renderSeoRoute(showcasePath);
    if (!rendered.html || rendered.html.trim().length < 200) {
      throw new Error(`[prerender] Empty SSR HTML for showcase route: ${showcasePath}`);
    }
    const outPath = showcasePath === '/'
      ? templatePath
      : path.join(distDir, showcasePath.replace(/^\/+/, ''), 'index.html');
    writeFileEnsureDir(outPath, applyTemplate(baseTemplate, rendered, ssrMod.serializeJsonLdSafe));
  }

  // 2. Render all public SEO doc & guides index routes
  const seoRoutes = ssrMod.getPrerenderRoutes(wave);
  for (const route of seoRoutes) {
    const rendered = ssrMod.renderSeoRoute(route.path);
    const rel = route.path.replace(/^\/+/, '');
    const outPath = path.join(distDir, rel, 'index.html');
    writeFileEnsureDir(outPath, applyTemplate(baseTemplate, rendered, ssrMod.serializeJsonLdSafe));
  }

  // 4. Generate dist/app/index.html with noindex, nofollow
  const appHtml = baseTemplate.replace(
    '</head>',
    '    <meta name="robots" content="noindex, nofollow" />\n  </head>',
  );
  writeFileEnsureDir(path.join(distDir, 'app', 'index.html'), appHtml);

  // 5. Generate dist/404.html
  const notFoundPage = ssrMod.renderSeoRoute('/404');
  writeFileEnsureDir(
    path.join(distDir, '404.html'),
    applyTemplate(baseTemplate, notFoundPage, ssrMod.serializeJsonLdSafe),
  );

  // 6. Generate dist/sitemap.xml and dist/llms-full.txt
  const { homeRoutes, seoRoutes: sitemapSeoRoutes } = ssrMod.getSitemapRoutes(wave);
  const sitemapXml = buildSitemapXml([...homeRoutes, ...sitemapSeoRoutes], ssrMod.buildAlternateLinks);
  writeFileEnsureDir(path.join(distDir, 'sitemap.xml'), sitemapXml);
  writeFileEnsureDir(path.join(distDir, 'llms-full.txt'), ssrMod.buildLlmsFullText(wave));

  // 7. Verify static SEO assets & clean dist-ssr
  for (const required of ['robots.txt', 'llms.txt', 'sitemap.xml', 'llms-full.txt', '404.html']) {
    if (!fs.existsSync(path.join(distDir, required))) {
      throw new Error(`[prerender] Expected output missing: dist/${required}`);
    }
  }
  fs.rmSync(ssrDir, { recursive: true, force: true });
  console.log(`[prerender] Generated ${seoRoutes.length + showcasePaths.length} public pages + app/index.html + 404.html + sitemap.xml + llms-full.txt (wave=${wave})`);
}

main().catch((err) => {
  fs.rmSync(ssrDir, { recursive: true, force: true });
  console.error(err);
  process.exit(1);
});
