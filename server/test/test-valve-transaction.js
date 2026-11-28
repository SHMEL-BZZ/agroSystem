'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

// Изолированные заглушки: проверяем, что контроллер передаёт одну транзакцию
// в чтение, создание и связывание, а ошибка не проглатывается внутри callback.
const transaction = { id: 'fake-transaction' };
const sequelizeMock = {
    transaction: async (callback) => callback(transaction),
};
const Valve = { findByPk: async () => null };
const GreenhouseBlock = { findByPk: async () => null, findOne: async () => null, create: async () => null };
const dbPath = require.resolve('../db');
const modelsPath = require.resolve('../models/models');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: sequelizeMock, children: [], paths: [] };
require.cache[modelsPath] = { id: modelsPath, filename: modelsPath, loaded: true, exports: { Valve, GreenhouseBlock }, children: [], paths: [] };
const controller = require('../controllers/valveController');

function mockResponse() {
    return {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(value) { this.body = value; return this; },
    };
}
function replace(object, key, value) {
    const original = object[key];
    object[key] = value;
    return () => { object[key] = original; };
}

test('создание теплицы и привязка выполняются в одной транзакции', async () => {
    let transactionCalled = false;
    let createdWithTransaction = false;
    let linkedWithTransaction = false;
    const block = { id: 25, name: 'Учебная теплица' };
    const valve = { addBlock: async (_block, options) => { linkedWithTransaction = options.transaction === transaction; } };
    const restore = [
        replace(sequelizeMock, 'transaction', async (callback) => { transactionCalled = true; return callback(transaction); }),
        replace(Valve, 'findByPk', async (_id, options) => options.transaction === transaction ? valve : null),
        replace(GreenhouseBlock, 'findOne', async () => null),
        replace(GreenhouseBlock, 'create', async (_data, options) => { createdWithTransaction = options.transaction === transaction; return block; }),
    ];
    try {
        const res = mockResponse();
        await controller.addGreenhouse({ params: { id: '7' }, body: { name: 'Учебная теплица' } }, res);
        assert.equal(transactionCalled, true);
        assert.equal(createdWithTransaction, true);
        assert.equal(linkedWithTransaction, true);
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.block, block);
    } finally { restore.reverse().forEach((fn) => fn()); }
});

test('ошибка привязки выходит из callback транзакции для rollback', async () => {
    let transactionRejected = false;
    let blockCreated = false;
    const valve = { addBlock: async () => { throw new Error('simulated association failure'); } };
    const restore = [
        replace(sequelizeMock, 'transaction', async (callback) => {
            try { return await callback(transaction); }
            catch (error) { transactionRejected = true; throw error; }
        }),
        replace(Valve, 'findByPk', async () => valve),
        replace(GreenhouseBlock, 'findOne', async () => null),
        replace(GreenhouseBlock, 'create', async () => { blockCreated = true; return { id: 26, name: 'Тестовая' }; }),
    ];
    const originalError = console.error;
    console.error = () => {};
    try {
        const res = mockResponse();
        await controller.addGreenhouse({ params: { id: '7' }, body: { name: 'Тестовая' } }, res);
        assert.equal(blockCreated, true);
        assert.equal(transactionRejected, true);
        assert.equal(res.statusCode, 500);
    } finally {
        console.error = originalError;
        restore.reverse().forEach((fn) => fn());
    }
});

test('отклоняет название теплицы, совпадающее без учёта регистра', async () => {
    let createCalled = false;
    const restore = [
        replace(sequelizeMock, 'transaction', async (callback) => callback(transaction)),
        replace(Valve, 'findByPk', async () => ({ addBlock: async () => {} })),
        replace(GreenhouseBlock, 'findOne', async () => ({ id: 3, name: 'Северный блок' })),
        replace(GreenhouseBlock, 'create', async () => { createCalled = true; }),
    ];
    const originalError = console.error;
    console.error = () => {};
    try {
        const res = mockResponse();
        await controller.addGreenhouse({ params: { id: '7' }, body: { name: 'сЕВЕРНЫЙ бЛОК' } }, res);
        assert.equal(createCalled, false);
        assert.equal(res.statusCode, 409);
        assert.match(res.body.message, /уже существует/);
    } finally {
        console.error = originalError;
        restore.reverse().forEach((fn) => fn());
    }
});
