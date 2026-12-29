// Тесты сервиса авторизации (services/*) через HTTP. Модели замоканы в памяти.
const request = require('supertest');
const express = require('express');
const cookieParser = require('../middleware/cookieParser');

jest.mock('../models/models', () => {
    const makeStore = () => {
        const rows = [];
        let seq = 1;
        const matches = (row, where) => Object.entries(where || {}).every(([k, v]) => row[k] === v);
        return {
            rows,
            findOne: async ({ where }) => rows.find(r => matches(r, where)) || null,
            findByPk: async (id) => rows.find(r => r.id === id) || null,
            findAll: async () => rows.slice(),
            create: async (data) => {
                const row = { id: seq++, isActivated: false, ...data };
                row.save = async () => row;
                rows.push(row);
                return row;
            },
            destroy: async ({ where }) => {
                let n = 0;
                for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) { rows.splice(i, 1); n++; }
                return n;
            },
        };
    };
    return { User: makeStore(), Token: makeStore() };
});

// Сервис шлёт письмо через mailService — мокаем и запоминаем ссылку активации.
jest.mock('../services/mail-service', () => ({
    sendActivationMail: jest.fn().mockResolvedValue(true),
}));

const { User, Token } = require('../models/models');
const mailService = require('../services/mail-service');
const userRouter = require('../routes/userRouter');
const authMiddleware = require('../middleware/authMiddleware');

const app = express();
app.use(express.json());
app.use(cookieParser);
app.use('/api/user', userRouter);
app.get('/api/protected', authMiddleware, (req, res) => res.json({ user: req.user }));
app.use((err, req, res, next) => res.status(err.status || 500).json({ message: err.message }));

const register = (body) => request(app).post('/api/user/register').send(body);
const activate = (link) => request(app).get('/api/user/activate/' + link);
const login = (body) => request(app).post('/api/user/login').send(body);

const getLastActivationLink = () => {
    const calls = mailService.sendActivationMail.mock.calls;
    const last = calls[calls.length - 1];
    if (!last) return null;
    // второй аргумент — полный URL, забираем последний сегмент (UUID)
    return last[1].split('/').pop();
};

const registerAndActivate = async ({ login: l, password, email }) => {
    const reg = await register({ login: l, password, email });
    if (reg.status >= 300) return { reg };
    const link = getLastActivationLink();
    const act = await activate(link);
    return { reg, link, act };
};

