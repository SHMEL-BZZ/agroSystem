'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { saveValveSnapshot } = require('../services/valveSnapshotService');

async function temporaryDirectory() {
    return fs.mkdtemp(path.join(os.tmpdir(), 'agrosystem-snapshot-'));
}

 test('успешно сохраняет полный JSON и публикует конечный файл', async (t) => {
    const directory = await temporaryDirectory();
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    const targetPath = path.join(directory, 'snapshot.json');
    const snapshot = { generatedAt: '2026-11-28T00:00:00.000Z', valves: [{ id: 1, blocks: [{ id: 4 }] }] };

    const result = await saveValveSnapshot(snapshot, { targetPath });
    const saved = JSON.parse(await fs.readFile(targetPath, 'utf8'));
    const files = await fs.readdir(directory);

    assert.deepEqual(saved, snapshot);
    assert.equal(result.records, 1);
    assert.equal(files.length, 1);
    assert.equal(files[0], 'snapshot.json');
});

test('ошибка открытия при отсутствующем каталоге не создаёт конечный файл', async () => {
    const directory = await temporaryDirectory();
    await fs.rm(directory, { recursive: true, force: true });
    const targetPath = path.join(directory, 'snapshot.json');
    await assert.rejects(saveValveSnapshot({ valves: [] }, { targetPath }), { code: 'ENOENT' });
    await assert.rejects(fs.access(targetPath), { code: 'ENOENT' });
});

test('ошибка записи закрывает дескриптор и удаляет временный файл', async (t) => {
    const directory = await temporaryDirectory();
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    let closed = false;
    const failingFs = {
        open: async (filePath) => {
            const realHandle = await fs.open(filePath, 'wx');
            return {
                writeFile: async () => { throw new Error('simulated write failure'); },
                sync: async () => {},
                close: async () => { closed = true; await realHandle.close(); },
            };
        },
        rename: (...args) => fs.rename(...args),
        unlink: (...args) => fs.unlink(...args),
    };
    await assert.rejects(
        saveValveSnapshot({ valves: [] }, { targetPath: path.join(directory, 'snapshot.json'), fs: failingFs }),
        /simulated write failure/
    );
    assert.equal(closed, true);
    assert.deepEqual(await fs.readdir(directory), []);
});

test('ошибка сериализации после открытия закрывает дескриптор и удаляет временный файл', async (t) => {
    const directory = await temporaryDirectory();
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    const circular = { valves: [] };
    circular.self = circular;
    await assert.rejects(
        saveValveSnapshot(circular, { targetPath: path.join(directory, 'snapshot.json') }),
        /circular/i
    );
    assert.deepEqual(await fs.readdir(directory), []);
});
