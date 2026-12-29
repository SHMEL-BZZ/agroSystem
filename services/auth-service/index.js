require('dotenv').config()
const path = require('path')
const express = require('express')
const cors = require('cors')
const morgan = require('morgan')
const sequelize = require('./db')
require('./models/models')
const cookieParser = require('./middleware/cookieParser')
const userRouter = require('./routes/userRouter')
const userService = require('./services/user-service')
const { pending } = userService

const app = express()
const PORT = process.env.AUTH_PORT || 5001
const isProd = process.env.NODE_ENV === 'production'

// P3: логи в двух режимах
app.use(morgan(isProd ? 'combined' : 'dev'))
app.use(cors(require('./middleware/corsOptions')))
app.use(express.json())
app.use(cookieParser)

app.use('/api/user', userRouter)

// P2: фоновая очистка истёкших записей pending
setInterval(() => {
    const now = Date.now()
    for (const [login, entry] of pending.entries()) {
        if (entry.expires < now) pending.delete(login)
    }
}, 10 * 60 * 1000).unref?.()

// P3: нативный аддон check_password
const addonRel = process.env.NATIVE_ADDON_PATH || './native/build/Release/check_password_native.node'
const addonAbs = path.resolve(__dirname, addonRel)
let nativePassword = null
try {
    nativePassword = require(addonAbs)
    console.log(`[NATIVE] loaded: ${addonAbs}`)
} catch (e) {
    console.warn(`[NATIVE] failed to load ${addonAbs}: ${e.message}`)
}

// P2: отладочный роут истечения (в production отключён)
if (!isProd) {
    app.post('/_debug/expire/:login', (req, res) => {
        const result = userService.expirePending(req.params.login)
        if (!result) return res.status(404).json({ error: 'not found' })
        res.json({ ok: true, ...result })
    })
}

// P3: отладочный роут проверки пароля через нативный аддон
app.post('/_debug/native-check', (req, res) => {
    if (!nativePassword) return res.status(503).json({ error: 'native addon not loaded' })
    const password = typeof req.body?.password === 'string' ? req.body.password : ''
    const result = nativePassword.checkPassword(password)
    res.json({ ok: true, result })
})

app.use((err, req, res, next) => {
    if (err.status) {
        return res.status(err.status).json({ message: err.message, code: err.code, email: err.email })
    }
    if (err.name === 'SequelizeUniqueConstraintError') {
        return res.status(409).json({ message: 'Такая запись уже существует' })
    }
    console.error(err)
    const payload = { message: 'Внутренняя ошибка сервера' }
    if (!isProd && err.stack) payload.stack = err.stack
    return res.status(500).json(payload)
})

module.exports = app

if (require.main === module) {
    const start = async () => {
        try {
            await sequelize.authenticate()
            console.log('Auth Service: подключение к базе успешно.')
            await sequelize.sync()
            app.listen(PORT, () => console.log(`Auth Service запущен на порту ${PORT}`))
        } catch (e) {
            console.error('Ошибка запуска Auth Service:', e)
            process.exit(1)
        }
    }
    start()
}