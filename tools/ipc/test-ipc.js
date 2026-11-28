'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { encodeFrame, FrameDecoder, FrameProtocolError } = require('./protocol');

test('собирает полный кадр', () => {
    const decoder = new FrameDecoder();
    assert.deepEqual(decoder.push(encodeFrame({ id: 1, value: 'ok' })), [{ id: 1, value: 'ok' }]);
    decoder.end();
});

test('обрабатывает частичное чтение заголовка и тела', () => {
    const frame = encodeFrame({ id: 2, text: 'fragmented' });
    const decoder = new FrameDecoder();
    assert.deepEqual(decoder.push(frame.subarray(0, 2)), []);
    assert.deepEqual(decoder.push(frame.subarray(2, 7)), []);
    assert.deepEqual(decoder.push(frame.subarray(7)), [{ id: 2, text: 'fragmented' }]);
    decoder.end();
});

test('извлекает несколько кадров из одного TCP-фрагмента', () => {
    const decoder = new FrameDecoder();
    assert.deepEqual(decoder.push(Buffer.concat([encodeFrame({ id: 1 }), encodeFrame({ id: 2 })])), [{ id: 1 }, { id: 2 }]);
});

test('отклоняет кадр больше установленного лимита', () => {
    const decoder = new FrameDecoder({ maxFrameBytes: 4 });
    assert.throws(() => decoder.push(encodeFrame({ too: 'long' })), FrameProtocolError);
});

test('распознаёт EOF внутри незавершённого кадра', () => {
    const frame = encodeFrame({ id: 3 });
    const decoder = new FrameDecoder();
    decoder.push(frame.subarray(0, frame.length - 1));
    assert.throws(() => decoder.end(), /EOF внутри кадра/);
});

test('отклоняет некорректный JSON', () => {
    const payload = Buffer.from('{bad');
    const header = Buffer.alloc(4); header.writeUInt32BE(payload.length);
    const decoder = new FrameDecoder();
    assert.throws(() => decoder.push(Buffer.concat([header, payload])), /Некорректный JSON/);
});
