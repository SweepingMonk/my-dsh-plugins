import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'esbuild';

const execFileAsync = promisify(execFile);
const testDir = dirname(fileURLToPath(import.meta.url));
const packageDir = resolve(testDir, '..');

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

test('real Mermaid initializes once per diagram type and UI environment', {
  timeout: 60000,
  skip: chromePath ? false : 'Chrome not found; set CHROME_PATH to run the browser smoke test',
}, async () => {
  assert.ok(chromePath, 'Chrome not found; set CHROME_PATH to run the browser smoke test');
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'markdown-mermaid-adapter-'));
  try {
    const runnerSource = `
      import { renderSvg } from '../src/diagram-mermaid.ts';

      const report = { checks: [], errors: [] };
      const check = (name, pass, detail = '') => report.checks.push({ name, pass: Boolean(pass), detail });
      const initializeCalls = [];
      const originalInitialize = globalThis.mermaid.initialize;
      globalThis.mermaid.initialize = function (config) {
        initializeCalls.push(config);
        return originalInitialize.call(this, config);
      };
      const version = (revision, dark, fontFamily) => ({ revision, dark, fontFamily });
      let snapshot = version(1, false, 'sans-serif');
      const environment = { getSnapshot: () => snapshot };

      function oneRenderMount() {
        let ticket = null;
        let host = null;
        return function mount(next) {
          if (next) {
            ticket = next;
            host = document.createElement('div');
            host.style.cssText = 'position:absolute;left:-9999px;top:0';
            const container = document.createElement('div');
            host.append(container);
            document.body.append(host);
            next.ref(container);
          } else {
            ticket?.ref(null);
            ticket = null;
            host?.remove();
            host = null;
          }
        };
      }

      async function draw(code, environmentKey = snapshot) {
        return renderSvg({ code, environmentKey, environment, mount: oneRenderMount() },
          () => true, new AbortController().signal);
      }

      function canvasFill(svg) {
        const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
        return root?.localName === 'svg' ? root.firstElementChild?.getAttribute('fill') : null;
      }

      const flow = name => 'flowchart TD\\n ' + name + ' --> B';
      const sequence = 'sequenceDiagram\\n Alice->>Bob: Hello';

      (async () => {
        try {
          check('starts with no Mermaid initialization', initializeCalls.length === 0);
          const first = await draw(flow('A'));
          check('first render bootstraps detectors and applies its config', initializeCalls.length === 2,
            String(initializeCalls.length));
          check('first render returns finalized SVG', typeof first === 'string' && first.includes('<svg'));
          const lightConfig = initializeCalls[initializeCalls.length - 1];
          check('light SVG uses the initialized background',
            canvasFill(first) === lightConfig.themeVariables.background,
            String(canvasFill(first)));

          await draw(flow('C'));
          check('same type, theme and font skips initialize', initializeCalls.length === 2,
            String(initializeCalls.length));

          snapshot = version(2, true, 'sans-serif');
          const dark = await draw(flow('D'));
          const darkConfig = initializeCalls[initializeCalls.length - 1];
          check('theme change initializes again', initializeCalls.length === 3, String(initializeCalls.length));
          check('dark SVG uses the new background',
            darkConfig.themeVariables.background !== lightConfig.themeVariables.background
              && canvasFill(dark) === darkConfig.themeVariables.background);

          const font = '"PingFang SC", sans-serif';
          snapshot = version(3, true, font);
          const fontSvg = await draw(flow('E'));
          check('font change initializes again',
            initializeCalls.length === 4 && initializeCalls[initializeCalls.length - 1].fontFamily === font,
            String(initializeCalls.length));
          check('font change reaches the SVG', fontSvg.includes('PingFang SC'));

          await draw(sequence);
          check('diagram type change initializes again', initializeCalls.length === 5,
            String(initializeCalls.length));
          await draw(sequence);
          check('repeated type after a change skips initialize', initializeCalls.length === 5,
            String(initializeCalls.length));

          const old = snapshot;
          snapshot = version(4, true, font);
          let obsolete = '';
          try { await draw(flow('F'), old); } catch (error) { obsolete = String(error?.message || error); }
          check('an old environment snapshot is rejected', obsolete === 'Obsolete diagram request', obsolete);
          check('rejected request does not initialize', initializeCalls.length === 5,
            String(initializeCalls.length));
        } catch (error) {
          report.errors.push(String(error?.stack || error));
        }
        document.getElementById('report').textContent = JSON.stringify(report);
        document.body.dataset.done = 'true';
      })();
    `;
    const bundled = await build({
      stdin: { contents: runnerSource, resolveDir: testDir, sourcefile: 'diagram-mermaid-browser.js', loader: 'js' },
      bundle: true, format: 'iife', platform: 'browser', target: 'es2022', write: false, logLevel: 'silent',
      plugins: [{
        name: 'mermaid-global',
        setup(buildContext) {
          buildContext.onResolve({ filter: /^mermaid$/ }, () => ({ path: 'mermaid-global', namespace: 'mermaid-global' }));
          buildContext.onLoad({ filter: /.*/, namespace: 'mermaid-global' },
            () => ({ contents: 'export default globalThis.mermaid;', loader: 'js' }));
        },
      }],
    });
    const runnerPath = join(temporaryDirectory, 'runner.js');
    const mermaidPath = join(packageDir, 'node_modules/mermaid/dist/mermaid.min.js');
    await writeFile(runnerPath, bundled.outputFiles[0].text);
    const pagePath = join(temporaryDirectory, 'page.html');
    const html = `<!doctype html>
      <html><body><pre id="report"></pre>
      <script src="${pathToFileURL(mermaidPath).href}"></script>
      <script src="${pathToFileURL(runnerPath).href}"></script></body></html>`;
    await writeFile(pagePath, html);

    const { stdout, stderr } = await execFileAsync(chromePath, [
      '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-background-networking',
      '--disable-dev-shm-usage', `--user-data-dir=${join(temporaryDirectory, 'profile')}`,
      '--virtual-time-budget=30000', '--dump-dom', pathToFileURL(pagePath).href,
    ], { timeout: 50000, maxBuffer: 64 * 1024 * 1024 });
    const match = stdout.match(/<pre id="report">([\s\S]*?)<\/pre>/u);
    assert.ok(match, `Chrome produced no report. stderr tail: ${stderr.slice(-500)}`);
    assert.ok(/<body[^>]*data-done="true"/u.test(stdout), 'browser adapter test did not finish');
    interface AdapterCheck {
      name: string;
      pass: boolean;
      detail: string;
    }
    const report = JSON.parse(decodeHtml(match[1])) as { checks: AdapterCheck[]; errors: unknown[] };
    assert.deepEqual(report.errors, []);
    assert.ok(report.checks.length > 0, 'adapter test recorded no checks');
    assert.deepEqual(report.checks.filter(check => !check.pass), []);
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});
