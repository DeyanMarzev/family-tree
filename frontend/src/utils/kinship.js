// "How are we related?" — works out how person A is related to person B and
// says it in plain words, with the chain of people that links them.
//
// Blood relatives are found through their closest shared ancestor (birth and
// adoptive parents count). Anyone else is reached by a chain of steps that
// each take one word — husband, sister, great-grandmother, cousin — so the
// answer reads "A is the husband of X, the sister of Y, B's great-grandmother".
// A marriage next to a blood step becomes one word where there is one
// (stepmother, son-in-law, свекърва, балдъза).

const BLOOD_TYPES = new Set(['birth', 'adoptive'])

// Chains longer than this are only "related by marriage"
export const MAX_STEPS = 6

function push(map, key, value) {
  if (!map.has(key)) map.set(key, [])
  map.get(key).push(value)
}

/** Lookups over the relationships, shared by every question about them. */
export function indexRelationships(relationships) {
  const parents = new Map()      // child -> blood parents
  const children = new Map()     // parent -> blood children
  const partners = new Map()     // person -> [{ id, past }]
  const stepParents = new Map()  // child -> [{ id, type }] (step, foster)
  const stepChildren = new Map() // parent -> [{ id, type }]
  for (const r of relationships || []) {
    if (r.type === 'parent-child') {
      const type = r.parentType || 'birth'
      if (BLOOD_TYPES.has(type)) {
        push(parents, r.personB, r.personA)
        push(children, r.personA, r.personB)
      } else {
        push(stepParents, r.personB, { id: r.personA, type })
        push(stepChildren, r.personA, { id: r.personB, type })
      }
    } else if (r.type === 'partner') {
      const past = r.status === 'past'
      push(partners, r.personA, { id: r.personB, past })
      push(partners, r.personB, { id: r.personA, past })
    }
  }
  return { parents, children, partners, stepParents, stepChildren, ancestors: new Map(), steps: new Map() }
}

const asIndex = x => (x?.parents instanceof Map ? x : indexRelationships(x))

