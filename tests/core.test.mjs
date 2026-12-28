import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Controller, JpegParser, jpegSize, mapPoint } from '../server/core.mjs';
import { imagePoint } from '../ui/geometry.mjs';
const jpeg = (w, h) => Buffer.from([255,216,255,192,0,8,8,h>>8,h&255,w>>8,w&255,0,255,217]);
function fixture(t) {
  let clock = 10000; const calls = []; const children = [];
  const run = async args => { calls.push(args); if (args[0] === 'devices') return { devices: [{ id: 'test', state: 'online', platform: 'ios', name: 'Test' }] }; if (args[0] === 'device') return { device: { screenSize: { width: 420, height: 912 } } }; if (args[0] === 'apps' && args[1] === 'foreground') return { packageName: 'com.apple.springboard' }; if (args[0] === 'agent') return { agent: { bundleId: 'test.runner' } }; return {}; };
  const c = new Controller({ run, now: () => clock, launch: () => { const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = { resume() {} }; child.kill = () => { child.killed = true; }; children.push(child); return child; } });
  t.after(() => c.close());
  return { c, calls, children, advance: n => clock += n, frame: (w = 210, h = 456) => children.at(-1).stdout.emit('data', jpeg(w,h)) };
}
function liveFrame(f) {
  f.c.poll(); f.frame();
  return { session: f.c.session, frameSeq: f.c.seq };
}
test('MJPEG parser handles arbitrary chunk boundaries and skips multipart headers', () => {
  const frames = []; const parser = new JpegParser(bytes => frames.push(Buffer.from(bytes)));
  const bytes = Buffer.concat([Buffer.from('--boundary\r\n'), jpeg(210,456), Buffer.from('\r\n--boundary\r\n'), jpeg(456,210)]);
  for (const byte of bytes) parser.feed(Buffer.from([byte]));
  assert.equal(frames.length, 2); assert.deepEqual(jpegSize(frames[0]), { width:210,height:456 }); assert.deepEqual(jpegSize(frames[1]), { width:456,height:210 });
});
test('oversized MJPEG data is discarded and parsing recovers', () => {
  const frames = []; const parser = new JpegParser(b => frames.push(b), 30);
  parser.feed(Buffer.concat([Buffer.from([255,216]), Buffer.alloc(60)])); parser.feed(jpeg(20,40)); assert.equal(frames.length,1); assert.ok(parser.buffer.length <= 30);
});
test('image coordinates exclude letterboxes and map boundaries correctly', () => {
  const rect = { left:10, top:20, width:400, height:400 }, size = { width:200, height:400 };
  assert.equal(imagePoint(20,200,rect,size),null); assert.deepEqual(imagePoint(210,220,rect,size),{x:0.5,y:0.5});
  assert.deepEqual(mapPoint({x:1,y:0},{width:420,height:912}),[419,0]); assert.throws(() => mapPoint({x:-1,y:0},size)); assert.throws(() => mapPoint(undefined,size));
});
test('manual controls require a recent displayed frame and exact session; text is a literal argument', async t => {
  const f = fixture(t); await f.c.connect('test'); f.c.poll(); f.frame();
  const auth = { session:f.c.session, frameSeq:f.c.seq };
  await assert.rejects(f.c.action({action:'home', ...auth, session:'old'}));
  await f.c.action({action:'tap', point:{x:0.5,y:0.5}, ...auth}); assert.deepEqual(f.calls.at(-1), ['io','tap','--device','test','210,456']);
  const text = '$(touch /tmp/nope) `echo secret` --foo'; await f.c.action({action:'text',text,...auth}); assert.deepEqual(f.calls.at(-1),['io','text','--device','test','--',text]);
  f.advance(2600); f.frame(); await assert.rejects(f.c.action({action:'tap',point:{x:0.5,y:0.5}, ...auth}));
});
test('ownership change cancels queued actions; commands never overlap', async t => {
  const f = fixture(t); await f.c.connect('test'); f.c.setMode('ai');
  let release; const gate = new Promise(resolve => { release=resolve; }); let running=0,max=0,count=0;
  f.c.run = async () => { running++; max=Math.max(max,running); count++; await gate; running--; };
  const first = f.c.action({action:'launch',bundleId:'test.app'},'ai'); await new Promise(resolve => setImmediate(resolve));
  const second = f.c.action({action:'launch',bundleId:'test.app'},'ai'); f.c.setMode('manual'); release(); await first; await assert.rejects(second,/Control changed/); assert.equal(max,1); assert.equal(count,1);
});
test('rotation invalidates a gesture session and swaps logical dimensions', async t => {
  const f = fixture(t); await f.c.connect('test'); f.c.poll(); f.frame(); const auth = {session:f.c.session,frameSeq:f.c.seq}; f.frame(456,210);
  assert.deepEqual(f.c.viewport(),{width:912,height:420}); assert.notEqual(auth.session,f.c.session); await assert.rejects(f.c.action({action:'home',...auth}));
});
test('pause stops capture; stop automation terminates only the selected runner', async t => {
  const f = fixture(t); await f.c.connect('test'); f.c.poll(); f.frame(); f.c.pause(true); assert.equal(f.children.at(-1).killed,true); assert.equal(f.c.state().frame,null);
  await assert.rejects(f.c.observe()); const result = await f.c.stop(true); assert.equal(result.automationStopped,true); assert.deepEqual(f.calls.at(-1), ['apps','terminate','test.runner','--device','test']); assert.equal(f.c.device,null);
});
test('failed action is not retried automatically', async t => {
  const f = fixture(t); await f.c.connect('test'); f.c.setMode('ai'); const auth=liveFrame(f); let n=0; f.c.run = async () => { n++; throw new Error('connection dropped'); }; await assert.rejects(f.c.action({action:'home',...auth},'ai')); assert.equal(n,1);
});
test('stopping during device discovery cancels connection without controlling a new device', async t => {
  const f = fixture(t); let release;
  f.c.run = async args => { if(args[0]==='devices') await new Promise(resolve=>{release=resolve;}); if(args[0]==='devices')return {devices:[{id:'test',state:'online',platform:'ios'}]}; return {device:{screenSize:{width:420,height:912}}}; };
  const connect = f.c.connect('test'); await new Promise(resolve=>setImmediate(resolve)); const stopped=f.c.stop(true); release(); await assert.rejects(connect,/Control changed/); assert.equal((await stopped).automationStopped,false); assert.equal(f.c.device,null);
});
test('real iOS Home requires a frame and verifies the swipe', async t => {
  const f=fixture(t); await f.c.connect('test'); await assert.rejects(f.c.action({action:'home',session:f.c.session}),/stale/);
  const auth=liveFrame(f);
  const result = await f.c.action({action:'home',...auth}); assert.equal(result.verified,true); assert.deepEqual(f.calls.at(-2),['io','swipe','--device','test','210,910,210,201','--duration','200']);
  await assert.rejects(f.c.action({action:'tap',point:{x:0.5,y:0.5},session:f.c.session}),/preview is stale/);
  await assert.rejects(f.c.action({action:'home',session:'different-device'}));
});
test('Recent apps uses an iOS slow bottom-edge swipe and an Android hardware key',async t=>{
  const f=fixture(t); await f.c.connect('test'); await f.c.action({action:'recent',...liveFrame(f)});
  assert.deepEqual(f.calls.at(-1),['io','swipe','--device','test','210,910,210,730','--duration','1500']);
  f.c.device.platform='android';await f.c.action({action:'recent',session:f.c.session});assert.deepEqual(f.calls.at(-1),['io','button','--device','test','APP_SWITCH']);
});
test('screenshot captures fresh PNG bytes in the shared queue and respects pause',async t=>{
  const f=fixture(t);await f.c.connect('test');let call;
  const png=Buffer.from([137,80,78,71,13,10,26,10]); f.c.run=async(args,options)=>{call={args,options};return png;};
  const result=await f.c.capture();assert.equal(result.capture.data,png.toString('base64'));assert.equal(result.capture.mimeType,'image/png');
  assert.deepEqual(call,{args:['screenshot','--device','test','--format','png','--output','-'],options:{raw:true}});
  f.c.pause(true);await assert.rejects(f.c.capture(),/resume/);
});
test('iOS Home detects an acknowledged input that failed to change foreground app',async t=>{
  const f=fixture(t);await f.c.connect('test');f.c.setMode('ai');const auth=liveFrame(f);let calls=[];f.c.run=async args=>{calls.push(args);return {packageName:'com.apple.Preferences'};};
  await assert.rejects(f.c.action({action:'home',...auth},'ai'),/did not return/);assert.equal(calls.length,7);
  f.c.device.platform='android';calls=[];const result=await f.c.action({action:'home'},'ai');assert.equal(result.verified,false);assert.deepEqual(calls,[['io','button','--device','test','HOME']]);
});

