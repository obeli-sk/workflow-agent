import { test } from 'node:test';
import { runE2eScript } from './helpers.mjs';

test('browser sessions through obelisknet-local', async () => {
    await runE2eScript('test-e2e-browser.sh');
});
