// services/auth-service/test/test-registration.js
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.API_URL = 'http://api.test';
// Проверяем, что берётся первый адрес из списка и срезается слэш в конце
process.env.CLIENT_URL = 'http://client.test/, http://other.test';

const request = require('supertest');
const express = require('express');
const bcrypt = require('bcryptjs');

// Мок моделей: настоящая база не нужна
jest.mock('../models/models', () => ({
    User: {
        findOne: jest.fn(),
        findByPk: jest.fn(),
        create: jest.fn(),
    },
    Token: {
        create: jest.fn(),
    },
}));

// Мок почты: письма не отправляются
jest.mock('../services/mail-service', () => ({
    sendActivationMail: jest.fn(),
}));

const DAY = 24 * 60 * 60 * 1000;
const CODE_TTL = 2 * 60 * 1000;
const LINK_PREFIX = 'http://api.test/api/user/activate/';
const VALID = { login: 'vasya', password: '123456', email: 'vasya@example.com' };

let app;
let User;
let Token;
let mailService;

beforeEach(() => {
    // Заявки и коды активации хранятся в памяти модулей,
    // поэтому каждый тест загружает их заново
    jest.resetModules();

    ({ User, Token } = require('../models/models'));
    mailService = require('../services/mail-service');
    const controller = require('../controllers/userController');

    User.findOne.mockResolvedValue(null);
    User.create.mockImplementation(async (data) => ({ id: 42, ...data }));
    User.findByPk.mockImplementation(async (id) => ({
        id,
        login: VALID.login,
        email: VALID.email,
        isActivated: true,
    }));
    Token.create.mockResolvedValue({});
    mailService.sendActivationMail.mockResolvedValue(true);

    // Контроллер подключается напрямую: пути здесь тестовые, userRouter не проверяется
    app = express();
    app.use(express.json());
    app.post('/register', controller.registration);
    app.get('/activate/:link', controller.activate);
    app.post('/exchange', controller.exchangeActivation);
    app.post('/resend', controller.resendActivation);
    app.use((err, req, res, next) => {
        res.status(err.status || 500).json({ message: err.message });
    });
});

afterEach(() => {
    jest.restoreAllMocks();
});

// ─── Помощники ───
const register = (body = VALID) => request(app).post('/register').send(body);

const sentLink = (call = 0) => mailService.sendActivationMail.mock.calls[call][1];

const linkId = (call = 0) => sentLink(call).slice(LINK_PREFIX.length);

const activate = (id) => request(app).get(`/activate/${id}`);

const registerAndActivate = async () => {
    await register();
    const res = await activate(linkId());
    const code = new URL(res.headers.location).searchParams.get('code');
    return { res, code };
};

const shiftTime = (ms) => {
    const later = Date.now() + ms;
    jest.spyOn(Date, 'now').mockReturnValue(later);
};

const exists = (field) => {
    User.findOne.mockImplementation(async ({ where }) => (where[field] ? { id: 1 } : null));
};

