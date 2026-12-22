// Lets `node --test` load the app's sources, which import each other without a file extension.
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (err) {
      if (!specifier.startsWith('.')) throw err
      return next(`${specifier}.ts`, context)
    }
  }
})
