import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Config } from '../index.js'
import { PROFILE_DEFAULTS } from '../lib/profile.js'

test('Host settings expose only the six shared preferences as live values', () => {
  const alternate = { skin: 'sticker-whale', sizeJitter: true, onlyOtherSessions: true,
    suppressAutoExpand: false, casualVisit: 'medium', singleVisitor: false }
  for (const [input, expected] of [[undefined, PROFILE_DEFAULTS], [alternate, alternate]]) {
    const result = Config['~standard'].validate(input)
    assert.equal(result.issues, undefined)
    assert.deepEqual(Object.fromEntries(Object.entries(result.value).map(([key, field]) => [key, field.get()])), expected)
  }
})

test('Host settings reject the device-only skin, invalid cadences and non-boolean options', () => {
  for (const [key, value] of [['skin', 'custom'], ['casualVisit', 'long'], ['sizeJitter', 'yes']]) {
    const result = Config['~standard'].validate({ [key]: value })
    assert.equal(result.value, undefined)
    assert.ok(result.issues.some(issue => issue.path?.includes(key)))
  }
})
