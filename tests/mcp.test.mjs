import test from 'node:test';
import { resourceUri } from '../shared/version.mjs';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
test('bundled stdio server publishes the interactive resource with app-only manual controls', async t => {
  const client = new Client({name:'phone-use-test',version:'1'});
  const transport = new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../dist/server.mjs',import.meta.url))]});
  t.after(() => client.close()); await client.connect(transport);
  const {tools} = await client.listTools(); const open = tools.find(t => t.name === 'phone_open');
  assert.equal(open._meta.ui.resourceUri,resourceUri); assert.deepEqual(tools.find(t=>t.name==='phone_input')._meta.ui.visibility,['app']); assert.deepEqual(tools.find(t=>t.name==='phone_capture')._meta.ui.visibility,['app']);
  const resource = await client.readResource({uri:open._meta.ui.resourceUri}); assert.equal(resource.contents[0].mimeType,'text/html;profile=mcp-app'); assert.match(resource.contents[0].text,/Phone Use/); assert.ok(!resource.contents[0].text.includes('/*__SCRIPT__*/'));
  const denied = await client.callTool({name:'phone_action',arguments:{action:'home'}}); assert.equal(denied.isError,true); assert.match(denied.content[0].text,/Control belongs/);
});

test('bundled MCP observation exposes the frame reference required for gestures', async t => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'phone-use-test-'));
  const binary = join(dir, 'mobilecli');
  const client = new Client({name:'phone-use-test',version:'1'});
  t.after(async () => { await client.close(); await rm(dir, {recursive:true,force:true}); });
  await writeFile(binary, `#!/bin/sh
case "$1" in
  devices) data='{"devices":[{"id":"test","platform":"ios","type":"real","state":"online"}]}' ;;
  device) data='{"screenSize":{"width":466,"height":678,"scale":3}}' ;;
  screencapture) printf '\\377\\330\\377\\300\\000\\010\\010\\007\\326\\013\\044\\000\\377\\331'; exec sleep 10 ;;
  dump) data='{}' ;;
  io) [ "$5" = "950,668" ] || exit 1; data='{}' ;;
  *) exit 1 ;;
esac
printf '{"status":"ok","data":%s}' "$data"
`, {mode:0o700});
  await client.connect(new StdioClientTransport({
    command:process.execPath, args:[fileURLToPath(new URL('../dist/server.mjs',import.meta.url))],
    env:{ MOBILECLI_BIN:binary }
  }));
  const call = (name, args = {}) => client.callTool({name, arguments:args});
  await call('phone_connect', {deviceId:'test'});
  await call('phone_mode', {mode:'ai'});
  await call('phone_frame');
  const observed = await call('phone_observe');
  const { session, frameSeq } = observed.structuredContent;
  assert.equal(observed.content[1].type, 'image');
  assert.equal(JSON.parse(observed.content[0].text).frameSeq, frameSeq);
  const tap = {action:'tap',point:{x:1,y:1}};
  assert.equal((await call('phone_action',tap)).isError, true);
  assert.equal((await call('phone_action',{...tap,session,frameSeq})).structuredContent.ok, true);
  await call('phone_stop');
});
