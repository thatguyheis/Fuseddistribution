import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

test('one-shot launch configuration disables restarts and validates labels',()=>{
const r=spawnSync('python3',['-c',`import importlib.util
s=importlib.util.spec_from_file_location('once','scripts/launch-once.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
c=m.job_config('com.test',['/usr/bin/true'],'/tmp/test.log');assert c['RunAtLoad'] is True and c['KeepAlive'] is False
try: m.job_config('../escape',['true'],'/tmp/log')
except ValueError: pass
else: raise AssertionError('unsafe label accepted')`],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
});
test('Instagram rejects revoked music inherited from a prior source queue', (t) => {
  // Run the real planner against disposable review and licensing records.
  // The current production queue and rendered videos must stay untouched.
  const root = mkdtempSync(join(tmpdir(), 'ig-rights-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const planner = 'public/blog/scripts/prepare-buffer-instagram-queue.mjs';
  for (const path of [planner, 'public/blog/scripts/lib', 'video/scripts/lib', 'video/scripts/audio-rights.mjs']) {
    cpSync(path, join(root, path), {recursive: true});
  }
  const slug = 'rights-review-fixture';
  const dir = join(root, 'video/out', slug);
  const track = 'withdrawn.mp3';
  for (const folder of [dir, join(root, 'video/data'), join(root, 'video/public/music')]) {
    mkdirSync(folder, {recursive: true});
  }
  const save = (file, data) => writeFileSync(file, JSON.stringify(data));
  const digest = data => createHash('sha256').update(data).digest('hex');
  const source = join(root, 'source.json');
  const out = join(root, 'queue.json');
  save(source, {
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    selected: [{slug, publicMediaUrl: 'https://example.com/reel.mp4'}],
  });
  writeFileSync(join(dir, slug + '.mp4'), 'test video bytes');
  writeFileSync(join(root, 'video/public/music', track), 'test track bytes');
  save(join(dir, 'render-meta.json'), {musicTrack: track});
  const rights = join(root, 'video/data/audio-rights.json');
  const setStatus = status => save(rights, {
    policy: {approvedStatuses: ['approved']},
    tracks: {[track]: {status, sha256: digest('test track bytes'), blockedReason: 'Rights withdrawn'}},
  });
  const block = () => {
    const result = spawnSync(process.execPath, [planner, '--current-scheduled=0',
      '--source-queue=' + source, '--out=' + out, '--skip-media-url-verification'],
      {cwd: root, encoding: 'utf8'});
    assert.equal(result.status, 0, result.stderr);
    const queue = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(queue.selected.length, 0);
    assert.equal(queue.blocked.length, 1);
    assert.equal(queue.blocked[0].slug, slug);
    return queue.blocked[0];
  };

  setStatus('revoked');
  assert.equal(block().reason, 'encoded_visual_review_required');
  save(join(dir, 'visual-review.json'), {
    slug, pass: true, reviewedAt: '2026-10-01T12:00:00Z',
    frames: ['opening', 'middle', 'ending'], videoSha256: digest('test video bytes'),
  });
  const revoked = block();
  assert.equal(revoked.reason, 'source_render_audio_rights_blocked');
  assert.match(revoked.detail, /music_track_not_approved.*Rights withdrawn/);
  setStatus('approved');
  assert.equal(block().reason, 'release_qa_not_ready_for_posting');
});

test('superseded retry exits without loading an obsolete schedule',()=>{
const dir=mkdtempSync(join(tmpdir(),'retry-superseded-'));const plist=join(dir,'retry.plist'),log=join(dir,'run.log');
const make=spawnSync('python3',['-c',`import plistlib,sys
with open(sys.argv[1],'wb') as f: plistlib.dump({'EnvironmentVariables':{'BLOG_RUN_DATE':'2026-09-28'},'StartCalendarInterval':{'Hour':9,'Minute':40}},f)`,plist],{encoding:'utf8'});assert.equal(make.status,0,make.stderr);
const r=spawnSync('/bin/zsh',['scripts/reload-retry-launchagent.sh','--wait-pid','2147483647','--label','com.test.must-not-load','--plist',plist,'--expected-date','2026-09-26','--expected-hour','9','--expected-minute','30','--log-file',log],{encoding:'utf8',timeout:5000});assert.equal(r.status,0,r.stderr);assert.match(readFileSync(log,'utf8'),/RETRY RELOAD SUPERSEDED/);
});
