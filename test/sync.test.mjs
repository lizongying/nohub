import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sync } from '../lib/sync.mjs';
import { HttpError } from '../lib/raw.mjs';
import { parseNoml } from '../lib/noml.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = '2026-11-20T08:00:00.000Z';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_C = 'c'.repeat(40);

const WORKSPACE = `{
  glossary: '/glossary'
  noui: '/noui'
}
`;

const GLOSSARY = `{
  name: 'glossary'
  version: '0.1.0'
  description: 'Nolang 词条化知识库'
  license: 'Apache-2.0'
  repository: 'https://github.com/lizongying/nolang'
  tag_pattern: 'v{version}'
  compiler: { version: 'v0.4.19' }
}
`;

const NOUI = `{
  name: 'noui'
  version: '0.2.0'
  description: 'Nolang UI 组件库'
  license: 'MIT'
  repository: 'https://github.com/lizongying/nolang'
}
`;

const REFS = new Map([
  ['HEAD', SHA_B],
  ['refs/heads/main', SHA_B],
  ['refs/tags/v0.4.27', SHA_A],
  ['refs/tags/v0.4.28', SHA_B],
]);

/** 测试临时目录统一放项目 tmp/ 下，不污染仓库根目录。 */
function makeTestTmpDir() {
  const tmpRoot = path.join(ROOT, 'tmp');
  fs.mkdirSync(tmpRoot, { recursive: true });
  return fs.mkdtempSync(path.join(tmpRoot, '.test-tmp-'));
}

function makeRoot() {
  const dir = makeTestTmpDir();
  fs.mkdirSync(path.join(dir, 'repos', 'github.com'), { recursive: true });
  return dir;
}

function writeAuthors(dir, text) {
  fs.writeFileSync(path.join(dir, 'repos', 'github.com', 'lizongying.noml'), text);
}

function fakeFetcher(files) {
  return async (host, owner, repo, _ref, p) => {
    const key = `${host}/${owner}/${repo}|${p}`;
    if (!(key in files)) throw new HttpError(404, key);
    return files[key];
  };
}

const lsRemote = async () => ({ refs: REFS, defaultBranch: 'main' });

/** 记录每次抓清单用的 ref，并委托给 fakeFetcher。 */
function recordingFetcher(files, refsSeen) {
  const base = fakeFetcher(files);
  return async (host, owner, repo, ref, p) => {
    refsSeen.push(ref);
    return base(host, owner, repo, ref, p);
  };
}

function read(dir, rel) {
  return fs.readFileSync(path.join(dir, rel), 'utf8');
}

function exists(dir, rel) {
  return fs.existsSync(path.join(dir, rel));
}

function mtimes(dir) {
  const out = new Map();
  const walk = (d, prefix) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const rel = path.join(prefix, e.name);
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full, rel);
      else out.set(rel, fs.statSync(full).mtimeMs);
    }
  };
  walk(dir, '');
  return out;
}

const baseFiles = {
  'github.com/lizongying/nolang|/workspace.noml': WORKSPACE,
  'github.com/lizongying/nolang|/glossary/package.noml': GLOSSARY,
  'github.com/lizongying/nolang|/noui/package.noml': NOUI,
};

