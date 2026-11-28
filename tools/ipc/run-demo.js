'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const PORT = String(43127 + (process.pid % 1000));
const env = { ...process.env, IPC_PORT: PORT };
const receiverPath = path.join(__dirname, 'receiver.js');
const senderPath = path.join(__dirname, 'sender.js');

function waitForReady(child, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Receiver не сообщил о готовности')), timeoutMs);
        let ready = false;
        const onData = (chunk) => {
            const output = chunk.toString();
            process.stdout.write(output);
            if (!ready && output.includes('READY ')) {
                ready = true;
                clearTimeout(timer);
                resolve();
            }
        };
        child.stdout.on('data', onData);
        child.once('error', (error) => { clearTimeout(timer); reject(error); });
    });
}

(async () => {
    const receiver = spawn(process.execPath, [receiverPath], { env, stdio: ['ignore', 'pipe', 'inherit'] });
    try {
        await waitForReady(receiver);
        const sender = spawn(process.execPath, [senderPath], { env, stdio: 'inherit' });
        const code = await new Promise((resolve) => sender.once('exit', (value) => resolve(value ?? 1)));
        if (code !== 0) throw new Error(`Sender завершился с кодом ${code}`);
        console.log('Демонстрация обмена завершена.');
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    } finally {
        receiver.kill('SIGTERM');
        await new Promise((resolve) => receiver.once('exit', resolve));
    }
})().catch((error) => { console.error(error); process.exitCode = 1; });
