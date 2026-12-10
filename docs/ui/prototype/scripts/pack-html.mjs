import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const scratchDir = process.cwd();
const bundlePath = path.join(scratchDir, 'dist', 'bundle.js');
const cssPath = path.join(scratchDir, 'src', 'styles.css');

const outDir = process.env.PROTOTYPE_OUT_DIR || scratchDir;
const outFile = path.join(outDir, 'billbox-web-a2ui-v1.html');

const bundleCode = fs.readFileSync(bundlePath, 'utf8');
const cssText = fs.readFileSync(cssPath, 'utf8');
const gzBase64 = zlib.gzipSync(Buffer.from(bundleCode, 'utf8'), { level: 9 }).toString('base64');

const html = `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>BillBox Web UI — A2UI v1.0 Prototype</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700;800&family=Baloo+2:wght@600;700;800&family=JetBrains+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${cssText}</style>
</head>
<body>
<div id="root"><div class="bb-boot">Đang giải nén giao diện BillBox A2UI v1.0…</div></div>
<script id="renderer-bundle" type="application/octet-stream">${gzBase64}</script>
<script>
(async () => {
  const data = document.getElementById('renderer-bundle');
  try {
    const raw = atob(data.textContent.trim());
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const script = document.createElement('script');
    script.textContent = await new Response(stream).text();
    document.body.append(script);
    data.remove();
  } catch (err) {
    const root = document.getElementById('root');
    if (root) {
      root.textContent = 'Không thể giải nén prototype BillBox A2UI trên trình xem này.';
    }
    console.error(err);
  }
})();
</script>
</body>
</html>
`;

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, html, 'utf8');

const sizeBytes = Buffer.byteLength(html, 'utf8');
console.log(`Wrote ${outFile} (${sizeBytes} bytes / ${(sizeBytes / 1024).toFixed(1)} KB)`);
if (sizeBytes >= 524288) {
  throw new Error(`Output HTML exceeds 512 KB limit: ${sizeBytes} bytes`);
}
