import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const { WebSocketServer } = createRequire(import.meta.url)('next/dist/compiled/ws');
const realtime = await import('../src/lib/realtime.ts');
test('STOMP connection implementation exists', () => assert.equal(typeof realtime.StompConnection, 'function'));
test('STOMP parser handles heartbeats, split frames, escaped headers and UTF-8 content length', { skip: !realtime.parseFrames }, () => {
  const body = JSON.stringify({ text: 'Chào Sơn' });
  const frame = realtime.encodeFrame('MESSAGE', { destination: '/user/queue/messages', 'x-name': 'one:two\nthree' }, body);
  assert.match(frame, new RegExp(`content-length:${Buffer.byteLength(body)}`));
  const partial = realtime.parseFrames('\n'+frame.slice(0, -1));
  assert.equal(partial.frames.length, 0);
  const result = realtime.parseFrames(partial.rest+'\0\n');
  assert.equal(result.frames[0].headers['x-name'], 'one:two\nthree');
  assert.deepEqual(JSON.parse(result.frames[0].body), { text: 'Chào Sơn' });
});
test('native STOMP connects, subscribes and receives server messages; cannot SEND before connected', { skip: !realtime.StompConnection }, async t => {
  const server = new WebSocketServer({ host:'127.0.0.1', port:0 });
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { for (const socket of server.clients) socket.terminate(); server.close(); });
  const frames=[];
  server.on('connection', socket => socket.on('message', raw => {
    const { frames: incoming } = realtime.parseFrames(raw.toString());
    for (const frame of incoming) {
      frames.push(frame);
      if (frame.command === 'CONNECT') socket.send('CONNECTED\nversion:1.2\nheart-beat:0,0\n\n\0');
      if (frame.command === 'SEND') socket.send(realtime.encodeFrame('MESSAGE', { destination:'/user/queue/messages' }, JSON.stringify({id:'server-message',content:JSON.parse(frame.body).content})));
    }
  }));
  let resolveMessage;
  const message = new Promise(resolve => { resolveMessage=resolve; });
  const connection = new realtime.StompConnection({ url:()=>`ws://127.0.0.1:${server.address().port}/ws/websocket?token=test`, destination:'/user/queue/messages', onMessage:resolveMessage });
  t.after(() => connection.disconnect());
  assert.throws(()=>connection.send('/app/chat.send',{content:'too early'}), /kết nối|connected/i);
  await connection.connect();
  connection.send('/app/chat.send',{conversationId:'conversation-1',content:'hello'});
  assert.deepEqual(await message,{id:'server-message',content:'hello'});
  assert.equal(frames.filter(f=>f.command==='SUBSCRIBE').length,1);
  connection.disconnect();
  assert.throws(()=>connection.send('/app/chat.send',{}), /kết nối|connected/i);
});

test('StompConnection deduplicates destinations, dispatches by subscription then destination then legacy onMessage', async t => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { for (const socket of server.clients) socket.terminate(); server.close(); });

  const subscribeFrames = [];
  let activeSocket;
  server.on('connection', socket => {
    activeSocket = socket;
    socket.on('message', raw => {
      const { frames } = realtime.parseFrames(raw.toString());
      for (const frame of frames) {
        if (frame.command === 'CONNECT') {
          socket.send('CONNECTED\nversion:1.2\nheart-beat:0,0\n\n\0');
        } else if (frame.command === 'SUBSCRIBE') {
          subscribeFrames.push(frame);
        }
      }
    });
  });

  const gotMessages = [];
  const gotErrors = [];
  const gotRequests = [];
  const gotFallback = [];

  const connection = new realtime.StompConnection({
    url: () => `ws://127.0.0.1:${server.address().port}/ws/websocket?token=test`,
    destination: '/user/queue/messages',
    onMessage: msg => gotFallback.push(msg),
    subscriptions: [
      { id: 'user-messages', destination: '/user/queue/messages', onMessage: msg => gotMessages.push(msg) },
      { id: 'user-errors', destination: '/user/queue/errors', onMessage: msg => gotErrors.push(msg) },
      { id: 'user-chat-requests', destination: '/user/queue/chat-requests', onMessage: msg => gotRequests.push(msg) },
      { id: 'dup-messages', destination: '/user/queue/messages', onMessage: () => {} },
    ],
  });
  t.after(() => connection.disconnect());

  await connection.connect();
  await new Promise(resolve => setTimeout(resolve, 25));

  assert.deepEqual(
    subscribeFrames.map(f => ({ id: f.headers.id, destination: f.headers.destination })),
    [
      { id: 'user-messages', destination: '/user/queue/messages' },
      { id: 'user-errors', destination: '/user/queue/errors' },
      { id: 'user-chat-requests', destination: '/user/queue/chat-requests' },
    ],
  );

  // 1. Dispatch by subscription header first
  activeSocket.send(realtime.encodeFrame('MESSAGE', { subscription: 'user-errors', destination: '/user/queue/other' }, JSON.stringify({ code: 'BLOCKED' })));
  // 2. Fallback to destination when subscription is omitted
  activeSocket.send(realtime.encodeFrame('MESSAGE', { destination: '/user/queue/chat-requests' }, JSON.stringify({ id: 'cr-1' })));
  // 3. Fallback to legacy options.onMessage when neither subscription nor destination matches
  activeSocket.send(realtime.encodeFrame('MESSAGE', { subscription: 'unknown', destination: '/user/queue/unknown' }, JSON.stringify({ id: 'fallback-1' })));
  // 4. Match user-messages by subscription
  activeSocket.send(realtime.encodeFrame('MESSAGE', { subscription: 'user-messages', destination: '/user/queue/messages' }, JSON.stringify({ id: 'msg-1' })));

  await new Promise(resolve => setTimeout(resolve, 25));
  assert.deepEqual(gotErrors, [{ code: 'BLOCKED' }]);
  assert.deepEqual(gotRequests, [{ id: 'cr-1' }]);
  assert.deepEqual(gotFallback, [{ id: 'fallback-1' }]);
  assert.deepEqual(gotMessages, [{ id: 'msg-1' }]);
});

