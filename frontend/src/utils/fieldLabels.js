// Readable labels and values for API field names (conflict messages).
// The stores use these same names, so this is the one list of field labels.

const PERSON_FIELDS = {
  firstName: 'panel.firstName',
  secondName: 'panel.middleName',
  thirdName: 'panel.lastName',
  displayName: 'panel.displayName',
  gender: 'panel.gender',
  dob: 'panel.dob',
  dod: 'panel.dod',
  deceased: 'panel.deceased',
  placeOfBirth: 'panel.placeOfBirth',
  currentResidence: 'panel.placeOfResidence',
  coordinatesLat: 'audit.latitude',
  coordinatesLng: 'audit.longitude',
  notes: 'panel.notes',
  status: 'partner.status',
  marriageDate: 'partner.marriageDate',
  divorceDate: 'partner.endDate',
  placeOfDeath: 'panel.placeOfDeath',
  birthSource: 'panel.birthSource',
  deathSource: 'panel.deathSource',
  marriagePlace: 'partner.marriagePlace',
  parentType: 'parentTypes.label',
  source: 'sources.source',
  type: 'events.type',
  date: 'events.date',
  place: 'events.place',
  note: 'events.note',
}

const STATUS = { current: 'partner.statusCurrent', past: 'partner.statusPast', unknown: 'partner.statusUnknown' }

export function apiFieldLabel(t, field) {
  return PERSON_FIELDS[field] ? t(PERSON_FIELDS[field]) : field
}

export function apiValueLabel(t, field, value) {
  if (value === null || value === undefined || value === '') return '—'
  if (field === 'gender') return t(`gender.${value}`)
  if (field === 'deceased') return value ? t('audit.yes') : t('audit.no')
  if (field === 'status' && STATUS[value]) return t(STATUS[value])
  if (field === 'parentType') return t(`parentTypes.parent.${value}`)
  if (field === 'type') return t(`events.types.${value}`)
  const text = String(value)
  return text.length > 50 ? text.slice(0, 50) + '…' : text
}
