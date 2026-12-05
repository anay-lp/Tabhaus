const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const adv = require(path.resolve(__dirname, '../../dist-electron/modelAdvisor.js'));

const GIB = 1024 ** 3;
const hw = (over) => ({ platform: 'linux', arch: 'x64', osName: 'Linux', cpu: 'CPU', cores: 8, totalMemBytes: 16 * GIB, unifiedMemory: false, gpus: [], freeDiskBytes: 500e9, ...over });
const mac = (gb) => hw({ platform: 'darwin', arch: 'arm64', totalMemBytes: gb * GIB, unifiedMemory: true, gpus: [{ name: 'Apple M3', vramBytes: 0, vendor: 'apple' }] });
const nvidia = (vram, ram = 32) => hw({ platform: 'win32', totalMemBytes: ram * GIB, gpus: [{ name: 'NVIDIA GeForce RTX', vramBytes: vram * GIB, vendor: 'nvidia' }] });
const ids = (a) => a.suggestions.map((s) => s.id);

test('model advice: the default Gemma 4 26B for Macs with 24 GB or more', () => {
  for (const gb of [24, 32, 64]) {
    const a = adv.recommendModels(mac(gb));
    assert.equal(a.suggestions[0].id, 'gemma4-26b', `${gb} GB`);
    assert.equal(a.suggestions[0].recommended, true);
    assert.equal(a.runsOn, 'apple');
  }
});

test('model advice: 16 GB gets a model that fits, not the 16 GB download', () => {
  const a = adv.recommendModels(mac(16));
  assert.equal(a.suggestions[0].id, 'gemma4-12b');
  assert.ok(a.tooBig.includes('Gemma 4 26B'));
  assert.ok(!ids(a).includes('gemma4-26b'));
});

test('model advice: a big graphics card runs the large models fast', () => {
  const a = adv.recommendModels(nvidia(24));
  assert.equal(a.runsOn, 'gpu');
  assert.equal(a.suggestions[0].id, 'gemma4-26b');
  assert.equal(a.suggestions[0].speed, 'fast');
  assert.match(a.suggestions[0].fit, /GeForce RTX/);
});

test('model advice: an 8 GB card still gets the mixture-of-experts model, with fast small ones as alternatives', () => {
  const a = adv.recommendModels(nvidia(8));
  assert.equal(a.suggestions[0].id, 'gemma4-26b');
  assert.equal(a.suggestions[0].speed, 'good');
  assert.ok(a.suggestions.slice(1).every((s) => s.speed === 'fast'));
});

test('model advice: no graphics card and little memory gets the smallest model, and a warning when nothing fits', () => {
  assert.deepEqual(ids(adv.recommendModels(hw({ totalMemBytes: 8 * GIB }))), ['gemma4-e2b']);
  const tiny = adv.recommendModels(hw({ totalMemBytes: 4 * GIB }));
  assert.equal(tiny.suggestions.length, 1);
  assert.equal(tiny.suggestions[0].speed, 'slow');
  assert.ok(tiny.warning);
  // An integrated chip sharing system memory is not counted as a graphics card.
  assert.equal(adv.recommendModels(hw({ gpus: [{ name: 'Intel UHD', vramBytes: 128 * 1024 ** 2, vendor: 'intel' }] })).runsOn, 'cpu');
});

test('model advice: low disk space is flagged', () => {
  const a = adv.recommendModels({ ...mac(32), freeDiskBytes: 8e9 });
  assert.equal(a.suggestions[0].diskOk, false);
  assert.match(a.warning, /disk space/);
});

test('model advice: every suggestion has an Ollama command and an official download link the setup window may open', () => {
  const links = adv.allowedLinks();
  for (const m of adv.MODEL_CATALOG) {
    assert.match(m.ollama.tag, /^[a-z0-9.]+:[a-zA-Z0-9._-]+$/);
    assert.ok(m.gguf.file.endsWith('.gguf'));
    assert.ok(links.has(adv.ggufDownload(m)) && links.has(adv.ggufPage(m)) && links.has(m.ollama.page));
    assert.ok(adv.ggufDownload(m).startsWith('https://huggingface.co/'));
  }
  const s = adv.recommendModels(mac(32)).suggestions[0];
  assert.equal(s.ollama.command, 'ollama pull gemma4:26b-a4b-it-qat');
  assert.ok(!links.has('https://example.com/'));
});

test('hardware parsing: nvidia-smi, the Windows registry and macOS system_profiler', () => {
  assert.deepEqual(adv.parseNvidiaSmi('NVIDIA GeForce RTX 4070, 12282\r\n\r\n'), [{ name: 'NVIDIA GeForce RTX 4070', vramBytes: 12282 * 1024 * 1024, vendor: 'nvidia' }]);
  const win = adv.parseWindowsAdapters('AMD Radeon RX 7800 XT|17163091968\r\nMicrosoft Basic Display Adapter|\r\nIntel(R) UHD Graphics 770|134217728\r\nAMD Radeon RX 7800 XT|17163091968');
  assert.deepEqual(win.map((g) => [g.vendor, g.vramBytes]), [['amd', 17163091968], ['intel', 134217728]]);
  assert.equal(adv.bestGpu(win).vendor, 'amd');
  const macGpus = adv.parseMacDisplays(JSON.stringify({ SPDisplaysDataType: [{ sppci_model: 'AMD Radeon Pro 5500M', spdisplays_vram: '8 GB' }] }));
  assert.equal(macGpus[0].vramBytes, 8 * GIB);
  assert.deepEqual(adv.parseMacDisplays('not json'), []);
});

test('hardware detection runs on this computer without throwing', async () => {
  const h = await adv.detectHardware();
  assert.ok(h.totalMemBytes > 0 && h.cores > 0 && h.osName);
  assert.ok(Array.isArray(h.gpus));
  const { advice } = await adv.currentAdvice();
  assert.ok(advice.suggestions.length >= 1);
});