test('StompConnection reconnect() cancels long backoff, transitions states, and resubscribes all 3 queues', async t => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { for (const socket of server.clients) socket.terminate(); server.close(); });

  const sockets = [];
  const subscribeBatches = [];
  server.on('connection', socket => {
    sockets.push(socket);
    const batch = [];
    subscribeBatches.push(batch);
    socket.on('message', raw => {
      const { frames } = realtime.parseFrames(raw.toString());
      for (const frame of frames) {
        if (frame.command === 'CONNECT') socket.send('CONNECTED\nversion:1.2\nheart-beat:0,0\n\n\0');
        if (frame.command === 'SUBSCRIBE') batch.push(frame.headers.destination);
      }
    });
  });

  const states = [];
  const connection = new realtime.StompConnection({
    url: () => `ws://127.0.0.1:${server.address().port}/ws/websocket?token=test`,
    destination: '/user/queue/messages',
    reconnectDelay: 60_000,
    onStateChange: state => states.push(state),
    onMessage: () => {},
    subscriptions: [
      { id: 'user-messages', destination: '/user/queue/messages', onMessage: () => {} },
      { id: 'user-errors', destination: '/user/queue/errors', onMessage: () => {} },
      { id: 'user-chat-requests', destination: '/user/queue/chat-requests', onMessage: () => {} },
    ],
  });
  t.after(() => connection.disconnect());

  await connection.connect();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(sockets.length, 1);

  // Drop socket from server side
  sockets[0].close();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(connection.isConnected(), false);

  // Manual reconnect must succeed immediately without waiting 60_000ms
  await connection.reconnect();
  await new Promise(resolve => setTimeout(resolve, 25));

  assert.equal(connection.isConnected(), true);
  assert.deepEqual(states, ['connecting', 'connected', 'disconnected', 'connecting', 'connected']);
  assert.equal(subscribeBatches.length, 2);
  assert.deepEqual(subscribeBatches[1], ['/user/queue/messages', '/user/queue/errors', '/user/queue/chat-requests']);
});

test('StompConnection runs beforeConnect to refresh expired token before reconnect and sends keepalive heartbeats', async t => {
  const seenTokens = [];
  const rawMessages = [];
  const server = new WebSocketServer({
    host: '127.0.0.1',
    port: 0,
    verifyClient: (info, done) => {
      const token = /auth\.([^,\s]+)/.exec(info.req.headers['sec-websocket-protocol'] || '')?.[1];
      seenTokens.push(token);
      if (token !== 'fresh-token') {
        done(false, 401, 'Unauthorized');
        return;
      }
      done(true);
    },
  });
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { for (const socket of server.clients) socket.terminate(); server.close(); });

  server.on('connection', socket => {
    socket.on('message', raw => {
      const text = raw.toString();
      rawMessages.push(text);
      const { frames } = realtime.parseFrames(text);
      for (const frame of frames) {
        if (frame.command === 'CONNECT') socket.send('CONNECTED\nversion:1.2\nheart-beat:0,0\n\n\0');
      }
    });
  });

  let currentToken = 'expired-token';
  const attempts = [];
  const connection = new realtime.StompConnection({
    url: () => `ws://127.0.0.1:${server.address().port}/ws/websocket`,
    accessToken: () => currentToken,
    beforeConnect: async ({ attempt }) => {
      attempts.push(attempt);
      if (attempt >= 1) currentToken = 'fresh-token';
    },
    reconnectDelay: 40,
    keepaliveMs: 35,
    destination: '/user/queue/messages',
    onMessage: () => {},
  });
  t.after(() => connection.disconnect());

  // First connect uses expired-token -> rejected with 401
  await assert.rejects(() => connection.connect());
  // Auto-reconnect runs beforeConnect with attempt=1, swaps in fresh-token, and succeeds
  await new Promise(resolve => setTimeout(resolve, 180));

  assert.equal(connection.isConnected(), true);
  assert.deepEqual(attempts, [0, 1]);
  assert.deepEqual([...new Set(seenTokens)], ['expired-token', 'fresh-token']);
  assert.equal(seenTokens.at(-1), 'fresh-token');
  assert.ok(rawMessages.some(msg => msg === '\n'), 'expected client STOMP keepalive EOL heartbeat even when server replies heart-beat:0,0');
});

test('StompConnection disconnect() cancels an in-flight beforeConnect without opening a socket', async t => {
  let socketOpened = false;
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { for (const socket of server.clients) socket.terminate(); server.close(); });
  server.on('connection', () => { socketOpened = true; });

  let releaseHook;
  const connection = new realtime.StompConnection({
    url: () => `ws://127.0.0.1:${server.address().port}/ws/websocket?token=test`,
    beforeConnect: () => new Promise(resolve => { releaseHook = resolve; }),
    destination: '/user/queue/messages',
    onMessage: () => {},
  });
  t.after(() => connection.disconnect());

  const pending = connection.connect();
  await new Promise(resolve => setTimeout(resolve, 15));
  connection.disconnect();
  await assert.rejects(() => pending);
  releaseHook?.();
  await new Promise(resolve => setTimeout(resolve, 40));

  assert.equal(socketOpened, false);
  assert.equal(connection.isConnected(), false);
});
