import { homedir } from 'node:os'
import { join } from 'node:path'

export function paths(home = process.env.GLIMLY_HOME ?? join(homedir(), 'glimly')) {
  const config = join(home, 'config')
  return {
    config,
    photos: join(home, 'photos'),
    cache: join(home, 'cache'),
    configFile: join(config, 'glimly.yaml'),
  }
}