beforeEach(() => {
    User.rows.length = 0;
    Token.rows.length = 0;
    mailService.sendActivationMail.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('POST /api/user/register', () => {
    it('400 — логин отсутствует / короче 3 / длиннее 50', async () => {
        for (const l of [undefined, 'ab', 'a'.repeat(51)]) {
            const res = await register({ login: l, password: '123456', email: 'v@x.ru' });
            expect(res.status).toBe(400);
            expect(res.body.message).toBe('Логин должен быть от 3 до 50 символов');
        }
        expect(User.rows).toHaveLength(0);
    });

    it('400 — пароль отсутствует / короче 6', async () => {
        for (const password of [undefined, '12345']) {
            const res = await register({ login: 'vasya', password, email: 'v@x.ru' });
            expect(res.status).toBe(400);
            expect(res.body.message).toBe('Пароль должен быть минимум 6 символов');
        }
    });

    it('400 — невалидный / пустой / отсутствующий email', async () => {
        expect((await register({ login: 'vasya', password: '123456', email: 'bad' })).body.message)
            .toBe('Укажите корректный email');
        expect((await register({ login: 'vasya', password: '123456', email: '' })).body.message)
            .toBe('Укажите корректный email');
        expect((await register({ login: 'vasya', password: '123456' })).body.message)
            .toBe('Укажите корректный email');
    });

    it('400 — email уже занят (после активации)', async () => {
        await registerAndActivate({ login: 'first', password: '123456', email: 'a@b.ru' });
        const res = await register({ login: 'second', password: '123456', email: 'a@b.ru' });
        expect(res.status).toBe(400);
        expect(res.body.message).toBe('Пользователь с таким email уже существует');
    });

    it('400 — логин уже занят (после активации)', async () => {
        await registerAndActivate({ login: 'vasya', password: '123456', email: 'v@x.ru' });
        const res = await register({ login: 'vasya', password: '654321', email: 'other@x.ru' });
        expect(res.status).toBe(400);
        expect(res.body.message).toBe('Пользователь с таким login уже существует');
    });

    it('успешная регистрация — только письмо, User ещё не создан', async () => {
        const res = await register({ login: 'vasya', password: '123456', email: 'v@x.ru' });
        expect(res.status).toBe(201);
        expect(res.body.needActivation).toBe(true);
        expect(res.body.email).toBe('v@x.ru');
        expect(res.body.message).toMatch(/подтверждением/i);
        expect(User.rows).toHaveLength(0);
        expect(mailService.sendActivationMail).toHaveBeenCalledTimes(1);
        expect(getLastActivationLink()).toEqual(expect.any(String));
    });

    it('активация создаёт User с isActivated=true и хешированным паролем', async () => {
        const { link, act } = await registerAndActivate({ login: 'vasya', password: '123456', email: 'v@x.ru' });
        expect(act.status).toBe(302);
        expect(User.rows).toHaveLength(1);
        expect(User.rows[0].login).toBe('vasya');
        expect(User.rows[0].email).toBe('v@x.ru');
        expect(User.rows[0].isActivated).toBe(true);
        expect(User.rows[0].password).not.toBe('123456');
        expect(User.rows[0].password).toHaveLength(60);

        // повторная активация — редирект с activated=0
        const reused = await activate(link);
        expect(reused.status).toBe(302);
        expect(reused.headers.location).toContain('activated=0');

        // несуществующая ссылка — редирект с activated=0
        const invalid = await activate('nope');
        expect(invalid.status).toBe(302);
        expect(invalid.headers.location).toContain('activated=0');
    });

    it('граничные длины логина: 3 и 50 принимаются', async () => {
        const r1 = await register({ login: 'abc', password: '123456', email: 'a@b.ru' });
        expect(r1.status).toBe(201);
        expect((await activate(getLastActivationLink())).status).toBe(302);

        const r2 = await register({ login: 'a'.repeat(50), password: '123456', email: 'b@b.ru' });
        expect(r2.status).toBe(201);
    });
});

describe('POST /api/user/login', () => {
    beforeEach(async () => {
        await registerAndActivate({ login: 'vasya', password: '123456', email: 'v@x.ru' });
    });

    it('вход по логину и по email', async () => {
        for (const body of [{ login: 'vasya' }, { email: 'v@x.ru' }]) {
            const res = await login({ ...body, password: '123456' });
            expect(res.status).toBe(200);
            expect(res.body.user.login).toBe('vasya');
            expect(res.body.accessToken).toEqual(expect.any(String));
        }
    });

    it('400 — неверный пароль / несуществующий пользователь / пустое тело', async () => {
        expect((await login({ login: 'vasya', password: 'wrong!' })).body.message).toBe('Неверный пароль');
        expect((await login({ login: 'nobody', password: '123456' })).status).toBe(400);
        expect((await login({})).status).toBe(400);
    });

    it('неактивированный пользователь (до активации User ещё не создан -> 400)', async () => {
        await register({ login: 'petya', password: '123456', email: 'p@x.ru' });
        const res = await login({ login: 'petya', password: '123456' });
        expect(res.status).toBe(400);
    });
});

describe('refresh / logout / защищённые маршруты', () => {
    it('защищённый маршрут: 401 без токена, 200 с access-токеном', async () => {
        expect((await request(app).get('/api/protected')).status).toBe(401);
        expect((await request(app).get('/api/protected').set('Authorization', 'Bearer garbage')).status).toBe(401);

        await registerAndActivate({ login: 'vasya', password: '123456', email: 'v@x.ru' });
        const { body } = await login({ login: 'vasya', password: '123456' });
        const res = await request(app).get('/api/protected').set('Authorization', 'Bearer ' + body.accessToken);
        expect(res.status).toBe(200);
        expect(res.body.user.login).toBe('vasya');
    });

    it('GET /users — только с токеном, без хешей паролей', async () => {
        expect((await request(app).get('/api/user/users')).status).toBe(401);

        await registerAndActivate({ login: 'vasya', password: '123456', email: 'v@x.ru' });
        const { body } = await login({ login: 'vasya', password: '123456' });
        const res = await request(app).get('/api/user/users').set('Authorization', 'Bearer ' + body.accessToken);
        expect(res.status).toBe(200);
        expect(res.body).toHaveLength(1);
        expect(res.body[0].login).toBe('vasya');
        expect(res.body[0].password).toBeUndefined();
    });

    it('refresh по cookie выдаёт новые токены, без cookie — 401', async () => {
        expect((await request(app).post('/api/user/refresh')).status).toBe(401);

        await registerAndActivate({ login: 'vasya', password: '123456', email: 'v@x.ru' });
        const reg = await login({ login: 'vasya', password: '123456' });
        expect(reg.headers['set-cookie'][0]).toMatch(/^refreshToken=.*HttpOnly/);

        const cookie = reg.headers['set-cookie'][0].split(';')[0];
        const res = await request(app).post('/api/user/refresh').set('Cookie', cookie);
        expect(res.status).toBe(200);
        expect(res.body.user.login).toBe('vasya');
        expect(Token.rows.some(r => r.refreshToken === res.body.refreshToken)).toBe(true);
    });

    it('logout удаляет refresh-токен, после чего refresh даёт 401', async () => {
        await registerAndActivate({ login: 'vasya', password: '123456', email: 'v@x.ru' });
        const reg = await login({ login: 'vasya', password: '123456' });
        const cookie = reg.headers['set-cookie'][0].split(';')[0];
        const tokenValue = cookie.split('=')[1];

        expect((await request(app).post('/api/user/logout').set('Cookie', cookie)).status).toBe(200);
        expect(Token.rows.some(r => r.refreshToken === tokenValue)).toBe(false);
        expect((await request(app).post('/api/user/refresh').set('Cookie', cookie)).status).toBe(401);
    });
});