test('全量同步：写快照、包级 latest、根 latest 与 state', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const report = await sync({
    root: dir,
    now: NOW,
    fetchRepoFile: fakeFetcher(baseFiles),
    lsRemote,
  });

  assert.equal(report.errors, 0);
  assert.equal(report.repos[0].status, 'ok');
  assert.equal(report.repos[0].version, 'v0.4.28');
  assert.equal(report.repos[0].commit, SHA_B);

  // 快照原样落盘
  assert.equal(read(dir, 'workspaces/github.com/lizongying/nolang/v0.4.28/workspace.noml'), WORKSPACE);
  assert.equal(read(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.28/package.noml'), GLOSSARY);
  assert.equal(read(dir, 'packages/noui/github.com/lizongying/nolang/v0.4.28/package.noml'), NOUI);

  // 包级 latest.noml：version/commit 指向最新，versions 是全量版本索引（升序）
  const latest = parseNoml(read(dir, 'packages/glossary/github.com/lizongying/nolang/latest.noml'));
  assert.deepEqual(latest, {
    version: 'v0.4.28',
    commit: SHA_B,
    'synced-at': NOW,
    versions: [
      { version: 'v0.4.27', commit: SHA_A },
      { version: 'v0.4.28', commit: SHA_B },
    ],
  });

  // 根 latest.noml
  assert.deepEqual(
    parseNoml(read(dir, 'latest.noml')),
    [
      'glossary:v0.4.28@github.com/lizongying/nolang',
      'noui:v0.4.28@github.com/lizongying/nolang',
    ],
  );

  // state
  const state = parseNoml(read(dir, 'state/sync.noml'));
  assert.equal(state['github.com/lizongying/nolang']['last-sync-status'], 'ok');
  assert.equal(state['github.com/lizongying/nolang']['last-sync-at'], NOW);
  assert.deepEqual(state['github.com/lizongying/nolang'].packages, ['glossary', 'noui']);
});

test('全量同步：为每个仓库版本都写快照，latest 带全量版本索引', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const report = await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(baseFiles), lsRemote });

  assert.equal(report.errors, 0);
  for (const v of ['v0.4.27', 'v0.4.28']) {
    assert.ok(exists(dir, `workspaces/github.com/lizongying/nolang/${v}/workspace.noml`), `${v} 应有 workspace 快照`);
    assert.ok(exists(dir, `packages/glossary/github.com/lizongying/nolang/${v}/package.noml`), `${v} 应有 glossary 快照`);
    assert.ok(exists(dir, `packages/noui/github.com/lizongying/nolang/${v}/package.noml`), `${v} 应有 noui 快照`);
  }

  // report.versions 升序，最新版本在末尾
  assert.deepEqual(report.repos[0].versions.map((v) => v.version), ['v0.4.27', 'v0.4.28']);

  // 包级 latest.noml 指向最新，versions 索引覆盖全部有快照的版本
  assert.deepEqual(
    parseNoml(read(dir, 'packages/glossary/github.com/lizongying/nolang/latest.noml')),
    {
      version: 'v0.4.28',
      commit: SHA_B,
      'synced-at': NOW,
      versions: [
        { version: 'v0.4.27', commit: SHA_A },
        { version: 'v0.4.28', commit: SHA_B },
      ],
    },
  );
  assert.deepEqual(parseNoml(read(dir, 'latest.noml')), [
    'glossary:v0.4.28@github.com/lizongying/nolang',
    'noui:v0.4.28@github.com/lizongying/nolang',
  ]);

  const state = parseNoml(read(dir, 'state/sync.noml'));
  assert.deepEqual(state['github.com/lizongying/nolang'].versions, ['v0.4.27', 'v0.4.28']);
});

test('旧版本没有清单：跳过该版本并告警，不影响整仓', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  // v0.4.27 上 workspace.noml 与根 package.noml 都抓不到（上游早期 tag 常见）
  const fetchRepoFile = async (host, owner, repo, ref, p) => {
    if (ref === 'v0.4.27') throw new HttpError(404, `${ref}${p}`);
    const key = `${host}/${owner}/${repo}|${p}`;
    if (!(key in baseFiles)) throw new HttpError(404, key);
    return baseFiles[key];
  };

  const report = await sync({ root: dir, now: NOW, fetchRepoFile, lsRemote });

  assert.equal(report.errors, 0);
  assert.equal(report.repos[0].status, 'ok');
  assert.deepEqual(
    report.repos[0].versions.map((v) => [v.version, v.status]),
    [['v0.4.27', 'skipped'], ['v0.4.28', 'ok']],
  );
  assert.ok(!exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.27'));
  assert.ok(report.repos[0].warnings.some((w) => /v0\.4\.27/.test(w)));
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.28/package.noml'));
});

