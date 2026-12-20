// "How are we related?" — works out how person A is related to person B and
// says it in plain words, with the chain of people that links them.
//
// Blood relatives are found through their closest shared ancestor (birth and
// adoptive parents count). Otherwise the answer goes through one marriage
// (a stepmother, a son-in-law, the wife of a cousin), and otherwise it is
// just "related by marriage" with the chain shown.

const BLOOD_TYPES = new Set(['birth', 'adoptive'])

function push(map, key, value) {
  if (!map.has(key)) map.set(key, [])
  map.get(key).push(value)
}

function indexRelationships(relationships) {
  const parents = new Map()      // child -> blood parents
  const partners = new Map()     // person -> [{ id, past }]
  const stepParents = new Map()  // child -> [{ id, type }] (step, foster)
  const stepChildren = new Map() // parent -> [{ id, type }]
  const links = new Map()        // anyone -> anyone they are linked to
  for (const r of relationships || []) {
    if (r.type === 'parent-child') {
      const type = r.parentType || 'birth'
      if (BLOOD_TYPES.has(type)) push(parents, r.personB, r.personA)
      else {
        push(stepParents, r.personB, { id: r.personA, type })
        push(stepChildren, r.personA, { id: r.personB, type })
      }
    } else if (r.type === 'partner') {
      const past = r.status === 'past'
      push(partners, r.personA, { id: r.personB, past })
      push(partners, r.personB, { id: r.personA, past })
    } else continue
    push(links, r.personA, r.personB)
    push(links, r.personB, r.personA)
  }
  return { parents, partners, stepParents, stepChildren, links }
}

// Every blood ancestor of a person (and the person), with how many
// generations up they are and the next person down towards the start.
function ancestorsOf(id, idx) {
  const seen = new Map([[id, { dist: 0, via: null }]])
  const queue = [id]
  while (queue.length) {
    const cur = queue.shift()
    for (const p of idx.parents.get(cur) || []) {
      if (seen.has(p)) continue
      seen.set(p, { dist: seen.get(cur).dist + 1, via: cur })
      queue.push(p)
    }
  }
  return seen
}

function chainDown(ancestors, top) {
  const out = []
  for (let cur = top; cur != null; cur = ancestors.get(cur).via) out.push(cur)
  return out
}

/**
 * Blood relationship of x to y through their closest shared ancestor.
 * a = generations from x up to that ancestor, b = from y up to it.
 * path runs x … ancestor … y.
 */
export function bloodRelation(x, y, relationshipsOrIndex) {
  const idx = relationshipsOrIndex?.parents ? relationshipsOrIndex : indexRelationships(relationshipsOrIndex)
  const ax = ancestorsOf(x, idx)
  const ay = ancestorsOf(y, idx)
  let best = null
  for (const [c, ix] of ax) {
    const iy = ay.get(c)
    if (!iy) continue
    const total = ix.dist + iy.dist
    const far = Math.max(ix.dist, iy.dist)
    if (!best || total < best.total || (total === best.total && far < best.far)) {
      best = { ancestor: c, a: ix.dist, b: iy.dist, total, far }
    }
  }
  if (!best) return null
  const path = [...chainDown(ax, best.ancestor).reverse(), ...chainDown(ay, best.ancestor).slice(1)]
  return { a: best.a, b: best.b, ancestor: best.ancestor, path }
}

// Brothers and sisters who share only one of their two known parents
function isHalf(x, y, idx) {
  const px = idx.parents.get(x) || []
  const py = idx.parents.get(y) || []
  const common = px.filter(p => py.includes(p)).length
  return common === 1 && px.length >= 2 && py.length >= 2
}

// One word (or short phrase) covers it: parents and grandparents, children
// and grandchildren, siblings, uncles and aunts, nephews and nieces, cousins.
function isSimple({ a, b }) {
  return a === 0 || b === 0 || a === b || (a === 1 && b === 2) || (a === 2 && b === 1)
}

