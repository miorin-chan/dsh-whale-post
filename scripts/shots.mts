import { addActivityFixture, addSiblingPlugin, startDemoConversation, type Pilot } from '@miorin/dsh-plugin-shots'

const hovered = `document.querySelector('.dwp-whale[data-hovered="true"]')`
const hoveredButton = `(${hovered})?.querySelector('.dwp-btn') ?? null`

const pilot: Pilot = {
  locales: ['zh', 'en'],
  async seed(fixture, context) {
    await addSiblingPlugin(fixture, 'dsh-activity-hub')
    await addActivityFixture(fixture.home, context.locale)
  },
  scenes: [{
    id: 'main',
    async capture(page, context) {
      await startDemoConversation(page, context.locale)
      await page.waitFor(`Boolean(document.querySelector('.dwp-whale[data-phase="floating"]'))`, 30_000)
      const firstWhale = `document.querySelector('.dwp-whale[data-phase="floating"] .dwp-btn')`
      assertPoint(await page.hover(firstWhale))
      await page.waitFor(`Boolean(${hoveredButton})`)
      await page.waitFor(`(() => {
        const whale = ${hovered}
        const peek = whale?.querySelector('.dwp-peek')
        if (!whale || !peek) return false
        const style = getComputedStyle(peek)
        return Number(style.opacity) === 1 && !whale.getAnimations({ subtree: true })
          .some(animation => animation.playState === 'running' && animation.effect?.getTiming().iterations !== Infinity)
      })()`, 15_000)
      const witness = await page.waitFor(`(() => {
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
      const peek = `(${hovered})?.querySelector('.dwp-peek') ?? null`
      return { finder: hovered, frame: [hovered, peek], padding: 28, witness }
    },
  }],
}

function assertPoint(outcome: unknown) {
  if (typeof outcome !== 'object' || outcome === null) throw new Error(`Could not hover the whale: ${String(outcome)}`)
}

export default pilot
