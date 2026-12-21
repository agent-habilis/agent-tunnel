/**
 * A friendly name for a viewer, `quiet-otter`, from its endpoint id: the
 * same viewer gets the same name for as long as it keeps its key, and 2
 * viewers seldom share one (40 × 40 names).
 */

const ADJECTIVES = [
  'amber',
  'bold',
  'brisk',
  'calm',
  'clever',
  'cosy',
  'crisp',
  'dapper',
  'eager',
  'fair',
  'gentle',
  'glad',
  'golden',
  'happy',
  'humble',
  'jolly',
  'keen',
  'kind',
  'lively',
  'lucky',
  'merry',
  'mild',
  'neat',
  'nimble',
  'noble',
  'plucky',
  'proud',
  'quick',
  'quiet',
  'rapid',
  'shy',
  'sleek',
  'snowy',
  'steady',
  'sunny',
  'swift',
  'tidy',
  'vivid',
  'warm',
  'witty',
]

const ANIMALS = [
  'badger',
  'bat',
  'beaver',
  'bison',
  'crane',
  'crow',
  'deer',
  'dove',
  'eagle',
  'falcon',
  'ferret',
  'finch',
  'fox',
  'gecko',
  'goose',
  'hare',
  'hawk',
  'heron',
  'ibis',
  'koala',
  'lark',
  'lemur',
  'lynx',
  'marten',
  'mole',
  'moose',
  'newt',
  'otter',
  'owl',
  'panda',
  'puffin',
  'quail',
  'raven',
  'robin',
  'seal',
  'sparrow',
  'stork',
  'swan',
  'tiger',
  'wren',
]

/** FNV-1a over the text: small, stable, and spread enough for a name. */
function hash(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h
}

export function viewerName(endpointId: string): string {
  const h = hash(endpointId)
  return `${ADJECTIVES[h % ADJECTIVES.length]}-${ANIMALS[Math.floor(h / ADJECTIVES.length) % ANIMALS.length]}`
}