describe('Регистрация', () => {
    describe('Валидация', () => {
        const cases = [
            ['login отсутствует', { login: undefined }, 'Логин должен быть от 3 до 50 символов'],
            ['login не строка', { login: 12345 }, 'Логин должен быть от 3 до 50 символов'],
            ['login короче 3 символов', { login: 'ab' }, 'Логин должен быть от 3 до 50 символов'],
            ['login длиннее 50 символов', { login: 'a'.repeat(51) }, 'Логин должен быть от 3 до 50 символов'],
            ['password отсутствует', { password: undefined }, 'Пароль должен быть минимум 6 символов'],
            ['password не строка', { password: 123456 }, 'Пароль должен быть минимум 6 символов'],
            ['password короче 6 символов', { password: '12345' }, 'Пароль должен быть минимум 6 символов'],
            ['email отсутствует', { email: undefined }, 'Укажите корректный email'],
            ['email без @', { email: 'not-an-email' }, 'Укажите корректный email'],
            ['email без точки в домене', { email: 'a@b' }, 'Укажите корректный email'],
            ['email с пробелом', { email: 'a b@example.com' }, 'Укажите корректный email'],
        ];

        it.each(cases)('400: %s', async (_name, override, message) => {
            const res = await register({ ...VALID, ...override });

            expect(res.status).toBe(400);
            expect(res.body.message).toBe(message);
            expect(User.findOne).not.toHaveBeenCalled();
            expect(mailService.sendActivationMail).not.toHaveBeenCalled();
        });

        it.each([
            ['login из 3 символов', { login: 'abc' }],
            ['login из 50 символов', { login: 'a'.repeat(50) }],
            ['password из 6 символов', { password: 'abcdef' }],
        ])('201: граница, %s', async (_name, override) => {
            const res = await register({ ...VALID, ...override });

            expect(res.status).toBe(201);
        });
    });

    describe('Уникальность', () => {
        it.each(['email', 'login'])('400: %s уже занят', async (field) => {
            exists(field);

            const res = await register();

            expect(res.status).toBe(400);
            expect(res.body.message).toBe(`Пользователь с таким ${field} уже существует`);
            expect(mailService.sendActivationMail).not.toHaveBeenCalled();
        });
    });

    describe('Успешная заявка', () => {
        it('201: просит подтвердить почту и не выдаёт токены', async () => {
            const res = await register();

            expect(res.status).toBe(201);
            expect(res.body).toEqual({
                needActivation: true,
                email: VALID.email,
                message: 'Письмо с подтверждением отправлено на почту',
            });
            expect(res.headers['set-cookie']).toBeUndefined();
            expect(Token.create).not.toHaveBeenCalled();
        });

        it('не создаёт пользователя до подтверждения', async () => {
            await register();

            expect(User.create).not.toHaveBeenCalled();
        });

        it('отправляет на указанный email ссылку активации', async () => {
            await register();

            expect(mailService.sendActivationMail).toHaveBeenCalledTimes(1);
            expect(mailService.sendActivationMail.mock.calls[0][0]).toBe(VALID.email);
            expect(sentLink().startsWith(LINK_PREFIX)).toBe(true);
            expect(linkId()).toMatch(/^[0-9a-f-]{36}$/);
        });

        it('201, даже если письмо не отправилось', async () => {
            mailService.sendActivationMail.mockResolvedValue(false);

            const res = await register();

            expect(res.status).toBe(201);
        });

        it('повторная регистрация отменяет прежнюю ссылку', async () => {
            await register();
            await register();

            const oldRes = await activate(linkId(0));
            const newRes = await activate(linkId(1));

            expect(oldRes.headers.location).toBe('http://client.test/login?activated=0');
            expect(newRes.headers.location).toContain('activated=1');
            expect(User.create).toHaveBeenCalledTimes(1);
        });
    });

    describe('Ошибки сервера', () => {
        it('500: падает User.findOne', async () => {
            User.findOne.mockRejectedValue(new Error('DB is down'));

            const res = await register();

            expect(res.status).toBe(500);
            expect(mailService.sendActivationMail).not.toHaveBeenCalled();
        });
    });
});