test('旧版本 workspace 路径非法：跳过该版本并告警，不影响整仓', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  // v0.4.27 的 workspace.noml 用相对路径（非法）；v0.4.28（最新）合法
  const BAD_WORKSPACE = `{
  glossary: './glossary'
  noui: './noui'
}
`;
  const fetchRepoFile = async (host, owner, repo, ref, p) => {
    const key = `${host}/${owner}/${repo}|${p}`;
    if (p === '/workspace.noml' && ref === 'v0.4.27') return BAD_WORKSPACE;
    if (!(key in baseFiles)) throw new HttpError(404, key);
    return baseFiles[key];
  };

  const report = await sync({ root: dir, now: NOW, fetchRepoFile, lsRemote });

  assert.equal(report.errors, 0);
  assert.equal(report.repos[0].status, 'ok');
  assert.deepEqual(
    report.repos[0].versions.map((v) => [v.version, v.status]),
    [['v0.4.27', 'skipped'], ['v0.4.28', 'ok']],
  );
  assert.ok(!exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.27'));
  assert.ok(report.repos[0].warnings.some((w) => /v0\.4\.27/.test(w) && /必须以 \/ 开头/.test(w)));
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.28/package.noml'));
});

test('最新版本 workspace 路径非法：整仓失败', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const BAD_WORKSPACE = `{
  glossary: './glossary'
  noui: './noui'
}
`;
  const fetchRepoFile = async (host, owner, repo, ref, p) => {
    const key = `${host}/${owner}/${repo}|${p}`;
    if (p === '/workspace.noml' && ref === 'v0.4.28') return BAD_WORKSPACE;
    if (!(key in baseFiles)) throw new HttpError(404, key);
    return baseFiles[key];
  };

  const report = await sync({ root: dir, now: NOW, fetchRepoFile, lsRemote });

  assert.equal(report.errors, 1);
  assert.equal(report.repos[0].status, 'error');
  assert.match(report.repos[0].error, /必须以 \/ 开头/);
  // 旧版本快照保留，最新版本因非法 workspace 不写
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.27/package.noml'));
  assert.ok(!exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.28'));
});

test('最新版本没有清单：整仓失败', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const fetchRepoFile = async (host, owner, repo, ref, p) => {
    if (ref === 'v0.4.28') throw new HttpError(404, `${ref}${p}`);
    const key = `${host}/${owner}/${repo}|${p}`;
    if (!(key in baseFiles)) throw new HttpError(404, key);
    return baseFiles[key];
  };

  const report = await sync({ root: dir, now: NOW, fetchRepoFile, lsRemote });

  assert.equal(report.errors, 1);
  assert.equal(report.repos[0].status, 'error');
  assert.match(report.repos[0].error, /最新版本 v0\.4\.28 既没有/);
  // 旧版本快照保留，最新版本不写
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.27/package.noml'));
  assert.ok(!exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.28'));
});

test('幂等：同样输入再跑一次，文件不重写', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const opts = { root: dir, now: NOW, fetchRepoFile: fakeFetcher(baseFiles), lsRemote };
  await sync(opts);
  const before = mtimes(dir);

  const report = await sync(opts);
  const after = mtimes(dir);

  assert.equal(report.latest.changed, false);
  assert.equal(report.stateWritten, false);
  assert.deepEqual([...after.entries()], [...before.entries()]);
});

test('删除收录记录：清理快照与 latest 条目', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const opts = { root: dir, now: NOW, fetchRepoFile: fakeFetcher(baseFiles), lsRemote };
  await sync(opts);
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.28/package.noml'));

  writeAuthors(dir, `[]\n`);
  const report = await sync(opts);

  assert.equal(report.errors, 0);
  assert.ok(report.removed.includes('workspaces/github.com/lizongying/nolang'));
  assert.ok(report.removed.some((p) => p.startsWith('packages/glossary/github.com/lizongying/nolang')));
  assert.ok(!exists(dir, 'workspaces/github.com/lizongying/nolang'));
  assert.ok(!exists(dir, 'packages/glossary/github.com/lizongying/nolang'));
  assert.ok(!exists(dir, 'packages/noui/github.com/lizongying/nolang'));
  assert.deepEqual(parseNoml(read(dir, 'latest.noml')), []);
});

