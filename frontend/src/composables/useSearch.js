import { ref, computed, onUnmounted, getCurrentInstance } from 'vue'
import { useFamilyStore } from '@/stores/family'

export function useSearch() {
  const query = ref('')
  const family = useFamilyStore()
  let debounceTimer = null
  // onUnmounted only registers when called inside a component setup. Guard so
  // this composable still works if called outside a component (e.g. tests).
  if (getCurrentInstance()) {
    onUnmounted(() => {
      if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null }
    })
  }

  const _search = computed(() => {
    const q = query.value.trim().toLowerCase()
    if (!q) return { matches: [], hasMore: false }

    const matches = []
    let hasMore = false
    for (const person of family.persons.values()) {
      const fullName = [person.firstName, person.secondName, person.thirdName, person.displayName]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()

      if (fullName.includes(q)) {
        if (matches.length < 10) {
          matches.push(person)
        } else {
          hasMore = true
          break
        }
      }
    }
    return { matches, hasMore }
  })

  const results = computed(() => _search.value.matches)
  const hasMore = computed(() => _search.value.hasMore)

  function setQuery(val) {
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      query.value = val
    }, 300)
  }

  function clearQuery() {
    query.value = ''
  }

  return { query, results, hasMore, setQuery, clearQuery }
}