// Shortest chain over every kind of link, for "related by marriage"
function anyPath(x, y, idx) {
  const prev = new Map([[x, null]])
  const queue = [x]
  while (queue.length) {
    const cur = queue.shift()
    if (cur === y) break
    for (const next of idx.links.get(cur) || []) {
      if (prev.has(next)) continue
      prev.set(next, cur)
      queue.push(next)
    }
  }
  if (!prev.has(y)) return null
  const path = []
  for (let cur = y; cur != null; cur = prev.get(cur)) path.push(cur)
  return path.reverse()
}

/**
 * How A is related to B. Returns { kind, path, … } — see describe() for the
 * kinds. path lists the people linking them, A first and B last.
 */
export function relate(aId, bId, relationships) {
  if (aId === bId) return { kind: 'same', path: [aId] }
  const idx = indexRelationships(relationships)

  const blood = bloodRelation(aId, bId, idx)
  if (blood) {
    return { kind: 'blood', ...blood, half: blood.a === 1 && blood.b === 1 && isHalf(aId, bId, idx) }
  }

  const partner = (idx.partners.get(aId) || []).find(p => p.id === bId)
  if (partner) return { kind: 'partner', past: partner.past, path: [aId, bId] }

  const stepUp = (idx.stepParents.get(bId) || []).find(p => p.id === aId)
  if (stepUp) return { kind: 'stepParent', type: stepUp.type, path: [aId, bId] }
  const stepDown = (idx.stepChildren.get(bId) || []).find(p => p.id === aId)
  if (stepDown) return { kind: 'stepChild', type: stepDown.type, path: [aId, bId] }

  // Through one marriage: A's partner is a blood relative of B, or A is a
  // blood relative of B's partner. The closest one wins.
  let best = null
  for (const p of idx.partners.get(aId) || []) {
    const inner = bloodRelation(p.id, bId, idx)
    if (inner && (!best || inner.a + inner.b < best.score)) {
      best = { kind: 'spouseOfRelative', spouse: p.id, past: p.past, inner, score: inner.a + inner.b,
        path: [aId, ...inner.path] }
    }
  }
  for (const p of idx.partners.get(bId) || []) {
    const inner = bloodRelation(aId, p.id, idx)
    if (inner && (!best || inner.a + inner.b < best.score)) {
      best = { kind: 'relativeOfSpouse', spouse: p.id, past: p.past, inner, score: inner.a + inner.b,
        path: [...inner.path, bId] }
    }
  }
  if (best) return best

  const path = anyPath(aId, bId, idx)
  return path ? { kind: 'marriage', path } : { kind: 'none', path: [] }
}

// ---- Words ----

const gOf = person => person?.gender === 'male' ? 'm' : person?.gender === 'female' ? 'f' : 'n'

