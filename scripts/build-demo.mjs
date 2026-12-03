#!/usr/bin/env node
// Renders scripts/demo-showcase.html deterministically via headless Chromium
// into docs/demo.mp4 (1280x720 30fps), docs/demo-poster.jpg, and optionally docs/demo.gif.
//
// Usage:
//   node scripts/build-demo.mjs --live-dir <dir> --preview <outDir>
//   node scripts/build-demo.mjs --live-dir <dir> [--fps 30] [--duration 32]
//
// If --live-dir is omitted, live frames are extracted from --raw-mp4 (default: git f9f2ee0:docs/demo.mp4).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    fps: 30,
    duration: 32,
    liveDir: null,
    rawMp4: null,
    previewDir: null,
    outMp4: path.join(ROOT, 'docs/demo.mp4'),
    outPoster: path.join(ROOT, 'docs/demo-poster.jpg'),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fps') opts.fps = Number(argv[++i]);
    else if (a === '--duration') opts.duration = Number(argv[++i]);
    else if (a === '--live-dir') opts.liveDir = path.resolve(argv[++i]);
    else if (a === '--raw-mp4') opts.rawMp4 = path.resolve(argv[++i]);
    else if (a === '--preview') opts.previewDir = path.resolve(argv[++i]);
    else if (a === '--out') opts.outMp4 = path.resolve(argv[++i]);
    else if (a === '--poster') opts.outPoster = path.resolve(argv[++i]);
  }
  return opts;
}

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [
    'playwright',
    path.join(os.homedir(), '.local/share/mise/installs/playwright/latest/node_modules/playwright'),
  ];
  for (const c of candidates) {
    try {
      return require(c);
    } catch {}
  }
  throw new Error('Could not resolve playwright module');
}

function findChromiumExecutable() {
  for (const bin of ['/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(bin)) return bin;
  }
  return undefined;
}

function ensureLiveFrames(opts) {
  if (opts.liveDir && fs.existsSync(opts.liveDir)) {
    const count = fs.readdirSync(opts.liveDir).filter(f => f.endsWith('.jpg')).length;
    if (count > 0) return { dir: opts.liveDir, count, cleanup: null };
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-demo-live-'));
  let rawMp4 = opts.rawMp4;
  if (!rawMp4) {
    rawMp4 = path.join(tmp, 'raw.mp4');
    const buf = execFileSync('git', ['show', 'f9f2ee0:docs/demo.mp4'], { cwd: ROOT, maxBuffer: 20 * 1024 * 1024 });
    fs.writeFileSync(rawMp4, buf);
  }
  const liveDir = path.join(tmp, 'live');
  fs.mkdirSync(liveDir, { recursive: true });
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-i', rawMp4,
    '-filter_complex', [
      '[0:v]trim=start=13.2:duration=3.0,setpts=(PTS-STARTPTS)/1.6667,fps=30,scale=1160:632:flags=lanczos[v1]',
      '[0:v]trim=start=24.0:duration=5.2,setpts=(PTS-STARTPTS)/2.0,fps=30,scale=1160:632:flags=lanczos[v2]',
      '[0:v]trim=start=32.0:duration=8.4,setpts=(PTS-STARTPTS)/4.0,fps=30,scale=1160:632:flags=lanczos[v3]',
      '[v1][v2][v3]concat=n=3:v=1:a=0[out]',
    ].join(';'),
    '-map', '[out]', '-q:v', '3', path.join(liveDir, 'f_%04d.jpg'),
  ]);
  const count = fs.readdirSync(liveDir).filter(f => f.endsWith('.jpg')).length;
  return { dir: liveDir, count, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.css': 'text/css',
  '.js': 'application/javascript',
};

function startServer(liveDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      let filePath = null;
      if (urlPath === '/' || urlPath === '/index.html') {
        filePath = path.join(ROOT, 'scripts/demo-showcase.html');
      } else if (urlPath.startsWith('/docs/')) {
        filePath = path.join(ROOT, urlPath.slice(1));
      } else if (urlPath.startsWith('/live/')) {
        filePath = path.join(liveDir, path.basename(urlPath));
      }
      if (!filePath || !fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { chromium } = loadPlaywright();
  const live = ensureLiveFrames(opts);
  const { server, baseUrl } = await startServer(live.dir);

  let browser;
  try {
    const executablePath = findChromiumExecutable();
    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: ['--no-sandbox', '--disable-gpu-sandbox', '--font-render-hinting=none'],
    });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await page.goto(baseUrl + '/', { waitUntil: 'networkidle' });
    await page.evaluate(async (count) => {
      await document.fonts.ready;
      await Promise.all(Array.from(document.images).map(img => img.decode().catch(() => {})));
      await window.preloadLiveFrames(count);
    }, live.count);

    const cdp = await context.newCDPSession(page);

    if (opts.previewDir) {
      fs.mkdirSync(opts.previewDir, { recursive: true });
      const samples = [0.0, 2.0, 4.4, 7.6, 14.8, 17.4, 19.6, 22.0, 24.2, 26.8, 30.8];
      for (const t of samples) {
        await page.evaluate((time) => window.renderAt(time), t);
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
        const name = `t_${t.toFixed(1).replace('.', '_')}.png`;
        fs.writeFileSync(path.join(opts.previewDir, name), Buffer.from(data, 'base64'));
      }
      console.log(`Saved ${samples.length} preview frames to ${opts.previewDir}`);
      return;
    }

    const totalFrames = Math.round(opts.duration * opts.fps);
    const ff = spawn('ffmpeg', [
      '-v', 'error', '-y',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-framerate', String(opts.fps),
      '-i', '-',
      '-c:v', 'libx264',
      '-preset', 'slow',
      '-crf', '21',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      opts.outMp4,
    ], { stdio: ['pipe', 'inherit', 'inherit'] });

    const ffDone = new Promise((resolve, reject) => {
      ff.on('exit', code => code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}`)));
      ff.on('error', reject);
    });

    const t0 = Date.now();
    for (let i = 0; i < totalFrames; i++) {
      const t = i / opts.fps;
      await page.evaluate((time) => window.renderAt(time), t);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 95 });
      const buf = Buffer.from(data, 'base64');
      if (i === 0) {
        fs.writeFileSync(opts.outPoster, buf);
      }
      if (!ff.stdin.write(buf)) {
        await new Promise(r => ff.stdin.once('drain', r));
      }
      if ((i + 1) % 120 === 0 || i + 1 === totalFrames) {
        const sec = ((Date.now() - t0) / 1000).toFixed(1);
        console.log(`Rendered ${i + 1}/${totalFrames} frames (${sec}s)`);
      }
    }
    ff.stdin.end();
    await ffDone;
    const sizeMB = (fs.statSync(opts.outMp4).size / 1024 / 1024).toFixed(2);
    console.log(`Wrote ${opts.outMp4} (${sizeMB} MB) and ${opts.outPoster}`);
  } finally {
    if (browser) await browser.close();
    server.close();
    if (live.cleanup) live.cleanup();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
