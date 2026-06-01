import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';

const scriptPath = fileURLToPath(new URL('../docker/40-runtime-config.sh', import.meta.url));
const tempDirs = [];

function makeTempOutputPath() {
  const dir = mkdtempSync(join(tmpdir(), 'worldview-runtime-config-'));
  tempDirs.push(dir);
  return join(dir, 'runtime-config.js');
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('runtime config shell script hardening', () => {
  it('strips CR/LF and prevents quote-breakout injection in generated JS', () => {
    const outputPath = makeTempOutputPath();
    const wsPayload = "ws://example\n'; alert(1); '\r\\path\\segment";
    const expectedWs = wsPayload.replace(/[\n\r]/g, '');

    const result = spawnSync('sh', [scriptPath], {
      env: {
        ...process.env,
        WORLDVIEW_RUNTIME_CONFIG_PATH: outputPath,
        WORLDVIEW_WS_URL: wsPayload,
      },
      encoding: 'utf8',
    });

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');

    const output = readFileSync(outputPath, 'utf8');
    expect(output).toContain('window.__WORLDVIEW_CONFIG__ = {');
    expect(output).toContain('WORLDVIEW_WS_URL');

    let alertCalled = false;
    const sandbox = {
      window: {},
      alert: () => {
        alertCalled = true;
      },
    };

    runInNewContext(output, sandbox);

    expect(alertCalled).toBe(false);
    expect(sandbox.window.__WORLDVIEW_CONFIG__.WORLDVIEW_WS_URL).toBe(expectedWs);
    expect(sandbox.window.__WORLDVIEW_CONFIG__.WORLDVIEW_WS_URL).not.toMatch(/[\n\r]/);
  });
});
