import builtins from 'node-libs-browser'
import resolve from '@rollup/plugin-node-resolve'
import commonjs from '@rollup/plugin-commonjs'
import inject from '@rollup/plugin-inject'
import json from '@rollup/plugin-json'
import pkg from './package.json'

// Browser-only shims for the existing Web3 HTTP and Ethereum dependencies.
// brorand uses self.crypto in browsers. Its Node-only fallback must not pull
// crypto-browserify and its full dependency tree into the standalone Tron SDK.
const browserBuiltins = {
  name: 'browser-builtins',
  // commonjs v19 hoists circular requires in readable-stream. Start at
  // Duplex so both parent constructors exist when keccak initializes it.
  transform(code, id) {
    if (id.endsWith('/readable-stream/readable-browser.js')) {
      return "require('./lib/_stream_duplex.js');\n" + code
    }
  },
  resolveId(id, importer) {
    if (id === 'crypto' && importer?.includes('/brorand/')) return '\0webcrypto'
    if (id !== 'buffer' && Object.prototype.hasOwnProperty.call(builtins, id)) return builtins[id]
  },
  load(id) {
    if (id === '\0webcrypto') return 'export default globalThis.crypto'
  },
}

function builds(input, name, entry) {
  const files = pkg.exports[entry]
  return [
    {
      input,
      external: Object.keys(pkg.dependencies),
      plugins: [resolve()],
      output: [
        { file: files.require, format: 'cjs', exports: 'named' },
        { file: files.import, format: 'es' },
      ],
    },
    {
      input,
      plugins: [
        browserBuiltins,
        resolve({ browser: true, preferBuiltins: false }),
        commonjs(),
        inject({ process: builtins.process, Buffer: ['buffer', 'Buffer'] }),
        json(),
      ],
      output: [
        { file: files.browser.import, format: 'es' },
        { name, file: files.browser.require, format: 'umd', exports: 'named' },
      ],
    },
  ]
}

export default [
  ...builds('dist/esm/index.js', 'imkey-web3-provider', '.'),
  ...builds('dist/esm/tron.js', 'imkey-tron', './tron'),
]
