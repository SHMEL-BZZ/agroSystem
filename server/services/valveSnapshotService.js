'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const DEFAULT_TARGET = path.join(__dirname, '..', 'exports', 'valves-snapshot.json');

/**
 * Сохраняет JSON-снимок атомарно: временный файл создаётся рядом с целевым,
 * полностью записывается и закрывается, после чего переименовывается.
 * Каталог назначения намеренно не создаётся автоматически: отсутствие
 * ресурса должно приводить к явной ошибке, а не скрываться.
 */
async function saveValveSnapshot(snapshot, options = {}) {
    const fileSystem = options.fs || fs;
    const targetPath = options.targetPath || DEFAULT_TARGET;
    const directory = path.dirname(targetPath);
    const tempPath = path.join(directory, `.${path.basename(targetPath)}.${process.pid}.${randomUUID()}.tmp`);
    let handle = null;
    let tempCreated = false;
    let primaryError = null;

    try {
        handle = await fileSystem.open(tempPath, 'wx');
        tempCreated = true;

        const json = JSON.stringify(snapshot, null, 2);
        if (typeof json !== 'string') throw new TypeError('Снимок не удалось сериализовать в JSON');

        await handle.writeFile(`${json}\n`, 'utf8');
        await handle.sync();
        await handle.close();
        handle = null;

        await fileSystem.rename(tempPath, targetPath);
        tempCreated = false;

        return {
            filePath: targetPath,
            bytes: Buffer.byteLength(`${json}\n`, 'utf8'),
            records: Array.isArray(snapshot?.valves) ? snapshot.valves.length : null,
        };
    } catch (error) {
        primaryError = error;
        throw error;
    } finally {
        if (handle) {
            try { await handle.close(); }
            catch (closeError) { if (!primaryError) throw closeError; }
        }
        if (tempCreated) {
            try { await fileSystem.unlink(tempPath); }
            catch (cleanupError) {
                if (cleanupError.code !== 'ENOENT' && !primaryError) throw cleanupError;
            }
        }
    }
}

module.exports = { saveValveSnapshot, DEFAULT_TARGET };