test('simulator Home uses the native button to dismiss the app switcher', async t => {
  const f = fixture(t); await f.c.connect('test'); f.c.device.type = 'simulator';
  const result = await f.c.action({ action: 'home', session: f.c.session });
  assert.equal(result.verified, true); assert.deepEqual(f.calls.at(-2), ['io', 'button', '--device', 'test', 'HOME']);
});

test('Home verification waits for the foreground transition without repeating input', async t => {
  const f = fixture(t); await f.c.connect('test'); const run = f.c.run; let reads = 0;
  f.c.run = async args => { if (args[0] === 'apps' && args[1] === 'foreground' && reads++ === 0) return { packageName: 'com.apple.Preferences' }; return run(args); };
  assert.equal((await f.c.action({ action: 'home', ...liveFrame(f) })).verified, true);
  assert.equal(reads, 2); assert.equal(f.calls.filter(args => args[0] === 'io').length, 1);
});

test('failed connection retains its error and selected runner for explicit recovery', async t => {
  const f = fixture(t), run = f.c.run;
  f.c.run = async (args, options) => {
    if (args[0] === 'device') throw new Error('timed out waiting for WebDriverAgent to be ready');
    return run(args, options);
  };
  await assert.rejects(f.c.connect('test'), /WebDriverAgent/);
  const state = f.c.state();
  assert.match(state.error, /WebDriverAgent/);
  assert.equal(state.connectionDevice.id, 'test');
  assert.equal(state.connecting, false);
  assert.equal(state.busy, false);
  assert.equal(state.device, null);
  assert.equal((await f.c.stop(true)).automationStopped, true);
  assert.deepEqual(f.calls.at(-1), ['apps', 'terminate', 'test.runner', '--device', 'test']);
  assert.equal(f.c.state().connectionDevice, null);
});

