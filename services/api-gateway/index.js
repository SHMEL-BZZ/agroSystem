const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const cors = require('cors');
require('dotenv').config();

const app = express();
app.use(cors({
    origin: 'http://localhost:3002', // Точный адрес твоего фронтенда
    credentials: true // Разрешаем передавать куки и заголовки авторизации
}));

app.use('/api/auth', createProxyMiddleware({
    target: 'http://localhost:3001',
    changeOrigin: true,
    pathRewrite: {
        '^/api/auth': '',
    },
}));

app.use(createProxyMiddleware({
    target: 'http://localhost:5000',
    changeOrigin: true,
    pathFilter: '/api',
}));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`API Gateway работает на порту ${PORT}`);
});