test('校验失败：单个包不合法时只跳过该包，不连坐整仓', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const files = { ...baseFiles, 'github.com/lizongying/nolang|/noui/package.noml': NOUI.replace('name: \'noui\'', 'name: \'other\'') };
  const report = await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(files), lsRemote });

  assert.equal(report.errors, 0);
  assert.equal(report.partial, 1);
  assert.equal(report.repos[0].status, 'partial');
  // 每个版本各跳过一次坏包
  assert.deepEqual(report.repos[0].skipped.map((s) => `${s.version}/${s.key}`), ['v0.4.27/noui', 'v0.4.28/noui']);
  assert.match(report.repos[0].skipped[0].reason, /包名不一致/);
  // 好包照常落盘，坏包一个字节都不写
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.28/package.noml'));
  assert.ok(exists(dir, 'workspaces/github.com/lizongying/nolang/v0.4.28/workspace.noml'));
  assert.ok(!exists(dir, 'packages/noui/github.com/lizongying/nolang'));
  assert.deepEqual(parseNoml(read(dir, 'latest.noml')), ['glossary:v0.4.28@github.com/lizongying/nolang']);
});

test('version 缺省：回落到仓库版本（真实上游的常见形态）', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'notools',\n]\n`);

  const noVersion = `{
  name: 'nojq'
  license: 'MIT'
  compiler: { version: 'v0.4.27' }
}
`;
  const files = {
    'github.com/lizongying/notools|/workspace.noml': `{
  nojq: '/nojq'
}
`,
    'github.com/lizongying/notools|/nojq/package.noml': noVersion,
  };
  const report = await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(files), lsRemote });

  assert.equal(report.errors, 0);
  assert.equal(report.partial, 0);
  assert.equal(report.repos[0].status, 'ok');
  assert.equal(report.repos[0].packages[0].version, 'v0.4.28');
  assert.ok(exists(dir, 'packages/nojq/github.com/lizongying/notools/v0.4.28/package.noml'));
  // 快照仍是上游原文，不改写
  assert.equal(read(dir, 'packages/nojq/github.com/lizongying/notools/v0.4.28/package.noml'), noVersion);
});

test('所有包都不合法：整仓标记失败且不写快照', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const files = {
    ...baseFiles,
    'github.com/lizongying/nolang|/glossary/package.noml': '[]\n',
    'github.com/lizongying/nolang|/noui/package.noml': GLOSSARY,
  };
  const report = await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(files), lsRemote });

  assert.equal(report.errors, 1);
  assert.equal(report.repos[0].status, 'error');
  assert.match(report.repos[0].error, /全部跳过/);
  assert.ok(!exists(dir, 'packages/glossary/github.com/lizongying/nolang'));
  assert.ok(!exists(dir, 'packages/noui/github.com/lizongying/nolang'));
});

test('单包仓库：workspace.noml 缺失时回退根 package.noml', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'solo',\n]\n`);

  const files = {
    'github.com/lizongying/solo|/package.noml': `{
  name: 'solo'
  version: '1.0.0'
  license: 'MIT'
}
`,
  };
  const report = await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(files), lsRemote });

  assert.equal(report.errors, 0);
  assert.deepEqual(report.repos[0].packages, [{ name: 'solo', path: '/', version: '1.0.0' }]);
  assert.ok(exists(dir, 'packages/solo/github.com/lizongying/solo/v0.4.28/package.noml'));
  assert.ok(!exists(dir, 'workspaces/github.com/lizongying/solo'));
  assert.deepEqual(parseNoml(read(dir, 'latest.noml')), ['solo:v0.4.28@github.com/lizongying/solo']);
});

test('status: paused 的仓库被跳过', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[
  {
    name: 'nolang'
    status: 'paused'
  },
]\n`);

  const report = await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(baseFiles), lsRemote });

  assert.equal(report.repos[0].status, 'skipped');
  assert.equal(report.errors, 0);
  assert.ok(!exists(dir, 'packages'));
});

test('部分同步（filter）：只处理指定仓库，不清理其它仓库', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n  'notools',\n]\n`);

  const files = {
    ...baseFiles,
    'github.com/lizongying/notools|/workspace.noml': `{ notool: '/notool' }\n`,
    'github.com/lizongying/notools|/notool/package.noml': `{
  name: 'notool'
  version: '0.1.0'
  license: 'MIT'
}
`,
  };

  await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(files), lsRemote });
  assert.ok(exists(dir, 'packages/notool/github.com/lizongying/notools/v0.4.28/package.noml'));

  // 上游 notools 消失，但只同步 nolang：不应清理 notools 快照
  const report = await sync({
    root: dir,
    now: NOW,
    filter: 'github.com/lizongying/nolang',
    fetchRepoFile: fakeFetcher(baseFiles),
    lsRemote,
  });

  assert.equal(report.repos.length, 1);
  assert.equal(report.repos[0].repo, 'nolang');
  assert.equal(report.repos[0].status, 'ok');
  assert.equal(report.removed.length, 0);
  assert.ok(exists(dir, 'packages/notool/github.com/lizongying/notools/v0.4.28/package.noml'));
  assert.deepEqual(
    parseNoml(read(dir, 'latest.noml')),
    [
      'glossary:v0.4.28@github.com/lizongying/nolang',
      'noui:v0.4.28@github.com/lizongying/nolang',
      'notool:v0.4.28@github.com/lizongying/notools',
    ],
  );
});