test('cancelling discovery never starts an agent on the cancelled device', async t => {
  const f = fixture(t), run = f.c.run; let release; const calls = [];
  f.c.run = async (args, options) => {
    calls.push(args);
    if (args[0] === 'devices') await new Promise(resolve => { release = resolve; });
    return run(args, options);
  };
  const connection = f.c.connect('test');
  await new Promise(resolve => setImmediate(resolve));
  const stopped = f.c.stop(true); release();
  await assert.rejects(connection, /cancelled|Control changed/);
  assert.equal((await stopped).automationStopped, false);
  assert.deepEqual(calls, [['devices']]);
  assert.equal(f.c.state().error, null);
});

test('stop aborts pending device info and allows a clean reconnection', async t => {
  const f = fixture(t), run = f.c.run; let started;
  const ready = new Promise(resolve => { started = resolve; });
  f.c.run = async (args, options) => {
    if (args[0] === 'device') {
      started();
      return new Promise((resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('Connection cancelled.')), { once: true }));
    }
    return run(args, options);
  };
  const connection = f.c.connect('test'); await ready;
  assert.equal(f.c.state().connecting, true);
  const stopped = f.c.stop(true);
  await assert.rejects(connection, /cancelled/); await stopped;
  assert.equal(f.c.state().error, null);
  f.c.run = run;
  const state = await f.c.connect('test');
  assert.equal(state.device.id, 'test');
  assert.equal(state.busy, false);
  assert.equal(state.connecting, false);
  assert.equal(state.error, null);
});

test('late info results and duplicate connections cannot replace the cancelled target', async t => {
  const f = fixture(t), run = f.c.run; let release;
  f.c.run = async (args, options) => {
    if (args[0] === 'device') await new Promise(resolve => { release = resolve; });
    return run(args, options);
  };
  const connection = f.c.connect('test'); await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(f.c.connect('other'), /already pending/);
  const stopped = f.c.stop(false); release();
  await assert.rejects(connection, /cancelled/); await stopped;
  assert.equal(f.c.device, null);
  assert.equal(f.c.connectionDevice, null);
  assert.equal(f.c.state().error, null);
  assert.equal(f.c.state().connecting, false);
});

test('keyboard keys use literal arguments and obey fresh-frame and ownership guards', async t => {
  const f = fixture(t); await f.c.connect('test'); f.c.poll(); f.frame();
  const auth = { session: f.c.session, frameSeq: f.c.seq };
  await f.c.action({ action: 'key', key: 'backspace', ...auth });
  assert.deepEqual(f.calls.at(-1), ['io', 'keys', '--device', 'test', '--', 'backspace']);
  await f.c.action({ action: 'key', key: 'cmd+shift+z', ...auth });
  assert.deepEqual(f.calls.at(-1), ['io', 'keys', '--device', 'test', '--', 'cmd+shift+z']);
  await assert.rejects(f.c.action({ action: 'key', key: '--device=other', ...auth }), /Unsupported keyboard/);
  f.advance(2600); await assert.rejects(f.c.action({ action: 'key', key: 'enter', ...auth }), /stale/);
  f.c.setMode('ai'); await assert.rejects(f.c.action({ action: 'key', key: 'enter', ...auth }), /Control belongs/);
});

