'use strict';

const HEADER_BYTES = 4;
const DEFAULT_MAX_FRAME_BYTES = 1024 * 1024;

class FrameProtocolError extends Error {
    constructor(message) {
        super(message);
        this.name = 'FrameProtocolError';
    }
}

function encodeFrame(value, maxFrameBytes = DEFAULT_MAX_FRAME_BYTES) {
    const payload = Buffer.from(JSON.stringify(value), 'utf8');
    if (payload.length === 0 || payload.length > maxFrameBytes) {
        throw new FrameProtocolError(`Размер кадра ${payload.length} байт превышает допустимый предел ${maxFrameBytes}`);
    }
    const header = Buffer.alloc(HEADER_BYTES);
    header.writeUInt32BE(payload.length, 0);
    return Buffer.concat([header, payload]);
}

class FrameDecoder {
    constructor({ maxFrameBytes = DEFAULT_MAX_FRAME_BYTES } = {}) {
        if (!Number.isInteger(maxFrameBytes) || maxFrameBytes < 1) {
            throw new TypeError('maxFrameBytes должен быть положительным целым числом');
        }
        this.maxFrameBytes = maxFrameBytes;
        this.buffer = Buffer.alloc(0);
    }

    push(chunk) {
        if (!Buffer.isBuffer(chunk)) chunk = Buffer.from(chunk);
        if (chunk.length) this.buffer = this.buffer.length
            ? Buffer.concat([this.buffer, chunk])
            : chunk;

        const messages = [];
        while (this.buffer.length >= HEADER_BYTES) {
            const length = this.buffer.readUInt32BE(0);
            if (length === 0 || length > this.maxFrameBytes) {
                this.buffer = Buffer.alloc(0);
                throw new FrameProtocolError(`Недопустимая длина кадра: ${length}`);
            }
            if (this.buffer.length < HEADER_BYTES + length) break;

            const payload = this.buffer.subarray(HEADER_BYTES, HEADER_BYTES + length);
            this.buffer = this.buffer.subarray(HEADER_BYTES + length);
            try {
                messages.push(JSON.parse(payload.toString('utf8')));
            } catch (error) {
                this.buffer = Buffer.alloc(0);
                throw new FrameProtocolError(`Некорректный JSON в кадре: ${error.message}`);
            }
        }
        return messages;
    }

    end() {
        if (this.buffer.length !== 0) {
            const received = this.buffer.length;
            this.buffer = Buffer.alloc(0);
            throw new FrameProtocolError(`EOF внутри кадра: получено ${received} байт незавершённых данных`);
        }
    }
}

module.exports = { HEADER_BYTES, DEFAULT_MAX_FRAME_BYTES, FrameProtocolError, encodeFrame, FrameDecoder };
