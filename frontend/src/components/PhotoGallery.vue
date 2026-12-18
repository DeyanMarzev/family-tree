<template>
  <div class="photo-gallery">
    <div class="gallery-grid">
      <div
        v-for="(photo, i) in photos"
        :key="photo.id ?? photo.url ?? i"
        class="gallery-thumb"
        @click="openLightbox(i)"
      >
        <img :src="photoSrc(photo.url || photo)" :alt="`Photo ${i + 1}`" />
        <button v-if="canEdit" class="remove-photo-btn" :title="$t('panel.removeLink')" @click.stop="removePhoto(i)">✕</button>
      </div>

      <button v-if="canEdit" class="add-photo-btn" @click="triggerAdd">
        + {{ $t('panel.addPhoto') }}
      </button>
    </div>

    <input ref="fileInput" type="file" accept="image/*" style="display:none" @change="onFileChange" />

    <!-- Lightbox -->
    <Teleport to="body">
      <div v-if="lightboxIndex !== null" class="lightbox" @click.self="closeLightbox" @keydown.esc="closeLightbox">
        <button class="lightbox-close" @click="closeLightbox">✕</button>
        <button v-if="photos.length > 1" class="lightbox-nav lightbox-prev" @click="prevPhoto">‹</button>
        <img
          class="lightbox-img"
          :src="photoSrc(photos[lightboxIndex]?.url || photos[lightboxIndex])"
          :alt="`Photo ${lightboxIndex + 1}`"
        />
        <button v-if="photos.length > 1" class="lightbox-nav lightbox-next" @click="nextPhoto">›</button>
        <div class="lightbox-counter">{{ lightboxIndex + 1 }} / {{ photos.length }}</div>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted } from 'vue'
import { photoSrc } from '@/services/photoAccess'

const props = defineProps({
  photos: { type: Array, default: () => [] },
  canEdit: Boolean,
})

const emit = defineEmits(['add-photo', 'remove-photo'])

const fileInput = ref(null)
const lightboxIndex = ref(null)

function openLightbox(i) {
  lightboxIndex.value = i
}

function closeLightbox() {
  lightboxIndex.value = null
}

function prevPhoto() {
  lightboxIndex.value = (lightboxIndex.value - 1 + props.photos.length) % props.photos.length
}

function nextPhoto() {
  lightboxIndex.value = (lightboxIndex.value + 1) % props.photos.length
}

function onKeydown(e) {
  if (lightboxIndex.value === null) return
  if (e.key === 'Escape') closeLightbox()
  if (e.key === 'ArrowLeft') prevPhoto()
  if (e.key === 'ArrowRight') nextPhoto()
}

onMounted(() => document.addEventListener('keydown', onKeydown))
onUnmounted(() => document.removeEventListener('keydown', onKeydown))

function triggerAdd() {
  fileInput.value?.click()
}

function onFileChange(e) {
  const file = e.target.files[0]
  if (!file) return
  e.target.value = ''
  emit('add-photo', file)
}

function removePhoto(index) {
  if (lightboxIndex.value === index) closeLightbox()
  emit('remove-photo', props.photos[index])
}
</script>

<style scoped>
.gallery-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}

.gallery-thumb {
  position: relative;
  width: 72px;
  height: 72px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--border);
  cursor: pointer;
  transition: opacity 0.15s;
}

.gallery-thumb:hover {
  opacity: 0.85;
}

.gallery-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.remove-photo-btn {
  position: absolute;
  top: 3px;
  right: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: rgba(0,0,0,0.6);
  color: white;
  font-size: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  cursor: pointer;
  line-height: 1;
}

.add-photo-btn {
  width: 72px;
  height: 72px;
  border-radius: 8px;
  border: 2px dashed var(--border-strong);
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 4px;
  transition: border-color 0.15s, color 0.15s;
}

.add-photo-btn:hover {
  border-color: var(--accent);
  color: var(--accent);
}

/* Lightbox */
.lightbox {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.88);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 2000;
}

.lightbox-img {
  max-width: 90vw;
  max-height: 88vh;
  object-fit: contain;
  border-radius: 4px;
  box-shadow: 0 8px 40px rgba(0,0,0,0.6);
  user-select: none;
}

.lightbox-close {
  position: absolute;
  top: 16px;
  right: 20px;
  font-size: 24px;
  color: rgba(255,255,255,0.8);
  background: transparent;
  border: none;
  cursor: pointer;
  line-height: 1;
  transition: color 0.15s;
}

.lightbox-close:hover {
  color: white;
}

.lightbox-nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  font-size: 48px;
  color: rgba(255,255,255,0.7);
  background: transparent;
  border: none;
  cursor: pointer;
  padding: 0 16px;
  line-height: 1;
  transition: color 0.15s;
  user-select: none;
}

.lightbox-nav:hover {
  color: white;
}

.lightbox-prev { left: 8px; }
.lightbox-next { right: 8px; }

.lightbox-counter {
  position: absolute;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  color: rgba(255,255,255,0.6);
  font-size: 13px;
}
</style>
