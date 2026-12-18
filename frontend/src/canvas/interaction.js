// Re-exports and additional interaction helpers
// The main interaction logic lives in engine.js (unified for simplicity)
// This file provides helpers used by components that need to interact with the canvas

export { hitTest, worldToScreen, screenToWorld, engineEvents } from './engine.js'