test('tag 无法解析：告警但不阻断', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  // version 带 v 前缀，配上 tag_pattern 'v{version}' 会得到不存在的 vv0.1.0
  const files = {
    ...baseFiles,
    'github.com/lizongying/nolang|/glossary/package.noml': GLOSSARY.replace('version: \'0.1.0\'', 'version: \'v0.1.0\''),
  };
  const report = await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(files), lsRemote });

  assert.equal(report.errors, 0);
  // 两个版本各告警一次
  assert.equal(report.warnings, 2);
  assert.match(report.repos[0].warnings[0], /tag "vv0\.1\.0" 在仓库中不存在/);
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.28/package.noml'));
});

test('dry-run：不写任何文件', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const report = await sync({
    root: dir,
    now: NOW,
    dryRun: true,
    fetchRepoFile: fakeFetcher(baseFiles),
    lsRemote,
  });

  assert.equal(report.errors, 0);
  assert.equal(report.latest.changed, true);
  assert.ok(!exists(dir, 'packages'));
  assert.ok(!exists(dir, 'workspaces'));
  assert.ok(!exists(dir, 'latest.noml'));
  assert.ok(!exists(dir, 'state'));
});

test('无 tag 仓库：退化为分支 HEAD 短 SHA', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const refs = new Map([
    ['HEAD', SHA_B],
    ['refs/heads/main', SHA_B],
  ]);
  const report = await sync({
    root: dir,
    now: NOW,
    lsRemote: async () => ({ refs, defaultBranch: 'main' }),
    fetchRepoFile: fakeFetcher(baseFiles),
  });

  assert.equal(report.repos[0].version, SHA_B.slice(0, 7));
  assert.ok(exists(dir, `packages/glossary/github.com/lizongying/nolang/${SHA_B.slice(0, 7)}/package.noml`));
});

test('增量同步：已同步版本不再抓取，也不重写文件与状态', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const first = await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(baseFiles), lsRemote });
  assert.equal(first.repos[0].processed, 2);
  assert.equal(first.stateWritten, true);

  const before = mtimes(dir);
  const stateBefore = read(dir, 'state/sync.noml');
  const report = await sync({
    root: dir,
    now: '2026-11-21T08:00:00.000Z',
    fetchRepoFile: async () => {
      throw new Error('已同步版本不应再抓清单');
    },
    lsRemote,
  });

  assert.equal(report.ok, true);
  assert.equal(report.repos[0].status, 'ok');
  assert.equal(report.repos[0].processed, 0);
  assert.equal(report.repos[0].cached, 2);
  assert.deepEqual(report.repos[0].versions.map((v) => v.status), ['cached', 'cached']);
  assert.equal(report.stateWritten, false);
  assert.deepEqual([...mtimes(dir).entries()], [...before.entries()]);
  assert.equal(read(dir, 'state/sync.noml'), stateBefore);
});

