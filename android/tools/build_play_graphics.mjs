// Native SVG exports and presentation frames around verified app captures.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
const require = createRequire(import.meta.url);
const sharp = require(process.env.ZAKI_SHARP_MODULE || 'sharp');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const play = path.join(root, 'android/play');
const graphics = path.join(play, 'graphics');
const listing = path.join(play, 'listing');
await fs.mkdir(path.join(listing, 'phone'), { recursive: true });
await sharp(path.join(graphics, 'icon.svg')).resize(512, 512).ensureAlpha(1)
  .png({ compressionLevel: 9, palette: false }).toFile(path.join(graphics, 'icon-512.png'));
await sharp(path.join(graphics, 'feature.svg')).flatten({ background: '#0B2445' }).removeAlpha()
  .png({ compressionLevel: 9, palette: false }).toFile(path.join(graphics, 'feature-1024x500.png'));
const manifest = JSON.parse(await fs.readFile(path.join(listing, 'screenshots.json'), 'utf8'));
const escape = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const files = [];
for (const item of manifest) {
  const source = path.resolve(play, item.source);
  if (!source.startsWith(play + path.sep)) throw new Error('Capture path outside play materials');
  const meta = await sharp(source).metadata();
  if (meta.width !== 1080 || meta.height !== 1920) throw new Error('Expected a verified 1080x1920 app capture');
  const frame = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920">
    <rect width="1080" height="1920" fill="#EAF3FF"/>
    <g font-family="Segoe UI, Arial, sans-serif">
      <text x="72" y="60" font-size="27" font-weight="700" fill="#286DCF">ZaKi <tspan font-weight="400" fill="#637B99">/ для курьеров</tspan></text>
      <text x="72" y="137" font-size="54" font-weight="700" letter-spacing="-1.4" fill="#112A49">${escape(item.title)}</text>
      <text x="72" y="188" font-size="27" fill="#526D8E">${escape(item.subtitle)}</text>
    </g>
    <rect x="30" y="214" width="1020" height="1641" rx="30" fill="#B6CCE7" opacity=".22"/>
    <rect x="34" y="218" width="1012" height="1633" rx="26" fill="#fff"/>
  </svg>`;
  // Remove only Android status/navigation bars; preserve all app UI and data.
  const ui = await sharp(source).extract({ left: 0, top: 106, width: 1080, height: 1751 })
    .resize({ width: 1000 }).png().toBuffer();
  const dest = path.join(listing, 'phone', item.file);
  await sharp(Buffer.from(frame)).composite([{ input: ui, left: 40, top: 224 }]).removeAlpha()
    .png({ compressionLevel: 9, palette: false }).toFile(dest);
  files.push({ ...item, sha256: crypto.createHash('sha256').update(await fs.readFile(dest)).digest('hex') });
}
const cols = Math.min(3, files.length), tw = 270, th = 480, gap = 24;
const rows = Math.ceil(files.length / cols);
const tiles = await Promise.all(files.map(async (item, i) => ({
  input: await sharp(path.join(listing, 'phone', item.file)).resize(tw, th).png().toBuffer(),
  left: gap + (i % cols) * (tw + gap), top: gap + Math.floor(i / cols) * (th + gap),
})));
await sharp({ create: { width: cols * (tw + gap) + gap, height: rows * (th + gap) + gap, channels: 3, background: '#DCE9F9' } })
  .composite(tiles).png().toFile(path.join(listing, 'preview.png'));
await fs.writeFile(path.join(listing, 'export-manifest.json'), JSON.stringify(files, null, 2) + '\n');
console.log(`Exported icon, feature graphic and ${files.length} phone screenshots.`);
