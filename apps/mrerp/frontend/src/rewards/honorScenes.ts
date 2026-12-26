// User 26/12/2026: the honour scene uses animations made by designers (Lottie files from lottiefiles.com, see lottie/README.md),
// not shapes drawn by code. A scene is one badge (gold "number one", a cup, two crowns) with fireworks going off once at
// different places around it and one fall of confetti. Each honour takes another scene; all come up before any comes back.
import type { AnimationItem } from 'lottie-web'
import { giftSound } from './giftSound'

export const SCENES = ['first', 'cup', 'gem', 'crown'] as const
export type Scene = typeof SCENES[number]
export const SCENE_NAMES: Record<Scene, string> = { first: 'Hạng nhất vàng', cup: 'Cúp vàng', gem: 'Vương miện đính đá', crown: 'Vương miện vàng' }

type Load = () => Promise<{ default: unknown }>
const BADGE: Record<Scene, Load> = {
  first: () => import('./lottie/winner-gold.json'), cup: () => import('./lottie/cup-shield.json'),
  gem: () => import('./lottie/crown-gem.json'), crown: () => import('./lottie/crown-hex.json'),
}
const SKY: Load[] = [() => import('./lottie/fireworks-rings.json'), () => import('./lottie/fireworks-many.json'), () => import('./lottie/fireworks-willow.json')]
const PAPER: Load = () => import('./lottie/confetti-full.json')

let bag: Scene[] = [], lastScene: Scene | null = null, forced: Scene | null = null
/** Local previews only: always this scene. */
export const forceScene = (scene: Scene | null) => { forced = scene }
/** The scene of the next honour on this screen: every one comes up once, in a new order, before any comes back, and never the same twice in a row. */
export function nextScene(): Scene {
  if (forced) return forced
  if (!bag.length) {
    bag = [...SCENES]
    for (let i = bag.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [bag[i], bag[k]] = [bag[k], bag[i]] }
    if (bag[bag.length - 1] === lastScene) bag.unshift(bag.pop()!)
  }
  return lastScene = bag.pop()!
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a)

/** Plays `scene` in the three boxes until the returned function is called. `crowd`: shorter, fewer fireworks, softer. */
export function runScene(scene: Scene, box: { badge: HTMLElement; sky: HTMLElement; paper: HTMLElement }, o: { crowd: boolean; end: number }): () => void {
  let stopped = false
  const playing: AnimationItem[] = [], timers: ReturnType<typeof setTimeout>[] = []
  void (async () => {
    const [{ default: lottie }, badge, paper, ...sky] = await Promise.all([import('lottie-web/build/player/lottie_light'), BADGE[scene](), PAPER(), ...SKY.map(load => load())])
    if (stopped) return
    const play = (container: HTMLElement, data: { default: unknown }, fit = 'xMidYMid meet') => {
      // lottie changes the data it is given, so each play gets its own copy
      const item = lottie.loadAnimation({ container, renderer: 'svg', loop: false, autoplay: true, animationData: structuredClone(data.default), rendererSettings: { preserveAspectRatio: fit } })
      playing.push(item); return item
    }
    play(box.badge, badge)
    const later = (at: number, run: () => void) => { if (at < o.end - 1.4) timers.push(setTimeout(() => { if (!stopped) run() }, at * 1000)) }
    later(.15, () => play(box.paper, paper, 'xMidYMid slice'))
    // fireworks: each goes off once, at its own place and size, left and right of the card in turn
    const shots = o.crowd ? [.2, .7, 1.3, 1.9] : [.2, .6, 1.1, 1.7, 2.3, 3, 3.7, 4.4, 5]
    shots.forEach((at, i) => later(at, () => {
      // beside the card on a wide screen, above it on a tall one: never over the words
      const tall = innerHeight > innerWidth, size = tall ? rnd(46, 70) : rnd(20, 32), spot = document.createElement('i')
      const left = tall ? (i % 2 ? rnd(40, 62) : rnd(-12, 12)) : (i % 2 ? rnd(66, 82) : rnd(-2, 12))
      spot.style.cssText = `position:absolute;width:${size}v${tall ? 'w' : 'max'};aspect-ratio:1;left:${left}%;top:${tall ? rnd(-6, 12) : rnd(-6, 44)}%`
      box.sky.append(spot)
      play(spot, sky[(i + SCENES.indexOf(scene)) % sky.length]).addEventListener('complete', () => spot.remove())
      giftSound.burst(o.crowd ? .6 : 1)
    }))
  })().catch(() => undefined) // a file that would not load: the card still shows
  return () => { stopped = true; timers.forEach(clearTimeout); playing.forEach(item => item.destroy()) }
}