test('real iPhone follows the lit screen across folds, rotation and pause', async t => {
  const { c, calls, frame, advance } = fixture(t);
  await c.connect('test');
  c.device.type = 'real';
  c.size = { width:466, height:678, scale:3 };
  c.poll();
  for (const [width,height] of [[466,678],[669,951],[951,669],[678,466],[466,678]]) {
    const old = { session:c.session, frameSeq:c.seq };
    frame(width*3,height*3);
    assert.deepEqual(c.viewport(),{width,height});
    const auth = { session:c.session, frameSeq:c.seq };
    const tap = {action:'tap',point:{x:.8,y:.7}};
    await c.action({...tap,...auth});
    assert.equal(calls.at(-1).at(-1),[Math.round(.8*(width-1)),Math.round(.7*(height-1))].join(','));
    c.setMode('ai');
    await assert.rejects(c.action({...tap,...old},'ai'),/stale/);
    await c.action({action:'swipe',...auth,from:{x:1,y:1},to:{x:0,y:0}},'ai');
    assert.equal(calls.at(-1)[4], [width-1,height-1,0,0].join(','));
    c.setMode('manual');
  }
  const session=c.session;
  c.pause(true); c.pause(false);
  assert.notEqual(c.session,session);
  advance(3100); c.poll();
  // MJPEG rounded the observed inner display down to even pixel dimensions.
  frame(2852,2006);
  assert.deepEqual(c.viewport(),{width:951,height:669});
  c.device.platform='android'; assert.deepEqual(c.viewport(),{width:678,height:466});
  c.device.platform='ios'; c.device.type='simulator'; assert.deepEqual(c.viewport(),{width:678,height:466});
});

test('AI gestures require both observation fields from a fresh frame in the same session', async t => {
  const { c, calls, frame, advance } = fixture(t);
  await c.connect('test'); c.setMode('ai'); c.poll();
  assert.equal((await c.observe()).frameSeq, undefined);
  frame(1398,2034);
  const { session, frameSeq, observationFrame } = await c.observe();
  assert.equal(frameSeq, observationFrame.seq);
  const tap = { action:'tap', point:{x:.8,y:.7} };
  frame(2852,2006);
  const current = await c.observe();
  const auth = { session:current.session, frameSeq:current.frameSeq };
  for (const fields of [{}, {session:auth.session}, {frameSeq:auth.frameSeq},
    {session,frameSeq:auth.frameSeq}, {session:auth.session,frameSeq}]) {
    await assert.rejects(c.action({...tap,...fields},'ai'), /stale/);
  }
  assert.equal(calls.filter(args => args[0] === 'io').length, 0);
  await c.action({...tap,...auth},'ai');
  advance(2500); frame(2852,2006);
  await assert.rejects(c.action({...tap,...auth},'ai'), /stale/);
  assert.equal(calls.filter(args => args[0] === 'io').length, 1);
});

test('iOS edge gestures wait for a new frame after resume', async t => {
  const f = fixture(t); const { c, calls } = f;
  await c.connect('test'); c.device.type = 'real'; c.size = {width:466,height:678,scale:3};
  const old = liveFrame(f);
  c.pause(true); c.pause(false);
  for (const actor of ['manual','ai']) {
    c.setMode(actor);
    for (const action of ['home','recent']) {
      await assert.rejects(c.action({action,session:c.session,frameSeq:old.frameSeq},actor), /stale/);
    }
  }
  assert.equal(calls.filter(args => args[0] === 'io').length, 0);
  f.advance(3100); c.poll(); f.frame(2852,2006);
  const { session, frameSeq } = await c.observe();
  await c.action({action:'recent',session,frameSeq},'ai');
  assert.equal(calls.at(-1)[4], '476,667,476,535');
});

test('a fold during UI dump invalidates the observation', async t => {
  const f = fixture(t); await f.c.connect('test'); liveFrame(f);
  f.c.run = async () => { f.frame(2852,2006); return {}; };
  await assert.rejects(f.c.observe(), /Display changed/);
});