// Bulgarian: [plain, with the article used after "на"]
const BG = {
  parent: () => ({ m: ['баща', 'бащата'], f: ['майка', 'майката'], n: ['родител', 'родителя'] }),
  child: () => ({ m: ['син', 'сина'], f: ['дъщеря', 'дъщерята'], n: ['дете', 'детето'] }),
  grandparent: n => {
    const pre = 'пра'.repeat(n - 2)
    return { m: [pre + 'дядо', pre + 'дядото'], f: [pre + 'баба', pre + 'бабата'],
      n: [`${pre}дядо или ${pre}баба`, `${pre}дядото или ${pre}бабата`] }
  },
  grandchild: n => {
    const pre = 'пра'.repeat(n - 2)
    return { m: [pre + 'внук', pre + 'внука'], f: [pre + 'внучка', pre + 'внучката'], n: [pre + 'внуче', pre + 'внучето'] }
  },
  sibling: half => half
    ? { m: ['полубрат', 'полубрата'], f: ['полусестра', 'полусестрата'], n: ['полубрат или полусестра', 'полубрата или полусестрата'] }
    : { m: ['брат', 'брата'], f: ['сестра', 'сестрата'], n: ['брат или сестра', 'брата или сестрата'] },
  // A man is "чичо" through the father and "вуйчо" through the mother
  uncle: viaMother => ({ m: viaMother ? ['вуйчо', 'вуйчото'] : ['чичо', 'чичото'], f: ['леля', 'лелята'],
    n: ['чичо или леля', 'чичото или лелята'] }),
  nephew: () => ({ m: ['племенник', 'племенника'], f: ['племенница', 'племенницата'], n: ['племенник', 'племенника'] }),
  cousin: d => {
    if (d === 1) return { m: ['братовчед', 'братовчеда'], f: ['братовчедка', 'братовчедката'], n: ['братовчед', 'братовчеда'] }
    const m = ['втори', 'трети', 'четвърти', 'пети'][d - 2]
    if (!m) return { m: ['далечен братовчед', 'далечния братовчед'], f: ['далечна братовчедка', 'далечната братовчедка'],
      n: ['далечен братовчед', 'далечния братовчед'] }
    const mDef = ['втория', 'третия', 'четвъртия', 'петия'][d - 2]
    const f = ['втора', 'трета', 'четвърта', 'пета'][d - 2]
    const fDef = ['втората', 'третата', 'четвъртата', 'петата'][d - 2]
    return { m: [`${m} братовчед`, `${mDef} братовчед`], f: [`${f} братовчедка`, `${fDef} братовчедка`],
      n: [`${m} братовчед`, `${mDef} братовчед`] }
  },
  spouse: past => past
    ? { m: ['бивш съпруг', 'бившия съпруг'], f: ['бивша съпруга', 'бившата съпруга'], n: ['бивш партньор', 'бившия партньор'] }
    // "…, мъжа на X": "съпруга на X" would read as "wife"
    : { m: ['съпруг', 'мъжа'], f: ['съпруга', 'съпругата'], n: ['партньор', 'партньора'] },
  stepParent: type => type === 'foster'
    ? { m: ['приемен баща', 'приемния баща'], f: ['приемна майка', 'приемната майка'], n: ['приемен родител', 'приемния родител'] }
    : { m: ['пастрок', 'пастрока'], f: ['мащеха', 'мащехата'], n: ['втори родител', 'втория родител'] },
  stepChild: type => type === 'foster'
    ? { m: ['приемен син', 'приемния син'], f: ['приемна дъщеря', 'приемната дъщеря'], n: ['приемно дете', 'приемното дете'] }
    : { m: ['доведен син', 'доведения син'], f: ['доведена дъщеря', 'доведената дъщеря'], n: ['доведено дете', 'доведеното дете'] },
  // the husband / wife of one's child or sibling
  zet: () => ({ m: ['зет', 'зетя'], f: ['снаха', 'снахата'] }),
  // a sibling of one's husband / of one's wife
  husbandsSibling: () => ({ m: ['девер', 'девера'], f: ['зълва', 'зълвата'] }),
  wifesSibling: () => ({ m: ['шурей', 'шурея'], f: ['балдъза', 'балдъзата'] }),
  // the parents of one's husband / of one's wife
  husbandsParent: () => ({ m: ['свекър', 'свекъра'], f: ['свекърва', 'свекървата'] }),
  wifesParent: () => ({ m: ['тъст', 'тъста'], f: ['тъща', 'тъщата'] }),
}

