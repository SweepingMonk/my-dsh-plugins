import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'esbuild';

const execFileAsync = promisify(execFile);
const testDir = dirname(fileURLToPath(import.meta.url));
const packageDir = resolve(testDir, '..');
const fontFamily = '"PingFang SC", sans-serif';

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = [];
  if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else if (process.platform === 'linux') {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  } else if (process.platform === 'win32') {
    if (process.env.PROGRAMFILES) candidates.push(join(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'));
    if (process.env['PROGRAMFILES(X86)']) candidates.push(join(process.env['PROGRAMFILES(X86)'], 'Google/Chrome/Application/chrome.exe'));
  }
  return candidates.find(existsSync);
}

function decodeHtml(text: string): string {
  return text.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"').replaceAll('&#39;', "'");
}

const chromePath = findChrome();

test('real Chrome renders and finalizes every example in light and dark', {
  timeout: 60000,
  skip: chromePath ? false : 'Chrome not found; set CHROME_PATH to run the browser smoke test',
}, async t => {
  assert.ok(chromePath, 'Chrome not found; set CHROME_PATH to run the browser smoke test');
  const markdown = await readFile(join(packageDir, 'example.md'), 'utf8');
  const samples = [...markdown.matchAll(/```mermaid\n([\s\S]*?)```/g)]
    .map(match => match[1].trim())
    .filter(code => !code.startsWith('>') && code !== 'not-a-valid-diagram');
  assert.ok(samples.length >= 20, 'example.md should cover the built-in diagram families');

  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'markdown-mermaid-smoke-'));
  try {
    const runnerSource = `
      import { diagramConfig } from '../src/diagram-theme.ts';
      import { finalizeDiagramSvg } from '../src/diagram-svg.ts';

      const samples = ${JSON.stringify(samples)};
      const fontFamily = ${JSON.stringify(fontFamily)};
      const mermaid = globalThis.mermaid;
      const report = { results: [], errors: [] };

      (async () => {
        try {
          mermaid.initialize({ startOnLoad: false });
          for (const dark of [false, true]) {
            for (const [index, code] of samples.entries()) {
              try {
                const type = mermaid.detectType(code);
                const config = diagramConfig({ type, dark, fontFamily });
                mermaid.initialize(config);
                const rendered = await mermaid.render('smoke-' + dark + '-' + index, code);
                const finalized = finalizeDiagramSvg(rendered, config);
                const host = document.createElement('div');
                host.innerHTML = finalized;
                document.getElementById('out').appendChild(host);
                const svg = host.querySelector('svg');
                const viewBox = svg.getAttribute('viewBox').trim().split(/[\\s,]+/u).map(Number);
                const first = svg.firstElementChild;
                const fonts = [...new Set([...svg.querySelectorAll('text, tspan')]
                  .filter(element => element.textContent.trim())
                  .map(element => getComputedStyle(element).fontFamily))];
                const markerCount = svg.querySelectorAll('marker, .marker').length;
                let openFlowArrows = 0;
                let filledPointArrows = 0;
                let markerStyles = 0;
                if (['flowchart-v2', 'flowchart-elk', 'block'].includes(rendered.diagramType)) {
                  for (const marker of svg.querySelectorAll('g.edgePaths path.marker')) {
                    const d = marker.getAttribute('d') || '';
                    if (/^M[^A-Za-z]+L[^A-Za-z]+L[^A-Za-z]+$/.test(d)
                      && marker.getAttribute('fill') === 'none'
                      && marker.getAttribute('stroke') !== 'none') openFlowArrows += 1;
                    if (/^M[^A-Za-z]+L[^A-Za-z]+L[^A-Za-z]+Z$/.test(d)) {
                      if (marker.getAttribute('fill') === 'none') openFlowArrows += 1;
                      else filledPointArrows += 1;
                    }
                  }
                  for (const marker of svg.querySelectorAll('g.edgePaths path.marker[fill="none"]')) {
                    if (getComputedStyle(marker).strokeWidth === '2px') markerStyles += 1;
                  }
                }
                report.results.push({
                  dark, type: rendered.diagramType, index,
                  unchanged: finalized === rendered.svg,
                  hasCanvas: first?.localName === 'rect' && first.getAttribute('rx') === '10'
                    && first.getAttribute('fill') === config.themeVariables.background,
                  intrinsic: Number(svg.getAttribute('width')) === viewBox[2]
                    && Number(svg.getAttribute('height')) === viewBox[3],
                  fonts, markerCount, openFlowArrows, filledPointArrows, markerStyles,
                  styleElements: svg.querySelectorAll('style').length,
                });
              } catch (error) {
                report.errors.push({ dark, index, message: String(error?.stack || error) });
              }
            }
          }
        } catch (error) {
          report.errors.push({ message: String(error?.stack || error) });
        }
        document.getElementById('report').textContent = JSON.stringify(report);
        document.body.dataset.done = 'true';
      })();
    `;
    const bundled = await build({
      stdin: { contents: runnerSource, resolveDir: testDir, sourcefile: 'diagram-svg-browser-smoke.js', loader: 'js' },
      bundle: true, format: 'iife', platform: 'browser', target: 'es2022', write: false, logLevel: 'silent',
    });
    const runnerPath = join(temporaryDirectory, 'runner.js');
    const mermaidPath = join(packageDir, 'node_modules/mermaid/dist/mermaid.min.js');
    await writeFile(runnerPath, bundled.outputFiles[0].text);
    const html = `<!doctype html>
      <html><head><meta charset="utf-8"></head><body><div id="out"></div><pre id="report"></pre>
      <script src="${pathToFileURL(mermaidPath).href}"></script>
      <script src="${pathToFileURL(runnerPath).href}"></script></body></html>`;
    const pagePath = join(temporaryDirectory, 'page.html');
    await writeFile(pagePath, html);

    const { stdout, stderr } = await execFileAsync(chromePath, [
      '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-background-networking',
      '--disable-dev-shm-usage', `--user-data-dir=${join(temporaryDirectory, 'profile')}`,
      '--virtual-time-budget=30000', '--dump-dom', pathToFileURL(pagePath).href,
    ], { timeout: 50000, maxBuffer: 64 * 1024 * 1024 });
    const match = stdout.match(/<pre id="report">([\s\S]*?)<\/pre>/u);
    assert.ok(match, `Chrome produced no report. stderr tail: ${stderr.slice(-500)}`);
    assert.ok(/<body[^>]*data-done="true"/u.test(stdout), 'browser smoke test did not finish');
    interface SvgReportResult {
      dark: boolean;
      type: string;
      index: number;
      unchanged: boolean;
      hasCanvas: boolean;
      intrinsic: boolean;
      fonts: string[];
      markerCount: number;
      openFlowArrows: number;
      filledPointArrows: number;
      markerStyles: number;
      styleElements: number;
    }
    const report = JSON.parse(decodeHtml(match[1])) as {
      results: SvgReportResult[];
      errors: unknown[];
    };
    assert.deepEqual(report.errors, []);
    assert.equal(report.results.length, samples.length * 2);

    const failed = report.results.filter(result => result.unchanged || !result.hasCanvas || !result.intrinsic);
    assert.deepEqual(failed, []);
    assert.ok(report.results.every(result => result.fonts.every(font => font.includes('PingFang SC'))));

    assert.ok(report.results.every(result => result.styleElements === 0));
    assert.ok(report.results.some(result => result.markerCount > 0));
    const flows = report.results.filter(result =>
      ['flowchart-v2', 'flowchart-elk', 'block'].includes(result.type));
    assert.ok(flows.length > 0 && flows.some(result => result.openFlowArrows > 0));
    assert.ok(flows.every(result => result.filledPointArrows === 0));
    assert.ok(flows.every(result => result.openFlowArrows === 0 || result.markerStyles > 0));
    assert.equal(new Set(report.results.map(result => result.type)).size, 23);
    t.diagnostic(`${samples.length * 2} renders, ${report.results.reduce((sum, r) => sum + r.markerCount, 0)} markers, `
      + `${report.results.reduce((sum, r) => sum + r.openFlowArrows, 0)} open arrows, `
      + `${report.results.length} canvases`);
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});
