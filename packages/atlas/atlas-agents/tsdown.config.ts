/** Host 服务与预设绑定插件分别提供可发布入口。 */
import { defineConfig } from 'tsdown'
export default defineConfig(({ env }) => env?.DSH_BUILD_FACE === 'client' ? [] : {
  entry: ['lib/types/index.js', 'lib/types/binding.js', 'lib/types/purge.js', 'lib/types/purge-binding.js'], outDir: 'lib', format: ['esm'], platform: 'node', target: 'es2024', fixedExtension: false, dts: false, clean: false,
})
