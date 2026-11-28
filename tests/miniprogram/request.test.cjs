const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../miniprogram/utils/request.js'), 'utf8');
const coldStart = {
  errCode: 102002,
  errMsg: 'cloud.callContainer:fail 102002 . cloud.callContainer:fail system error. code: 102002'
};
const success = data => ({ statusCode: 200, data: { code: 0, data } });

function transport(respond) {
  let now = 0;
  const calls = [];
  const timers = [];
  const delays = [];
  const module = { exports: {} };
  vm.runInNewContext(source, {
    module,
    require: () => ({ env: 'test-env', service: 'test-service' }),
    Date: { now: () => now },
    setTimeout(callback, delay) {
      delays.push(delay);
      timers.push({ callback, at: now + delay });
    },
    wx: {
      getDeviceInfo: () => ({ platform: 'ios' }),
      getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
      request: () => assert.fail('A phone must not fall back to localhost'),
      cloud: { callContainer(options) {
        calls.push(options);
        respond(options, calls.length, milliseconds => { now += milliseconds; });
      } }
    }
  });
  function nextTimer(lateBy = 0) {
    timers.sort((a, b) => a.at - b.at);
    const timer = timers.shift();
    assert.ok(timer, 'Expected a scheduled retry');
    now = Math.max(now, timer.at) + lateBy;
    timer.callback();
  }
  return {
    request: module.exports.request, calls, timers, delays, nextTimer,
    now: () => now,
    finishRetries() {
      let count = 0;
      while (timers.length) {
        assert.ok(count++ < 20, 'Retries must be bounded');
        nextTimer();
      }
    }
  };
}

test('a cold-start read stays pending and automatically recovers with the same request details', async () => {
  const h = transport((options, attempt) => {
    if (attempt < 3) options.fail(coldStart);
    else options.success(success({ title: '伤寒论' }));
  });
  let settled = false;
  const result = h.request({ path: '/api/books/7', method: 'get', data: { page: 1 }, header: { Authorization: 'test-token' } });
  result.then(() => { settled = true; }, () => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false);
  assert.equal(h.calls.length, 1);
  h.nextTimer();
  await Promise.resolve();
  assert.equal(settled, false);
  h.nextTimer();
  assert.deepEqual(await result, { title: '伤寒论' });
  assert.deepEqual(h.delays, [1000, 2000]);
  assert.equal(h.timers.length, 0);
  for (const call of h.calls) {
    assert.equal(call.path, '/api/books/7');
    assert.equal(call.method, 'GET');
    assert.equal(call.data.page, 1);
    assert.equal(call.config.env, 'test-env');
    assert.equal(call.header['X-WX-SERVICE'], 'test-service');
    assert.equal(call.header.Authorization, 'test-token');
    assert.ok(call.timeout > 0 && call.timeout <= 10000);
  }
});

test('temporary SDK errors are recognized from either their code or their message', async () => {
  for (const failure of [
    { errCode: 102002 }, { errCode: '102002' }, { code: 102002 },
    { errMsg: coldStart.errMsg }, { errMsg: 'cloud.callContainer:fail timeout' },
    { errMsg: 'request:fail network disconnected' }, { errMsg: 'socket connection closed' }
  ]) {
    const h = transport((options, attempt) => attempt === 1 ? options.fail(failure) : options.success(success('ready')));
    const result = h.request({ path: '/api/cases' });
    h.finishRetries();
    assert.equal(await result, 'ready');
    assert.equal(h.calls.length, 2);
  }
});

test('a lasting outage stops retrying and shows a readable error while preserving SDK diagnostics', async () => {
  const h = transport(options => options.fail(coldStart));
  const result = assert.rejects(h.request({ path: '/api/books' }), error => {
    assert.equal(error.message, '服务暂时不可用，请稍后重新加载');
    assert.equal(error.errCode, 102002);
    assert.equal(error.errMsg, coldStart.errMsg);
    assert.equal(error.originalError, coldStart);
    return true;
  });
  h.finishRetries();
  await result;
  assert.equal(h.calls.length, 6);
  assert.deepEqual(h.delays, [1000, 2000, 4000, 8000, 15000]);
  assert.equal(h.timers.length, 0);
});

test('slow requests share a forty-five-second budget instead of multiplying timeout waits', async () => {
  const h = transport((options, attempt, elapse) => {
    elapse(options.timeout);
    options.fail({ errMsg: 'cloud.callContainer:fail timeout' });
  });
  const result = assert.rejects(h.request({ path: '/api/books' }), /连接超时/);
  h.finishRetries();
  await result;
  assert.equal(h.now(), 45000);
  assert.deepEqual(h.calls.map(call => call.timeout), [10000, 10000, 10000, 8000]);
});