describe('Активация по ссылке', () => {
    it('создаёт активированного пользователя с хешем пароля', async () => {
        await registerAndActivate();

        expect(User.create).toHaveBeenCalledTimes(1);
        const data = User.create.mock.calls[0][0];
        expect(data).toMatchObject({
            login: VALID.login,
            email: VALID.email,
            isActivated: true,
        });
        expect(data.password).not.toBe(VALID.password);
        expect(await bcrypt.compare(VALID.password, data.password)).toBe(true);
    });

    it('ставит refresh-cookie и перенаправляет на клиент с кодом', async () => {
        const { res, code } = await registerAndActivate();

        expect(res.status).toBe(302);
        expect(res.headers.location).toBe(`http://client.test/login?activated=1&code=${code}`);
        expect(code).toMatch(/^[0-9a-f-]{36}$/);
        const cookie = res.headers['set-cookie'][0];
        expect(cookie).toMatch(/^refreshToken=/);
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('SameSite=Lax');
        expect(Token.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 42 }));
    });

    it('неизвестная ссылка ведёт на activated=0', async () => {
        const res = await activate('unknown');

        expect(res.status).toBe(302);
        expect(res.headers.location).toBe('http://client.test/login?activated=0');
        expect(User.create).not.toHaveBeenCalled();
    });

    it('ссылка одноразовая', async () => {
        await registerAndActivate();

        const res = await activate(linkId());

        expect(res.headers.location).toBe('http://client.test/login?activated=0');
        expect(User.create).toHaveBeenCalledTimes(1);
    });

    it('ссылка старше 24 часов не действует', async () => {
        await register();
        shiftTime(DAY + 1000);

        const res = await activate(linkId());

        expect(res.headers.location).toBe('http://client.test/login?activated=0');
        expect(User.create).not.toHaveBeenCalled();
    });

    it.each(['email', 'login'])('%s заняли до перехода по ссылке', async (field) => {
        await register();
        exists(field);

        const res = await activate(linkId());

        expect(res.headers.location).toBe('http://client.test/login?activated=0');
        expect(User.create).not.toHaveBeenCalled();
    });

    it('500: падает User.create', async () => {
        await register();
        User.create.mockRejectedValue(new Error('DB is down'));

        const res = await activate(linkId());

        expect(res.status).toBe(500);
        expect(Token.create).not.toHaveBeenCalled();
    });
});

describe('Обмен кода активации на токены', () => {
    it('возвращает токены и ставит cookie', async () => {
        const { code } = await registerAndActivate();

        const res = await request(app).post('/exchange').send({ code });

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('accessToken');
        expect(res.body).toHaveProperty('refreshToken');
        expect(res.body.user.id).toBe(42);
        expect(res.headers['set-cookie'][0]).toMatch(/^refreshToken=/);
    });

    it('401: код одноразовый', async () => {
        const { code } = await registerAndActivate();
        await request(app).post('/exchange').send({ code });

        const res = await request(app).post('/exchange').send({ code });

        expect(res.status).toBe(401);
    });

    it('401: код старше 2 минут', async () => {
        const { code } = await registerAndActivate();
        shiftTime(CODE_TTL + 1000);

        const res = await request(app).post('/exchange').send({ code });

        expect(res.status).toBe(401);
    });

    it.each([{}, { code: 'unknown' }])('401: неверный код %j', async (body) => {
        const res = await request(app).post('/exchange').send(body);

        expect(res.status).toBe(401);
    });
});

describe('Повторная отправка письма', () => {
    it.each(['login', 'email'])('по %s отправляет ту же ссылку', async (field) => {
        await register();

        const res = await request(app).post('/resend').send({ [field]: VALID[field] });

        expect(res.status).toBe(200);
        expect(res.body.message).toBe('Письмо отправлено повторно');
        expect(mailService.sendActivationMail).toHaveBeenCalledTimes(2);
        expect(sentLink(1)).toBe(sentLink(0));
    });

    it.each([{}, { login: 'nobody' }])('400: заявки нет, %j', async (body) => {
        const res = await request(app).post('/resend').send(body);

        expect(res.status).toBe(400);
        expect(res.body.message).toBe('Заявка не найдена — зарегистрируйтесь заново');
        expect(mailService.sendActivationMail).not.toHaveBeenCalled();
    });

    it('400: заявка старше 24 часов', async () => {
        await register();
        shiftTime(DAY + 1000);

        const res = await request(app).post('/resend').send({ login: VALID.login });

        expect(res.status).toBe(400);
    });

    it('500: письмо не отправилось', async () => {
        await register();
        mailService.sendActivationMail.mockResolvedValue(false);

        const res = await request(app).post('/resend').send({ login: VALID.login });

        expect(res.status).toBe(500);
        expect(res.body.message).toBe('Не удалось отправить письмо, попробуйте позже');
    });
});