test('增量同步：新增 tag 只抓新版本，旧版本索引与快照保留', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(baseFiles), lsRemote });
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.27/package.noml'));

  const refs = new Map([
    ...REFS,
    ['HEAD', SHA_C],
    ['refs/heads/main', SHA_C],
    ['refs/tags/v0.4.29', SHA_C],
  ]);
  const seen = [];
  const report = await sync({
    root: dir,
    now: '2026-11-21T08:00:00.000Z',
    fetchRepoFile: recordingFetcher(baseFiles, seen),
    lsRemote: async () => ({ refs, defaultBranch: 'main' }),
  });

  assert.equal(report.errors, 0);
  assert.equal(report.repos[0].version, 'v0.4.29');
  assert.equal(report.repos[0].processed, 1);
  assert.equal(report.repos[0].cached, 2);
  assert.deepEqual([...new Set(seen)], ['v0.4.29']);
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.27/package.noml'));
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.29/package.noml'));

  assert.deepEqual(
    parseNoml(read(dir, 'packages/glossary/github.com/lizongying/nolang/latest.noml')),
    {
      version: 'v0.4.29',
      commit: SHA_C,
      'synced-at': '2026-11-21T08:00:00.000Z',
      versions: [
        { version: 'v0.4.27', commit: SHA_A },
        { version: 'v0.4.28', commit: SHA_B },
        { version: 'v0.4.29', commit: SHA_C },
      ],
    },
  );
  assert.deepEqual(parseNoml(read(dir, 'latest.noml')), [
    'glossary:v0.4.29@github.com/lizongying/nolang',
    'noui:v0.4.29@github.com/lizongying/nolang',
  ]);
  assert.deepEqual(parseNoml(read(dir, 'state/sync.noml'))['github.com/lizongying/nolang'].versions, [
    'v0.4.27', 'v0.4.28', 'v0.4.29',
  ]);
});

test('增量同步：上次失败的最新版本会重试', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const failing = async (host, owner, repo, ref, p) => {
    if (ref === 'v0.4.28') throw new HttpError(404, `${ref}${p}`);
    return fakeFetcher(baseFiles)(host, owner, repo, ref, p);
  };
  const first = await sync({ root: dir, now: NOW, fetchRepoFile: failing, lsRemote });
  assert.equal(first.errors, 1);
  assert.equal(first.repos[0].status, 'error');
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.27/package.noml'));

  const seen = [];
  const report = await sync({
    root: dir,
    now: '2026-11-21T08:00:00.000Z',
    fetchRepoFile: recordingFetcher(baseFiles, seen),
    lsRemote,
  });

  assert.equal(report.errors, 0);
  assert.equal(report.repos[0].status, 'ok');
  assert.equal(report.repos[0].version, 'v0.4.28');
  assert.deepEqual([...new Set(seen)], ['v0.4.28']);
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.28/package.noml'));
});

test('force：忽略增量状态，重新抓取全部版本', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(baseFiles), lsRemote });
  const seen = [];
  const report = await sync({
    root: dir,
    now: '2026-11-21T08:00:00.000Z',
    force: true,
    fetchRepoFile: recordingFetcher(baseFiles, seen),
    lsRemote,
  });

  assert.equal(report.repos[0].processed, 2);
  assert.equal(report.repos[0].cached, 0);
  assert.deepEqual([...new Set(seen)].sort(), ['v0.4.27', 'v0.4.28']);
  assert.equal(parseNoml(read(dir, 'state/sync.noml'))['github.com/lizongying/nolang']['last-sync-at'], '2026-11-21T08:00:00.000Z');
});

test('publish: false 的包不同步：不落快照、不进 latest，也不计部分失败', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const files = {
    ...baseFiles,
    'github.com/lizongying/nolang|/noui/package.noml': NOUI.replace(
      "  license: 'MIT'",
      "  license: 'MIT'\n  publish: false",
    ),
  };
  const report = await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(files), lsRemote });

  assert.equal(report.errors, 0);
  assert.equal(report.partial, 0);
  assert.equal(report.repos[0].status, 'ok');
  // 每个版本各跳过一次，原因写在报告里
  assert.deepEqual(
    report.repos[0].skipped.map((s) => `${s.version}/${s.key}`),
    ['v0.4.27/noui', 'v0.4.28/noui'],
  );
  assert.match(report.repos[0].skipped[0].reason, /publish = false/);
  // 未发布的包一个字节都不写
  assert.ok(!exists(dir, 'packages/noui'));
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.28/package.noml'));
  // 根 latest 与 state.packages 只含已发布包
  assert.deepEqual(parseNoml(read(dir, 'latest.noml')), ['glossary:v0.4.28@github.com/lizongying/nolang']);
  assert.deepEqual(
    parseNoml(read(dir, 'state/sync.noml'))['github.com/lizongying/nolang'].packages,
    ['glossary'],
  );
});

