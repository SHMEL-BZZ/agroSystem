'use strict';
const net = require('node:net');
const { FrameDecoder } = require('./protocol');

const HOST = process.env.IPC_HOST || '127.0.0.1';
const PORT = Number(process.env.IPC_PORT || 43127);
const sockets = new Set();
const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    const decoder = new FrameDecoder();
    console.log(`[receiver pid=${process.pid}] Подключён отправитель ${socket.remoteAddress}:${socket.remotePort}`);

    socket.on('data', (chunk) => {
        try {
            for (const message of decoder.push(chunk)) {
                console.log(`[receiver pid=${process.pid}] Получен кадр: ${JSON.stringify(message)}`);
                socket.write(JSON.stringify({ received: true, id: message.id ?? null }) + '\n');
            }
        } catch (error) {
            console.error(`[receiver pid=${process.pid}] Ошибка протокола: ${error.message}`);
            socket.destroy(error);
        }
    });
    socket.on('end', () => {
        try {
            decoder.end();
            console.log(`[receiver pid=${process.pid}] EOF: соединение завершено штатно`);
        } catch (error) {
            console.error(`[receiver pid=${process.pid}] ${error.message}`);
            socket.destroy();
        }
    });
    socket.on('error', (error) => console.error(`[receiver pid=${process.pid}] socket: ${error.message}`));
});

server.on('error', (error) => {
    console.error(`[receiver pid=${process.pid}] server: ${error.message}`);
    process.exitCode = 1;
});
server.listen(PORT, HOST, () => console.log(`READY ${HOST}:${PORT} pid=${process.pid}`));

function shutdown() {
    for (const socket of sockets) socket.destroy();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
