import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {once} from 'node:events';

const dir=await mkdtemp(join(tmpdir(),'tabhaus-live-'));
const server=createServer(socket=>socket.destroy());
try {
  server.listen(join(dir,'chrome.sock'));
  await once(server,'listening');
} catch (error) {
  console.error('Tabhaus cannot open its local browser socket (%s). Run RunLive.command from Terminal on your Mac.',error.code);
  process.exitCode=1;
} finally {
  if (server.listening) await new Promise(resolve=>server.close(resolve));
  await rm(dir,{recursive:true,force:true});
}
