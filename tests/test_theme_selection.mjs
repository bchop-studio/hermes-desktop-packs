import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../desktop-plugin/hermes-desktop-packs/plugin.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace('export default {', 'globalThis.plugin = {')

function launch({modern = true, available = true} = {}) {
  const store = new Map()
  const registrations = []
  const selected = []
  const errors = []
  const disposers = []
  let reloads = 0
  let observerDisposals = 0
  const root = {dataset: {hermesTheme: 'unmapped'}, style: {setProperty() {}, removeProperty() {}}}
  const sdk = {ROUTES_AREA: 'routes', SIDEBAR_NAV_AREA: 'nav'}
  if (modern) {
    sdk.THEMES_AREA = 'themes'
    sdk.requestTheme = name => { selected.push(name); return available }
    sdk.host = {notifyError: message => errors.push(message)}
  }
  const jsx = (type, props, key) => ({type, props, key})
  const sandbox = vm.createContext({
    sdk, jsx, jsxs: jsx,
    window: {
      localStorage: {getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value))},
      location: {reload() {reloads++}},
    },
    document: {documentElement: root},
    MutationObserver: class {observe() {} disconnect() {observerDisposals++}},
  })
  vm.runInContext(source, sandbox)
  sandbox.plugin.register({
    registerMany: entries => registrations.push(...entries),
    onDispose: fn => disposers.push(fn),
  })
  // Drive the same first tile the Packs route renders, without simulating an
  // implementation of the host's preference store or claiming a browser pass.
  const page = registrations.find(entry => entry.id === 'page').render()
  const layout = page.type(page.props)
  const grid = layout.props.children.at(-1)
  const tile = grid.props.children[0]
  const button = tile.type(tile.props)
  const click = () => button.props.onClick()
  return {store, registrations, selected, errors, click, dispose:()=>disposers.forEach(fn=>fn()), reloads:()=>reloads, observerDisposals:()=>observerDisposals}
}

test('SDK-ready host registers all themes and delegates explicit selection without raw writes', () => {
  const host = launch()
  assert.equal(host.registrations.filter(item => item.area === 'themes').length, 101)
  assert.equal(host.store.size, 0)
  host.click()
  assert.deepEqual(host.selected, ['pack-abyssal-plain'])
  assert.equal(host.store.size, 0)
  assert.equal(host.reloads(), 0)
  host.dispose()
  assert.equal(host.observerDisposals(), 1)
})

test('unresolvable SDK theme does not fall back to legacy writes', () => {
  const host = launch({available: false})
  host.click()
  assert.equal(host.errors.length, 1)
  assert.equal(host.store.size, 0)
  assert.equal(host.reloads(), 0)
})

test('older host keeps its existing boot-time install and reload behavior', () => {
  const host = launch({modern: false})
  assert.equal(Object.keys(JSON.parse(host.store.get('hermes-desktop-user-themes-v1'))).length, 101)
  host.click()
  assert.equal(host.store.get('hermes-desktop-theme-v2'), 'pack-abyssal-plain')
  assert.equal(host.reloads(), 1)
})
