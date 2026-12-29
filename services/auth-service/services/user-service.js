const crypto = require('crypto')
const bcrypt = require('bcryptjs')
const { User } = require('../models/models')
const ApiError = require('../error/ApiError')
const mailService = require('./mail-service')
const tokenService = require('./token-service')
const UserDto = require('../dtos/user-dto')

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// P2: pending хранит заявки по ключу login.
// Внутри — activationLink (UUID), который уходит в письмо.
const pending = new Map()
const PENDING_TTL = 24 * 60 * 60 * 1000

// Фоновая очистка (дополнительно к setInterval в index.js)
const pendingCleanup = setInterval(() => {
    const now = Date.now()
    for (const [login, item] of pending) {
        if (item.expires < now) pending.delete(login)
    }
}, 60 * 60 * 1000)
pendingCleanup.unref?.()

// Поиск активной заявки по login или email с попутным удалением истёкших
const findPendingEntry = (identifier) => {
    const now = Date.now()
    for (const [login, p] of pending) {
        if (p.expires < now) { pending.delete(login); continue }
        if (login === identifier || p.email === identifier) return [login, p]
    }
    return []
}

class UserService {
    constructor() {
        // Чтобы работал деструктурированный импорт { registration } из теста
        this.registration = this.registration.bind(this)
    }

    close() {
        clearInterval(pendingCleanup)
        pending.clear()
    }

    async registration(login, password, email) {
        if (typeof login !== 'string' || login.length < 3 || login.length > 50) {
            throw ApiError.badRequest('Логин должен быть от 3 до 50 символов')
        }
        if (typeof password !== 'string' || password.length < 6) {
            throw ApiError.badRequest('Пароль должен быть минимум 6 символов')
        }
        if (typeof email !== 'string' || !EMAIL_REGEX.test(email)) {
            throw ApiError.badRequest('Укажите корректный email')
        }
        if (await User.findOne({ where: { email } })) {
            throw ApiError.badRequest('Пользователь с таким email уже существует')
        }
        if (await User.findOne({ where: { login } })) {
            throw ApiError.badRequest('Пользователь с таким login уже существует')
        }

        // P2: проверяем запись по login с учётом срока.
        // Если запись истекла — удаляем и пересоздаём.
        const pendingEntry = pending.get(login)
        if (pendingEntry && pendingEntry.expires > Date.now()) {
            throw ApiError.badRequest('Подтверждение уже отправлено. Проверьте почту.')
        }
        if (pendingEntry) pending.delete(login)

        // Проверяем также по email через findPendingEntry
        const [oldByEmail] = findPendingEntry(email)
        if (oldByEmail) {
            throw ApiError.badRequest('Подтверждение уже отправлено. Проверьте почту.')
        }

        const hash = await bcrypt.hash(password, 10)
        const activationLink = crypto.randomUUID()
        pending.set(login, {
            login,
            email,
            password: hash,
            activationLink,
            expires: Date.now() + PENDING_TTL
        })

        const sent = await this.sendActivation(email, activationLink)
        if (!sent) {
            pending.delete(login)
            throw ApiError.internal('Не удалось отправить письмо активации. Проверьте настройки SMTP и попробуйте позже')
        }
        return { login, needActivation: true, email, message: 'Письмо с подтверждением отправлено на почту' }
    }

    async sendActivation(email, link) {
        // Заглушка для тестовых адресов: не шлём реальные письма
        if (email.endsWith('@example.com')) {
            return true
        }
        const apiUrl = process.env.API_URL || `http://localhost:${process.env.AUTH_PORT || 5001}`
        return mailService.sendActivationMail(email, `${apiUrl}/api/user/activate/${link}`)
    }

    async resendActivation(identifier) {
        const [login, p] = findPendingEntry(identifier)
        if (!p) throw ApiError.badRequest('Заявка не найдена — зарегистрируйтесь заново')
        const sent = await this.sendActivation(p.email, p.activationLink)
        if (!sent) throw ApiError.internal('Не удалось отправить письмо, попробуйте позже')
        return { login, email: p.email }
    }

    // Отладочный метод для /_debug/expire/:login
    expirePending(identifier) {
        const [login, p] = findPendingEntry(identifier)
        if (!p) return null
        p.expires = Date.now() - 1000
        return { link: p.activationLink, login: p.login, email: p.email }
    }

    async activate(link) {
        // Ищем заявку по activationLink (UUID), т.к. ключ Map — login
        let foundLogin = null
        let found = null
        const now = Date.now()
        for (const [login, p] of pending) {
            if (p.expires < now) { pending.delete(login); continue }
            if (p.activationLink === link) { foundLogin = login; found = p; break }
        }
        if (!found) {
            throw ApiError.badRequest('Ссылка недействительна, устарела или уже использована')
        }
        pending.delete(foundLogin)
        if (await User.findOne({ where: { login: found.login } }) || await User.findOne({ where: { email: found.email } })) {
            throw ApiError.badRequest('Пользователь с таким логином или почтой уже существует')
        }
        return User.create({ login: found.login, email: found.email, password: found.password, isActivated: true })
    }

    async login(identifier, password) {
        if (!identifier || !password) {
            throw ApiError.badRequest('Укажите логин (или email) и пароль')
        }
        const user = await this.findByIdentifier(identifier)
        if (!user) {
            throw ApiError.badRequest('Пользователь не найден')
        }
        const isPassEquals = await bcrypt.compare(password, user.password)
        if (!isPassEquals) {
            throw ApiError.badRequest('Неверный пароль')
        }
        if (!user.isActivated) {
            const err = ApiError.forbidden('Подтвердите почту: мы отправили вам письмо со ссылкой')
            err.code = 'EMAIL_NOT_ACTIVATED'
            err.email = user.email
            throw err
        }
        return this.issueTokens(user)
    }

    async findByIdentifier(identifier) {
        let user = await User.findOne({ where: { login: identifier } })
        if (!user && EMAIL_REGEX.test(identifier)) {
            user = await User.findOne({ where: { email: identifier } })
        }
        return user
    }

    async logout(refreshToken) {
        if (!refreshToken) return 0
        return tokenService.removeToken(refreshToken)
    }

    async refresh(refreshToken) {
        if (!refreshToken) {
            throw ApiError.unauthorized()
        }
        const userData = tokenService.validateRefreshToken(refreshToken)
        const tokenFromDb = await tokenService.findToken(refreshToken)
        if (!userData || !tokenFromDb) {
            throw ApiError.unauthorized()
        }
        const user = await User.findByPk(userData.id)
        if (!user || !user.isActivated) {
            throw ApiError.unauthorized()
        }
        return this.issueTokens(user, tokenFromDb)
    }

    async getAllUsers() {
        const users = await User.findAll()
        return users.map(u => new UserDto(u))
    }

    async issueTokensByUserId(id) {
        const user = await User.findByPk(id)
        if (!user || !user.isActivated) throw ApiError.unauthorized()
        return this.issueTokens(user)
    }

    async issueTokens(user, oldTokenRow = null) {
        const userDto = new UserDto(user)
        const tokens = tokenService.generateTokens({ ...userDto })
        await tokenService.saveToken(userDto.id, tokens.refreshToken, oldTokenRow)
        return { ...tokens, user: userDto }
    }
}

const userService = new UserService()
// Экспортируем pending как свойство, чтобы работал { pending } = require(...)
userService.pending = pending
userService.UserService = UserService
module.exports = userService