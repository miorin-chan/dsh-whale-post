import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

/** Selectors with a full-round radius that no rule in `source` pairs with `corner-shape: round`. */
function unpaired(source: string): string[] {
  const rules = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selectors, body]) => ({ selectors: selectors.replace(/\/\*[^]*?\*\//g, '').split(',').map(part => part.trim()), body }))
  const round = new Set(rules.filter(rule => /corner-shape:\s*round/.test(rule.body)).flatMap(rule => rule.selectors))
  return rules.filter(rule => /border-radius:\s*(?:50%|999px)/.test(rule.body)).flatMap(rule => rule.selectors)
    .filter(selector => !round.has(selector))
}

test('full-round shapes opt out of the smooth corners the host theme gives every element', async () => {
  assert.deepEqual(unpaired('.a, .b { corner-shape: round; } .a { border-radius: 50%; } .c { border-radius: 999px; }'), ['.c'])
  assert.deepEqual(unpaired('.c { border-radius: 999px; corner-shape: round; }'), [])
  const source = await readFile(new URL('../src/client/styles.ts', import.meta.url), 'utf8')
  assert.match(source, /corner-shape: round/)
  assert.deepEqual(unpaired(source), [])
})