const greats = n => 'great-'.repeat(n)
const EN = {
  parent: () => ({ m: 'father', f: 'mother', n: 'parent' }),
  child: () => ({ m: 'son', f: 'daughter', n: 'child' }),
  grandparent: n => ({ m: `${greats(n - 2)}grandfather`, f: `${greats(n - 2)}grandmother`, n: `${greats(n - 2)}grandparent` }),
  grandchild: n => ({ m: `${greats(n - 2)}grandson`, f: `${greats(n - 2)}granddaughter`, n: `${greats(n - 2)}grandchild` }),
  sibling: half => half
    ? { m: 'half-brother', f: 'half-sister', n: 'half-sibling' }
    : { m: 'brother', f: 'sister', n: 'sibling' },
  uncle: () => ({ m: 'uncle', f: 'aunt', n: 'uncle or aunt' }),
  nephew: () => ({ m: 'nephew', f: 'niece', n: 'nephew or niece' }),
  cousin: d => {
    const ord = ['', 'second ', 'third ', 'fourth ', 'fifth '][d - 1]
    const word = ord === undefined ? 'distant cousin' : `${ord}cousin`
    return { m: word, f: word, n: word }
  },
  spouse: past => past
    ? { m: 'ex-husband', f: 'ex-wife', n: 'ex-partner' }
    : { m: 'husband', f: 'wife', n: 'partner' },
  stepParent: type => type === 'foster'
    ? { m: 'foster father', f: 'foster mother', n: 'foster parent' }
    : { m: 'stepfather', f: 'stepmother', n: 'step-parent' },
  stepChild: type => type === 'foster'
    ? { m: 'foster son', f: 'foster daughter', n: 'foster child' }
    : { m: 'stepson', f: 'stepdaughter', n: 'stepchild' },
  zet: () => ({ m: 'son-in-law', f: 'daughter-in-law' }),
  siblingInLaw: () => ({ m: 'brother-in-law', f: 'sister-in-law' }),
  husbandsSibling: () => ({ m: 'brother-in-law', f: 'sister-in-law' }),
  wifesSibling: () => ({ m: 'brother-in-law', f: 'sister-in-law' }),
  husbandsParent: () => ({ m: 'father-in-law', f: 'mother-in-law' }),
  wifesParent: () => ({ m: 'father-in-law', f: 'mother-in-law' }),
}

// A term for someone of gender g: { plain, def } (def only differs in Bulgarian)
function word(lang, key, arg, g) {
  const forms = (lang === 'bg' ? BG : EN)[key](arg)
  const f = forms[g] ?? forms.n
  if (f === undefined) return null
  return lang === 'bg' ? { plain: f[0], def: f[1] } : { plain: f, def: f }
}

// The single-word term for a simple blood relation (x to y, x of gender g)
function bloodWord(lang, rel, g, viaMother) {
  const { a, b } = rel
  if (a === 0) return word(lang, b === 1 ? 'parent' : 'grandparent', b, g)
  if (b === 0) return word(lang, a === 1 ? 'child' : 'grandchild', a, g)
  if (a === 1 && b === 1) return word(lang, 'sibling', !!rel.half, g)
  if (a === 1 && b === 2) return word(lang, 'uncle', viaMother, g)
  if (a === 2 && b === 1) return word(lang, 'nephew', null, g)
  if (a === b) return word(lang, 'cousin', a - 1, g)
  return null
}

function sentence(lang, A, term, B) {
  return lang === 'bg' ? `${A} е ${term.plain} на ${B}.` : `${A} is ${B}'s ${term.plain}.`
}

// "A is the sister of Ivan, B's grandfather"
function sentenceVia(lang, A, term, C, term2, B) {
  return lang === 'bg'
    ? `${A} е ${term.plain} на ${C}, ${term2.def} на ${B}.`
    : `${A} is the ${term.plain} of ${C}, ${B}'s ${term2.plain}.`
}

function marriageSentence(lang, A, B) {
  return lang === 'bg' ? `${A} и ${B} са роднини по сватовство.` : `${A} and ${B} are related by marriage.`
}

/**
 * The answer in words. persons: Map id -> person; nameOf(person) -> name;
 * lang: 'bg' or 'en'. Returns a sentence.
 */
