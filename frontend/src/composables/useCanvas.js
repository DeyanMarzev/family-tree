import { watch, onUnmounted } from 'vue'
import * as engine from '@/canvas/engine'
import { autoArrange } from '@/canvas/layout'
import { useFamilyStore } from '@/stores/family'
import { useLayoutStore } from '@/stores/layout'
import { useUiStore } from '@/stores/ui'
import { useAuthStore } from '@/stores/auth'

export function useCanvas() {
  const family = useFamilyStore()
  const layout = useLayoutStore()
  const ui = useUiStore()
  const auth = useAuthStore()

  let initialized = false

  function applyAutoArrange() {
    if (!layout.layoutLoaded) return  // wait until DB positions are in memory
    const autoPositions = autoArrange(family.persons, family.relationships)
    for (const [personId, pos] of autoPositions) {
      if (!layout.getPosition(personId)) {
        layout.setPositionSilent(personId, pos.x, pos.y)
      }
    }
  }

  function initCanvas(canvasEl) {
    if (!canvasEl) return
    engine.init(canvasEl, family, layout, ui, auth)
    initialized = true
    // applyAutoArrange is triggered by the layoutLoaded watcher below, not here
  }

  // Fill positions for any person that has no stored position.
  // Runs once when layout is first loaded from DB, and again when family structure changes.
  watch(
    [() => layout.layoutLoaded, () => family.persons.size, () => family.relationships.length],
    () => {
      if (initialized) applyAutoArrange()
    }
  )

  // Watch family data + layout changes — mark dirty so the engine's loop renders next frame
  watch(
    () => [family.persons, family.relationships, layout.positions],
    () => {
      if (initialized) engine.markDirty()
    },
    { deep: true }
  )

  // Watch selection changes — needed for selected-card highlight to update
  watch(
    () => [ui.selectedPersonId, ui.selectedPersonIds],
    () => {
      if (initialized) engine.markDirty()
    },
    { deep: true }
  )

  // Year lines on/off
  watch(
    () => ui.showTimeline,
    () => {
      if (initialized) engine.markDirty()
    }
  )

  // The row layout is recomputed when the family or what is collapsed changes
  watch(
    () => [family.persons, family.relationships, layout.collapsed, layout.collapsedCouples],
    () => {
      if (initialized) engine.invalidateLayout()
    },
    { deep: true }
  )

  // Watch collapse state — collapsing/expanding a couple or person should redraw
  watch(
    () => [layout.collapsed, layout.collapsedCouples, layout.manuallyPositioned],
    () => {
      if (initialized) engine.markDirty()
    },
    { deep: true }
  )

  // Focus on one family: show all of it; leaving, come back to that person
  watch(
    () => ui.focusPersonId,
    (id, previous) => {
      if (!initialized) return
      engine.markDirty()
      if (id) engine.fitAll()
      else if (previous) engine.panTo(previous)
    }
  )
  watch(
    () => ui.focusAdded,
    () => { if (initialized) engine.markDirty() }
  )
  // Going further back or closer: show the whole family again
  watch(
    () => ui.focusDepth,
    () => {
      if (!initialized || !ui.focusPersonId) return
      engine.markDirty()
      engine.fitAll()
    }
  )

  // "How are we related?": redraw while choosing, and show the whole chain
  watch(
    () => ui.relationPickFrom,
    () => { if (initialized) engine.markDirty() }
  )
  watch(
    () => ui.relationPath,
    path => {
      if (!initialized) return
      engine.markDirty()
      if (path.length) engine.fitAll(new Set(path))
    }
  )

  // Watch theme changes — refresh colors (refreshColors already marks dirty)
  watch(
    () => ui.theme,
    () => {
      if (initialized) engine.refreshColors()
    }
  )

  function panToPerson(id) {
    if (initialized) engine.panTo(id)
  }

  function zoomIn() {
    if (initialized) engine.zoomIn()
  }

  function zoomOut() {
    if (initialized) engine.zoomOut()
  }

  function fitAll() {
    if (initialized) engine.fitAll()
  }

  function getTransform() {
    return engine.getTransform()
  }

  onUnmounted(() => {
    engine.destroy()
    initialized = false
  })

  return { initCanvas, panToPerson, zoomIn, zoomOut, fitAll, getTransform }
}