// Every blood ancestor of a person (and the person), with how many
// generations up they are and the next person down towards the start.
function ancestorsOf(id, idx) {
  if (idx.ancestors.has(id)) return idx.ancestors.get(id)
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
  idx.ancestors.set(id, seen)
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
  const idx = asIndex(relationshipsOrIndex)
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
  return { a: best.a, b: best.b, ancestor: best.ancestor, path,
    half: best.a === 1 && best.b === 1 && isHalf(x, y, idx) }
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

// Everyone one word away from x: blood relatives with a one-word name,
// partners, and recorded step or foster parents and children. cost counts a
// step as 100, plus how many links it crosses, so the fewest steps win and
// then the closest ones.
function stepsFrom(x, idx) {
  if (idx.steps.has(x)) return idx.steps.get(x)
  const out = []
  const kin = new Set()
  for (const c of ancestorsOf(x, idx).keys()) {
    const stack = [c]
    while (stack.length) {
      const cur = stack.pop()
      if (kin.has(cur)) continue
      kin.add(cur)
      stack.push(...(idx.children.get(cur) || []))
    }
  }
  kin.delete(x)
  for (const y of kin) {
    const rel = bloodRelation(x, y, idx)
    // A step up to an ancestor ("the son of George, …") costs a little more:
    // "the uncle of Carl, …" reads better when both take as many steps
    if (rel && isSimple(rel)) {
      out.push({ to: y, hop: { kind: 'blood', rel }, cost: 100 + rel.a + rel.b + (rel.b === 0 ? 1 : 0) })
    }
  }
  for (const p of idx.partners.get(x) || []) {
    out.push({ to: p.id, hop: { kind: 'partner', past: p.past }, cost: 101 })
  }
  for (const p of idx.stepParents.get(x) || []) {
    out.push({ to: p.id, hop: { kind: 'stepChild', type: p.type }, cost: 101 })
  }
  for (const c of idx.stepChildren.get(x) || []) {
    out.push({ to: c.id, hop: { kind: 'stepParent', type: c.type }, cost: 101 })
  }
  idx.steps.set(x, out)
  return out
}

// The chain from a to b with the fewest steps: [{ from, to, hop }], or null
function stepChain(a, b, idx) {
  const dist = new Map([[a, 0]])
  const prev = new Map()
  const done = new Set()
  const open = new Set([a])
  while (open.size) {
    let cur = null
    for (const v of open) if (cur === null || dist.get(v) < dist.get(cur)) cur = v
    open.delete(cur)
    done.add(cur)
    if (cur === b) break
    for (const e of stepsFrom(cur, idx)) {
      if (done.has(e.to)) continue
      const d = dist.get(cur) + e.cost
      if (!dist.has(e.to) || d < dist.get(e.to)) {
        dist.set(e.to, d)
        prev.set(e.to, { from: cur, hop: e.hop })
        open.add(e.to)
      }
    }
  }
  if (!prev.has(b)) return null
  const steps = []
  for (let cur = b; cur !== a; cur = prev.get(cur).from) steps.push({ from: prev.get(cur).from, to: cur, hop: prev.get(cur).hop })
  return steps.reverse()
}

// Everyone along the chain, for the canvas: blood steps go through the
// people between (a cousin's line runs up to the shared grandparent and down)
function chainPath(steps) {
  const path = [steps[0].from]
  for (const s of steps) {
    const seg = s.hop.kind === 'blood' ? s.hop.rel.path : [s.from, s.to]
    path.push(...seg.slice(1))
  }
  return path
}

/**
 * How A is related to B. Returns { kind, path, … } — see describe() for the
 * kinds. path lists the people linking them, A first and B last.
 * relationships may also be an indexRelationships() result, to reuse it.
 */
export function relate(aId, bId, relationshipsOrIndex) {
  if (aId === bId) return { kind: 'same', path: [aId] }
  const idx = asIndex(relationshipsOrIndex)

  const blood = bloodRelation(aId, bId, idx)
  if (blood) return { kind: 'blood', ...blood }

  const steps = stepChain(aId, bId, idx)
  return steps ? { kind: 'chain', steps, path: chainPath(steps) } : { kind: 'none', path: [] }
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
  // the husband / wife of one's child, and of one's brother or sister
  childsSpouse: () => ({ m: ['зет', 'зетя'], f: ['снаха', 'снахата'] }),
  siblingsSpouse: () => ({ m: ['зет', 'зетя'], f: ['снаха', 'снахата'] }),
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
  childsSpouse: () => ({ m: 'son-in-law', f: 'daughter-in-law' }),
  siblingsSpouse: () => ({ m: 'brother-in-law', f: 'sister-in-law' }),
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

// One step of a chain in words: how s.from is related to s.to
function stepWord(lang, s, g) {
  const h = s.hop
  const gFrom = g(s.from)
  switch (h.kind) {
    case 'blood': return bloodWord(lang, h.rel, gFrom, g(h.rel.path[h.rel.path.length - 2]) === 'f')
    case 'partner': return word(lang, 'spouse', h.past, gFrom)
    case 'stepParent': return word(lang, 'stepParent', h.type, gFrom)
    case 'stepChild': return word(lang, 'stepChild', h.type, gFrom)
    case 'word': return word(lang, h.key, h.arg, gFrom)
  }
  return null
}

// A marriage next to a blood step, said in one word where there is one:
// the wife of one's father is a stepmother, the father of one's wife a
// father-in-law (тъст), the sister of one's husband a зълва, and so on.
function mergeTwo(s, n, g) {
  const one = (key, arg = null) => ({ from: s.from, to: n.to, hop: { kind: 'word', key, arg } })
  if (s.hop.kind === 'partner' && !s.hop.past && n.hop.kind === 'blood') {
    // s.from is married to s.to, who is a blood relative of n.to
    const { a, b } = n.hop.rel
    const gA = g(s.from)
    if (a === 0 && b === 1) return one('stepParent', 'step')
    if (gA !== 'n' && a === 1 && b === 0) return one('childsSpouse')
    if (gA !== 'n' && a === 1 && b === 1) return one('siblingsSpouse')
  }
  if (s.hop.kind === 'blood' && n.hop.kind === 'partner' && !n.hop.past) {
    // s.from is a blood relative of s.to, who is married to n.to
    const { a, b } = s.hop.rel
    const gA = g(s.from)
    const gY = g(s.to)
    if (gA !== 'n' && gY !== 'n' && a === 0 && b === 1) return one(gY === 'm' ? 'husbandsParent' : 'wifesParent')
    if (a === 1 && b === 0) return one('stepChild', 'step')
    if (gA !== 'n' && gY !== 'n' && a === 1 && b === 1) return one(gY === 'm' ? 'husbandsSibling' : 'wifesSibling')
  }
  return null
}

function mergeSteps(steps, g) {
  const out = []
  for (let i = 0; i < steps.length; i++) {
    const merged = i + 1 < steps.length ? mergeTwo(steps[i], steps[i + 1], g) : null
    if (merged) { out.push(merged); i++ } else out.push(steps[i])
  }
  return out
}

// names[i] is the person terms[i] describes (names[0] is A); the last term
// relates them to B. "A is the husband of X, the sister of Y, B's grandmother."
function chainSentence(lang, names, terms, B) {
  const last = terms.length - 1
  if (lang === 'bg') {
    let out = `${names[0]} е ${terms[0].plain} на `
    for (let i = 1; i <= last; i++) out += `${names[i]}, ${terms[i].def} на `
    return `${out}${B}.`
  }
  if (last === 0) return `${names[0]} is ${B}'s ${terms[0].plain}.`
  let out = `${names[0]} is the ${terms[0].plain} of `
  for (let i = 1; i < last; i++) out += `${names[i]}, the ${terms[i].plain} of `
  return `${out}${names[last]}, ${B}'s ${terms[last].plain}.`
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

  switch (result.kind) {
    case 'same':
      return lang === 'bg' ? 'Това е един и същ човек.' : "That's the same person."
    case 'none':
      return lang === 'bg' ? `${A} и ${B} не са свързани в дървото.` : `${A} and ${B} aren't connected in the tree.`

    case 'blood': {
      const { a, b, path } = result
      if (isSimple(result)) {
        return chainSentence(lang, [A], [bloodWord(lang, result, g(aId), g(path[path.length - 2]) === 'f')], B)
      }
      if (a < b) {
        // A is a sibling / cousin of C, one of B's grandparents
        const C = path[2 * a]
        const t1 = bloodWord(lang, { a, b: a, half: false }, g(aId))
        const t2 = bloodWord(lang, { a: 0, b: b - a }, g(C))
        return chainSentence(lang, [A, N(C)], [t1, t2], B)
      }
      // A is a child / grandchild of D, B's sibling or cousin
      const D = path[a - b]
      const t1 = bloodWord(lang, { a: a - b, b: 0 }, g(aId))
      const t2 = bloodWord(lang, { a: b, b, half: false }, g(D))
      return chainSentence(lang, [A, N(D)], [t1, t2], B)
    }

    case 'chain': {
      const steps = mergeSteps(result.steps, g)
      const terms = steps.map(s => stepWord(lang, s, g))
      if (steps.length > MAX_STEPS || terms.some(t => !t)) {
        return lang === 'bg' ? `${A} и ${B} са роднини по сватовство.` : `${A} and ${B} are related by marriage.`
      }
      return chainSentence(lang, steps.map(s => N(s.from)), terms, B)
    }
  }
  return ''
}
