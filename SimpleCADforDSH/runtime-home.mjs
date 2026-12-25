import { resolve } from 'node:path'

export function runtimeHome(env) {
  return resolve(env.DSH_HOME || '.dsh-runtime')
}
