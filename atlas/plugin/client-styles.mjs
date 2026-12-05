const packageId = '@atlas-next/dsh-atlas'
const selector = `style[data-plugin="${packageId}"]`
const localSheets = new Map()

/** 记录随 Atlas 打包的样式，在客户端激活时安装。 */
export function defineStyle(path, text) {
  localSheets.set(path, text)
}

/** 释放本次激活创建的样式，保留宿主及其他插件的节点。 */
export function mountClientStyles(ctx) {
  const owned = new Set()
  let active = false
  function add(path, text) {
    const style = document.createElement('style')
    style.dataset.plugin = packageId
    style.dataset.pluginCss = `${packageId}/${path}`
    style.textContent = text
    document.head.append(style)
    owned.add(style)
  }

  ctx.effect(() => {
    active = true
    for (const [path, text] of localSheets) add(path, text)
    return () => {
      active = false
      for (const style of owned) style.remove()
      owned.clear()
    }
  })

  return (factory, require, ...args) => {
    if (!active) throw new Error('Atlas Client styles are inactive')
    const before = new Set(document.head.querySelectorAll(selector))
    try { return factory(require, add, ...args) }
    finally {
      for (const style of document.head.querySelectorAll(selector)) {
        if (!before.has(style)) owned.add(style)
      }
    }
  }
}