export function describe(result, aId, bId, persons, nameOf, lang = 'bg') {
  const P = id => persons.get(id)
  const N = id => nameOf(P(id))
  const g = id => gOf(P(id))
  const A = N(aId), B = N(bId)
  const motherSide = path => g(path[path.length - 2]) === 'f'

  switch (result.kind) {
    case 'same':
      return lang === 'bg' ? 'Това е един и същ човек.' : "That's the same person."
    case 'none':
      return lang === 'bg' ? `${A} и ${B} не са свързани в дървото.` : `${A} and ${B} aren't connected in the tree.`
    case 'marriage':
      return marriageSentence(lang, A, B)
    case 'partner':
      return sentence(lang, A, word(lang, 'spouse', result.past, g(aId)), B)
    case 'stepParent':
      return sentence(lang, A, word(lang, 'stepParent', result.type, g(aId)), B)
    case 'stepChild':
      return sentence(lang, A, word(lang, 'stepChild', result.type, g(aId)), B)

    case 'blood': {
      const { a, b, path } = result
      if (isSimple(result)) return sentence(lang, A, bloodWord(lang, result, g(aId), motherSide(path)), B)
      if (a < b) {
        // A is a sibling / cousin of C, one of B's grandparents
        const C = path[2 * a]
        const t1 = bloodWord(lang, { a, b: a, half: false }, g(aId))
        const t2 = bloodWord(lang, { a: 0, b: b - a }, g(C))
        return sentenceVia(lang, A, t1, N(C), t2, B)
      }
      // A is a child / grandchild of D, B's sibling or cousin
      const D = path[a - b]
      const t1 = bloodWord(lang, { a: a - b, b: 0 }, g(aId))
      const t2 = bloodWord(lang, { a: b, b, half: false }, g(D))
      return sentenceVia(lang, A, t1, N(D), t2, B)
    }

    case 'spouseOfRelative': {
      // A is married to X, and X is a blood relative of B
      const X = result.spouse
      const inner = result.inner
      const gA = g(aId)
      if (inner.a === 0 && inner.b === 1) return sentence(lang, A, word(lang, 'stepParent', 'step', gA), B)
      if (gA !== 'n' && inner.a === 1 && inner.b === 0) {
        return sentence(lang, A, word(lang, 'zet', null, gA), B)
      }
      if (gA !== 'n' && inner.a === 1 && inner.b === 1) {
        return sentence(lang, A, word(lang, lang === 'bg' ? 'zet' : 'siblingInLaw', null, gA), B)
      }
      if (isSimple(inner)) {
        const t2 = bloodWord(lang, inner, g(X), motherSide(inner.path))
        return sentenceVia(lang, A, word(lang, 'spouse', result.past, gA), N(X), t2, B)
      }
      return marriageSentence(lang, A, B)
    }

    case 'relativeOfSpouse': {
      // A is a blood relative of Y, and Y is married to B
      const Y = result.spouse
      const inner = result.inner
      const gA = g(aId)
      const gY = g(Y)
      if (gA !== 'n' && gY !== 'n' && inner.a === 0 && inner.b === 1) {
        return sentence(lang, A, word(lang, gY === 'm' ? 'husbandsParent' : 'wifesParent', null, gA), B)
      }
      if (inner.a === 1 && inner.b === 0) return sentence(lang, A, word(lang, 'stepChild', 'step', gA), B)
      if (gA !== 'n' && gY !== 'n' && inner.a === 1 && inner.b === 1) {
        return sentence(lang, A, word(lang, gY === 'm' ? 'husbandsSibling' : 'wifesSibling', null, gA), B)
      }
      if (isSimple(inner)) {
        const t1 = bloodWord(lang, inner, gA, motherSide(inner.path))
        return sentenceVia(lang, A, t1, N(Y), word(lang, 'spouse', result.past, gY), B)
      }
      return marriageSentence(lang, A, B)
    }
  }
  return ''
}
