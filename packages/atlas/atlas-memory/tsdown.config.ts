import { defineConfig } from 'tsdown'

/** 构建 Host 服务及独立插件使用的记忆压缩入口。 */
export default defineConfig(({ env }) => env?.DSH_BUILD_FACE === 'client' ? [] : {
  entry: ['lib/types/index.js', 'lib/types/compaction.js'],
  outDir: 'lib', format: ['esm'], platform: 'node', target: 'es2024', fixedExtension: false, dts: false, clean: false,
})
