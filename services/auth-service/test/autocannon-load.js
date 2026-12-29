const autocannon = require('autocannon');

const instance = autocannon({
    url: 'http://localhost:5000/api/auth/registration',
    connections: 100,
    duration: 30,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
        login: 'testuser',
        password: 'secret123',
        email: 'test@example.com'
    })
});

autocannon.track(instance, { renderProgressBar: true });