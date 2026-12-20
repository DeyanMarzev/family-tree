<template>
  <div class="canvas-container">
    <canvas ref="canvasRef"></canvas>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { useCanvas } from '@/composables/useCanvas'
import { engineEvents } from '@/canvas/engine.js'
import { useUiStore } from '@/stores/ui'

const emit = defineEmits(['contextmenu', 'cardClick'])

const canvasRef = ref(null)
const ui = useUiStore()
const { initCanvas, panToPerson, zoomIn, zoomOut, fitAll, getTransform } = useCanvas()

onMounted(() => {
  initCanvas(canvasRef.value)

  // Forward engine events to parent
  engineEvents.on('contextmenu', ({ personId, x, y }) => {
    ui.showContextMenu(x, y, personId)
    emit('contextmenu', { personId, x, y })
  })

  engineEvents.on('cardClick', ({ personId }) => {
    emit('cardClick', { personId })
  })
})

// Expose canvas controls to parent
defineExpose({ panToPerson, zoomIn, zoomOut, fitAll, getTransform })
</script>

<style scoped>
.canvas-container {
  flex: 1;
  position: relative;
  overflow: hidden;
}

canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  /* Holding a finger on the canvas opens our menu, not the phone's own
     text-selection or image callout */
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}
</style>
