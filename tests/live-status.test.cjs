const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), Module = require('node:module'), path = require('node:path'), ts = require('typescript');
const root = path.resolve(__dirname, '..');
function load(relative) {
  const file = path.join(root, relative), mod = new Module(file, module);
  mod.filename = file; mod.paths = module.paths;
  mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
  return mod.exports;
}
const { nextLiveState, INITIAL_LIVE_STATE, LIVE_STALE_MS } = load('src/lib/live-status.ts');
const t = Date.parse('2027-01-02T01:00:00Z');

test('a short failure keeps the last result, a long one becomes unknown, and success recovers', () => {
  const on = nextLiveState(INITIAL_LIVE_STATE, { isLive: true, thumbnail: 'x' }, t);
  assert.deepEqual(on, { live: true, thumbnail: 'x', checkedAt: t });
  assert.equal(nextLiveState(on, null, t + LIVE_STALE_MS - 1), on);
  const unknown = nextLiveState(on, null, t + LIVE_STALE_MS);
  assert.equal(unknown.live, null); assert.equal(unknown.thumbnail, '');
  assert.equal(nextLiveState(unknown, { isLive: false }, t + LIVE_STALE_MS + 1).live, false);
});
test('a failed first check or malformed answer is unknown, not offline', () => {
  assert.equal(nextLiveState(INITIAL_LIVE_STATE, null, t).live, null);
  assert.equal(nextLiveState(INITIAL_LIVE_STATE, { isLive: 'yes' }, t).live, null);
});
test('/api/live caches good answers for 30 seconds and never caches failures', async () => {
  const original = global.fetch;
  try {
    const { GET, dynamic, revalidate } = load('src/app/api/live/route.ts');
    assert.equal(dynamic, 'force-dynamic'); assert.equal(revalidate, undefined);
    global.fetch = async () => Response.json({ broad: { broad_no: 7 } });
    let response = await GET();
    assert.match(response.headers.get('cache-control'), /s-maxage=30/); assert.doesNotMatch(response.headers.get('cache-control'), /stale/);
    assert.equal((await response.json()).isLive, true);
    global.fetch = async () => Response.json({ broad: null });
    assert.equal((await (await GET()).json()).isLive, false);
    for (const malformed of [{}, { broad: [] }, { broad: 'invalid' }]) {
      global.fetch = async () => Response.json(malformed);
      response = await GET();
      assert.equal(response.status, 500);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
    global.fetch = async () => new Response('', { status: 503 });
    response = await GET();
    assert.equal(response.status, 500); assert.equal(response.headers.get('cache-control'), 'no-store');
  } finally { global.fetch = original; }
});
test('deleting a memo saves the memo list and keeps the search history', () => {
  const source = fs.readFileSync(path.join(root, 'src/app/calendar/page.tsx'), 'utf8');
  const body = source.slice(source.indexOf('const deleteMemo'), source.indexOf('const saveCategoryColors'));
  assert.match(body, /saveAdminCalendarDocument\('sidebar_state', \{ searchHistory, memoList: newMemos \}\)/);
});