test('fast SDK failures still give a container thirty seconds to become ready', async () => {
  const h = transport(options => {
    if (h.now() < 30000) options.fail(coldStart);
    else options.success(success('ready'));
  });
  const result = h.request({ path: '/api/books' });
  h.finishRetries();
  assert.equal(await result, 'ready');
  assert.equal(h.now(), 30000);
});

test('returning from the background after the retry deadline does not send stale requests', async () => {
  const h = transport(options => options.fail(coldStart));
  const result = assert.rejects(h.request({ path: '/api/books' }), /服务暂时不可用/);
  h.nextTimer(60000);
  await result;
  assert.equal(h.calls.length, 1);
  assert.equal(h.timers.length, 0);
});

test('gateway failures recover automatically but successful responses never retry', async () => {
  for (const statusCode of [502, 503, 504]) {
    const h = transport((options, attempt) => options.success(attempt === 1
      ? { statusCode, data: '<html>Service unavailable</html>' } : success('ready')));
    const result = h.request({ path: '/api/meridian-atlas' });
    h.finishRetries();
    assert.equal(await result, 'ready');
    assert.equal(h.calls.length, 2);
  }
  const h = transport(options => options.success(success('ready')));
  assert.equal(await h.request({ path: '/api/books' }), 'ready');
  assert.equal(h.calls.length, 1);
  assert.equal(h.timers.length, 0);
});

test('exhausted gateway retries keep the status and response data for API fallback logic', async () => {
  const h = transport(options => options.success({ statusCode: 503, data: { data: { reason: 'busy' } } }));
  const result = assert.rejects(h.request({ path: '/api/meridian-atlas' }), error => {
    assert.equal(error.status, 503);
    assert.equal(error.data.reason, 'busy');
    assert.match(error.message, /服务暂时不可用/);
    return true;
  });
  h.finishRetries();
  await result;
  assert.equal(h.calls.length, 6);
});

test('login and writes are never replayed after SDK or gateway failures', async () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    for (const response of [null, { statusCode: 503, data: {} }]) {
      const h = transport(options => response ? options.success(response) : options.fail(coldStart));
      await assert.rejects(h.request({ path: method === 'POST' ? '/api/personal/session' : '/api/personal/records', method }));
      assert.equal(h.calls.length, 1);
      assert.equal(h.timers.length, 0);
      assert.equal(h.calls[0].timeout, undefined);
    }
  }
});

test('authorization, missing routes and business failures fail immediately with their original details', async () => {
  for (const statusCode of [200, 400, 401, 403, 404, 422, 429, 500]) {
    const h = transport(options => options.success({ statusCode, data: { code: 1, errorMsg: '业务错误', data: { reason: 'invalid' } } }));
    await assert.rejects(h.request({ path: '/api/books' }), error => {
      assert.equal(error.message, '业务错误');
      assert.equal(error.status, statusCode);
      assert.equal(error.data.reason, 'invalid');
      return true;
    });
    assert.equal(h.calls.length, 1);
    assert.equal(h.timers.length, 0);
  }
  const h = transport(options => options.fail({ errCode: -501000, errMsg: 'Your server is Forbidden For CallContainer' }));
  await assert.rejects(h.request({ path: '/api/books' }), error => error.errCode === -501000);
  assert.equal(h.calls.length, 1);
  assert.equal(h.timers.length, 0);
});

test('concurrent startup reads have independent retries and a later manual reload gets a fresh budget', async () => {
  const attempts = {};
  let available = false;
  const h = transport(options => {
    attempts[options.path] = (attempts[options.path] || 0) + 1;
    if (available || (options.path === '/api/cases' && attempts[options.path] === 2)) options.success(success(options.path));
    else options.fail(coldStart);
  });
  const books = assert.rejects(h.request({ path: '/api/books' }), /服务暂时不可用/);
  const cases = h.request({ path: '/api/cases' });
  h.finishRetries();
  await books;
  assert.equal(await cases, '/api/cases');
  assert.equal(attempts['/api/books'], 6);
  assert.equal(attempts['/api/cases'], 2);
  available = true;
  assert.equal(await h.request({ path: '/api/books' }), '/api/books');
  assert.equal(h.timers.length, 0);
});