test('所有包都 publish: false：整仓该版本记为 skipped，不写任何快照', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  const off = (text) => text.replace("  license: 'Apache-2.0'", "  license: 'Apache-2.0'\n  publish: false");
  const files = {
    ...baseFiles,
    'github.com/lizongying/nolang|/glossary/package.noml': off(GLOSSARY),
    'github.com/lizongying/nolang|/noui/package.noml': NOUI.replace(
      "  license: 'MIT'",
      "  license: 'MIT'\n  publish: false",
    ),
  };
  const report = await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(files), lsRemote });

  assert.equal(report.errors, 0);
  assert.equal(report.partial, 0);
  assert.deepEqual(
    report.repos[0].versions.map((v) => [v.version, v.status]),
    [['v0.4.27', 'skipped'], ['v0.4.28', 'skipped']],
  );
  assert.ok(report.repos[0].warnings.some((w) => w.includes('所有包均声明 publish = false')));
  assert.ok(!exists(dir, 'packages'));
  assert.ok(!exists(dir, 'workspaces'));
  assert.deepEqual(parseNoml(read(dir, 'latest.noml')), []);
  assert.deepEqual(parseNoml(read(dir, 'state/sync.noml'))['github.com/lizongying/nolang'].packages, []);
});

test('最新版本转为 publish: false：旧版本快照保留，包级索引回退到已发布版本', async (t) => {
  const dir = makeRoot();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeAuthors(dir, `[\n  'nolang',\n]\n`);

  await sync({ root: dir, now: NOW, fetchRepoFile: fakeFetcher(baseFiles), lsRemote });
  assert.ok(exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.28/package.noml'));

  const refs = new Map([
    ...REFS,
    ['HEAD', SHA_C],
    ['refs/heads/main', SHA_C],
    ['refs/tags/v0.4.29', SHA_C],
  ]);
  const files = {
    ...baseFiles,
    'github.com/lizongying/nolang|/glossary/package.noml': GLOSSARY.replace(
      "  license: 'Apache-2.0'",
      "  license: 'Apache-2.0'\n  publish: false",
    ),
  };
  const report = await sync({
    root: dir,
    now: '2026-11-21T08:00:00.000Z',
    fetchRepoFile: fakeFetcher(files),
    lsRemote: async () => ({ refs, defaultBranch: 'main' }),
  });

  assert.equal(report.errors, 0);
  assert.equal(report.partial, 0);
  // noui 仍在发布，glossary 转为未发布：版本记为 ok，glossary 只进 skipped
  assert.deepEqual(
    report.repos[0].versions.map((v) => [v.version, v.status]),
    [['v0.4.27', 'cached'], ['v0.4.28', 'cached'], ['v0.4.29', 'ok']],
  );
  assert.ok(report.repos[0].skipped.some((s) => s.version === 'v0.4.29' && s.key === 'glossary'));
  // v0.4.29 的 glossary 不落盘，noui 照常写；包级索引回退到已发布的 v0.4.28 / v0.4.29
  assert.ok(!exists(dir, 'packages/glossary/github.com/lizongying/nolang/v0.4.29'));
  assert.ok(exists(dir, 'packages/noui/github.com/lizongying/nolang/v0.4.29/package.noml'));
  assert.equal(
    parseNoml(read(dir, 'packages/glossary/github.com/lizongying/nolang/latest.noml')).version,
    'v0.4.28',
  );
  assert.equal(
    parseNoml(read(dir, 'packages/noui/github.com/lizongying/nolang/latest.noml')).version,
    'v0.4.29',
  );
  // 根 latest.noml 只汇总最新版本：glossary 在 v0.4.29 未发布，故不再列出；
  // 站点索引由 packages/ 快照生成，仍会展示已发布的 v0.4.28
  assert.deepEqual(parseNoml(read(dir, 'latest.noml')), [
    'noui:v0.4.29@github.com/lizongying/nolang',
  ]);
});
