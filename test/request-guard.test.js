import test from 'node:test'
import assert from 'node:assert/strict'

import { crossOriginResponse } from '../src/request-guard.js'

function request(origin, url = 'http://127.0.0.1:51087/api/dsh-memory/api') {
  return {
    url,
    headers: {
      get(name) {
        return String(name).toLowerCase() === 'origin' ? origin : ''
      },
    },
  }
}

test('Origin 守卫：没有 Origin 的本地调用放行', () => {
  assert.equal(crossOriginResponse(request('')), null)
  assert.equal(crossOriginResponse({ url: 'http://127.0.0.1:51087/api', headers: { get: () => null } }), null)
})

test('Origin 守卫：同源放行，跨域拒绝', () => {
  assert.equal(crossOriginResponse(request('http://127.0.0.1:51087')), null)
  const blocked = crossOriginResponse(request('https://evil.example'))
  assert.equal(blocked.status, 403)
})

test('Origin 守卫：跨域响应带稳定错误码，坏 Origin 也是 403', async () => {
  const cross = crossOriginResponse(request('http://localhost:51087'))
  assert.equal((await cross.json()).error.code, 'cross-origin')
  const broken = crossOriginResponse(request('not a url'))
  assert.equal(broken.status, 403)
  assert.equal((await broken.json()).error.code, 'bad-origin')
  const nul = crossOriginResponse(request('null'))
  assert.equal(nul.status, 403)
})
