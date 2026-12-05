import { createPrivateKey, createPublicKey, randomBytes, sign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { assertFresh, decryptWecom, encryptWecom, equalSecret, normalizeIncoming, parsePlatformJson, qqChallenge, verifyQq, wecomSignature } from '../src/protocol.ts'
describe('authenticated platform messages', () => {
  it('keeps large platform message ids distinct before numeric precision can merge them', () => {
    const first = parsePlatformJson('{"message_id":18446744073709551614,"ret":0}')
    const second = parsePlatformJson('{"message_id":18446744073709551615,"ret":0}')
    expect(first).toEqual({ message_id: '18446744073709551614', ret: 0 })
    expect(second.message_id).toBe('18446744073709551615')
    expect(second.message_id).not.toBe(first.message_id)
  })
  it('verifies exact QQ bytes and signs the callback challenge', () => {
    const seed = Buffer.from('s'.repeat(32))
    const key = createPrivateKey({
      key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8',
    })
    const publicKey = createPublicKey(key).export({
      format: 'der', type: 'spki',
    }).subarray(-32).toString('hex')
    const timestamp = String(Math.floor(Date.now() / 1000))
    const body = Buffer.from('{"message":"你好"}')
    const signature = sign(null, Buffer.concat([Buffer.from(timestamp), body]), key).toString('hex')
    expect(() =>{  verifyQq(publicKey, signature, timestamp, body) }).not.toThrow()
    expect(() =>{  verifyQq(publicKey, signature, timestamp, Buffer.from('{}')) }).toThrow()
    expect(qqChallenge('s'.repeat(32), timestamp, 'challenge')).toBe(sign(null, Buffer.from(timestamp + 'challenge'), key).toString('hex'))
    expect(() => qqChallenge('', timestamp, 'challenge')).toThrow()
    expect(() =>{  assertFresh('0', 300000) }).toThrow()
    expect(() =>{  assertFresh(timestamp, 300000) }).not.toThrow()
  })
  it('authenticates WeCom ciphertext and enforces receiver and padding', () => {
    const key = randomBytes(32).toString('base64').replace(/=$/, '')
    const plain = JSON.stringify({
      text: {
        content: '秘密',
      },
    })
    const encrypted = encryptWecom(key, plain, 'corp-id')
    expect(decryptWecom(key, encrypted, 'corp-id')).toBe(plain)
    expect(encryptWecom(key, plain, 'corp-id')).not.toBe(encrypted)
    expect(() => decryptWecom(key, encrypted, 'other-corp')).toThrow()
    const broken = Buffer.from(encrypted, 'base64')
    broken[broken.length - 1] = (broken.at(-1) ?? 0) ^ 255
    expect(() => decryptWecom(key, broken.toString('base64'), 'corp-id')).toThrow()
    expect(equalSecret(wecomSignature('token', '1', 'nonce', encrypted), wecomSignature('token', '1', 'nonce', encrypted))).toBe(true)
    expect(equalSecret('one', 'two')).toBe(false)
  })
  it('preserves distinct platform identities and rejects missing delivery ids', () => {
    const qq = normalizeIncoming('qq_official', {
      id: 'm1', group_openid: 'group', author: {
        id: 'user',
      }, content: '<@123> hello',
    })
    expect(qq).toMatchObject({
      messageId: 'm1', conversation: 'group:group', sender: 'user', text: 'hello', target: 'group',
    })
    const wx = normalizeIncoming('weixin_oc', {
      message_id: 'm2', from_user_id: 'wx-user', context_token: 'ctx', item_list: [{
        type: 1, text_item: {
          text: '微信',
        },
      }],
    })
    expect(wx).toMatchObject({
      conversation: 'wx-user', text: '微信', contextToken: 'ctx',
    })
    const wecom = normalizeIncoming('wecom_ai_bot', {
      msgid: 'm3', from: {
        userid: 'corp-user',
      }, chatid: 'chat', chattype: 'group', text: {
        content: '企业微信',
      },
    })
    expect(wecom).toMatchObject({
      conversation: 'chat', sender: 'corp-user', scene: 'group',
    })
    expect(() => normalizeIncoming('qq_official', {
      author: {
        id: 'user',
      }, content: 'hello',
    })).toThrow()
  })
})
