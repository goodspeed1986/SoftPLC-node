'use strict';

let config = { periodMs: 500 };
let timer = null;
let tick = 0;

function log(level, message) {
  if (process.send) process.send({ type: 'plugin:log', level, message });
}

function start() {
  if (timer) clearInterval(timer);
  const period = Math.max(100, Math.min(10000, Number(config.periodMs) || 500));
  timer = setInterval(() => {
    tick += 1;
    if (process.send) process.send({
      type: 'io:input',
      items: [{ id: 'temperature', value: 20 + Math.sin(tick / 10) * 2, quality: 'GOOD' }]
    });
  }, period);
  if (timer.unref) timer.unref();
}

process.on('message', message => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'softplc:configure') {
    config = { ...config, ...(message.config || {}) };
    process.send?.({ type: 'softplc:hello', apiVersion: 1 });
    process.send?.({ type: 'io:channels', channels: [
      { id: 'temperature', title: 'Temperature', vartype: 'REAL', direction: 'input' },
      { id: 'pump_run', title: 'Pump running', vartype: 'BOOL', direction: 'output' }
    ] });
    start();
    process.send?.({ type: 'softplc:ready' });
  } else if (message.type === 'io:output') {
    for (const item of message.items || []) log('info', `Output ${item.id}: ${item.value}`);
  } else if (message.type === 'plugin:command') {
    process.send?.({ type: 'plugin:response', requestId: message.requestId, payload: { accepted: true } });
  } else if (message.type === 'softplc:shutdown') {
    if (timer) clearInterval(timer);
    timer = null;
    process.exit(0);
  }
});
