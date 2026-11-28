'use strict';
const net = require('node:net');
const { encodeFrame } = require('./protocol');
const HOST = process.env.IPC_HOST || '127.0.0.1';
const PORT = Number(process.env.IPC_PORT || 43127);
const messages = [
    { id: 1, type: 'status', value: 'connected' },
    { id: 2, type: 'valve', valveId: 17, state: 'работает' },
    { id: 3, type: 'summary', count: 1 },
];

const socket = net.createConnection({ host: HOST, port: PORT }, () => {
    console.log(`[sender pid=${process.pid}] Подключён к ${HOST}:${PORT}`);
    for (const message of messages) socket.write(encodeFrame(message));
    socket.end();
});
socket.on('data', (chunk) => process.stdout.write(`[sender pid=${process.pid}] Ответ: ${chunk.toString()}`));
socket.on('close', () => console.log(`[sender pid=${process.pid}] Соединение закрыто`));
socket.on('error', (error) => {
    console.error(`[sender pid=${process.pid}] ${error.message}`);
    process.exitCode = 1;
});
