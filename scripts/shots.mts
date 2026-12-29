import { activityFixtureItems, addActivityFixture, addSiblingPlugin, byLabel, chatNode, clickControl, composer, fixtureText, setWindowViewport, startDemoConversation, windowTarget, type Page, type Pilot, type SceneContext } from '@miorin/dsh-plugin-shots'

const hovered = `document.querySelector('.dwp-whale[data-hovered="true"]')`
const hoveredButton = `(${hovered})?.querySelector('.dwp-btn') ?? null`
const hubHeading = `document.querySelector('.dah-heading')`
const hubRows = `[...document.querySelectorAll('.dah-list .dah-row')].filter(row => row.getClientRects().length > 0)`

async function hoverWhale(page: Page, labelSubstring?: string) {
  await page.waitFor(`Boolean(document.querySelector('.dwp-whale[data-phase="floating"]'))`, 30_000)
  const targetWhale = labelSubstring !== undefined
    ? `[...document.querySelectorAll('.dwp-whale[data-phase="floating"] .dwp-btn')].find(btn => (btn.getAttribute('aria-label') ?? '').includes(${JSON.stringify(labelSubstring)})) ?? null`
    : `document.querySelector('.dwp-whale[data-phase="floating"] .dwp-btn')`
  await page.waitFor(`Boolean(${targetWhale})`, 15_000)
  assertPoint(await page.hover(targetWhale))
  await page.waitFor(`Boolean(${hoveredButton})`)
  await page.waitFor(`(() => {
    const whale = ${hovered}
    const peek = whale?.querySelector('.dwp-peek')
    if (!whale || !peek) return false
    const style = getComputedStyle(peek)
    return Number(style.opacity) === 1 && !whale.getAnimations({ subtree: true })
      .some(animation => animation.playState === 'running' && animation.effect?.getTiming().iterations !== Infinity)
  })()`, 15_000)
  return page.waitFor(`(() => {
    const whale = ${hovered}
    const peek = whale?.querySelector('.dwp-peek')
    if (!whale || !peek) return false
    const title = peek.querySelector('.dwp-peek-title')?.innerText.trim()
    const kind = peek.querySelector('.dwp-peek-kind')?.innerText.trim()
    const sub = peek.querySelector('.dwp-peek-sub')?.innerText.trim()
    if (!title || !kind) return false
    return {
      whales: document.querySelectorAll('.dwp-whale').length,
      title, kind, sub,
      label: whale.querySelector('.dwp-btn')?.getAttribute('aria-label'),
    }
  })()`, 15_000)
}

const pilot: Pilot = {
  locales: ['zh', 'en'],
  model: { modelName: 'DeepSeek' },
  async seed(fixture, context) {
    await addSiblingPlugin(fixture, 'dsh-activity-hub')
    await addActivityFixture(fixture.home, context.locale)
  },
  scenes: [
    {
      id: 'main',
      async capture(page, context: SceneContext) {
        await startDemoConversation(page, context.locale)
        const witness = await hoverWhale(page)
        const peek = `(${hovered})?.querySelector('.dwp-peek') ?? null`
        return { finder: hovered, frame: [hovered, peek], padding: 28, witness }
      },
    },
    {
      id: 'window',
      explicit: true,
      async capture(page, context: SceneContext) {
        await setWindowViewport(page)
        await page.eval('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
        const text = fixtureText(context.locale)
        await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(composer)}))`)
        await page.typeInto(composer, text.prompt)
        const send = byLabel(text.send)
        await page.waitFor(`(() => { const button = ${send}; return button && !button.disabled })()`)
        await clickControl(page, send, 'send message')
        await page.waitFor(`Boolean(${chatNode(text.reply)})`, 30_000)
        await page.waitFor(`Boolean(${hubHeading})`, 30_000)
        if (await page.eval(`(${hubHeading})?.getAttribute('aria-expanded') === 'false'`)) {
          assertPoint(await page.click(hubHeading))
          await page.waitFor(`(${hubHeading})?.getAttribute('aria-expanded') === 'true'`)
        }
        const expectedCount = activityFixtureItems(context.locale).length
        await page.waitFor(`(${hubRows}).length === ${expectedCount}`, 30_000)
        // Pick the question whale deterministically so light/dark always show the same item in open space.
        const whaleWitness = await hoverWhale(page, context.pick('选择要发布的渠道', 'Choose release channel')) as Record<string, unknown>
        return windowTarget({ ...whaleWitness, hubRows: expectedCount })
      },
    },
  ],
}

function assertPoint(outcome: unknown) {
  if (typeof outcome !== 'object' || outcome === null) throw new Error(`Could not hover the whale: ${String(outcome)}`)
}

export default pilot
