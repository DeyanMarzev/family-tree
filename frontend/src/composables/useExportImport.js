import { useFamilyStore } from '@/stores/family'
import { useLayoutStore } from '@/stores/layout'
import { useUiStore } from '@/stores/ui'
import { useChangesStore } from '@/stores/changes'
import { api } from '@/services/api'
import { i18n } from '@/i18n'

export function useExportImport() {
  const family = useFamilyStore()
  const layout = useLayoutStore()
  const ui = useUiStore()
  const changes = useChangesStore()

  // Export the server's document (GET /export) rather than the in-memory
  // stores, so the file is in exactly the shape POST /import reads back.
  async function exportData() {
    let data
    try {
      data = await api.get('/export')
    } catch (err) {
      console.error('Export failed:', err.message)
      return
    }

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `family-tree-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  function importFromFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = (e) => {
        try {
          const data = JSON.parse(e.target.result)
          // Validate structure
          if (!data.version || !Array.isArray(data.persons) || !Array.isArray(data.relationships)) {
            throw new Error('Invalid file structure')
          }
          // Show confirm dialog. Resolve on confirm; resolve with null on cancel
          // so callers don't leak a pending promise if the user backs out.
          // Import replaces all data, so any unsaved admin draft is dropped
          ui.showConfirm(
            changes.isDirty ? 'importWithDraft' : 'import',
            async () => {
              try {
                await api.post('/import', data)
                changes.clearMemory()
                await Promise.all([family.loadFromStorage(), layout.loadFromStorage()])
                resolve(data)
              } catch (err) {
                reject(err)
              }
            },
            () => resolve(null)
          )
        } catch (err) {
          reject(err)
        }
      }
      reader.onerror = () => reject(new Error('File read error'))
      reader.readAsText(file)
    })
  }

  function triggerImportDialog() {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json'
    input.onchange = (e) => {
      const file = e.target.files[0]
      if (!file) return
      ui.saveError = ''
      importFromFile(file).catch(err => {
        console.error('Import failed:', err)
        ui.saveError = `${i18n.global.t('import.error')}: ${err.message}`
      })
    }
    input.click()
  }

  return { exportData, importFromFile, triggerImportDialog }
}
