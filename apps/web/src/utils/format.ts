/**
 * Presentation formatting helpers.
 */

import { formatBytes } from '@postman-studio/shared'

/**
 * Format a duration in milliseconds.
 * @param ms - Duration.
 * @returns Label such as "143 ms" or "1.2 s".
 */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${String(Math.round(ms))} ms`
  return `${(ms / 1000).toFixed(2)} s`
}

/**
 * Format a byte count.
 * @param bytes - Number of bytes.
 * @returns Human-readable size.
 */
export function formatSize(bytes: number): string {
  return formatBytes(bytes)
}

/**
 * Format a history timestamp as a short local time.
 * @param iso - ISO timestamp.
 * @returns Local time like "14:05".
 */
export function formatClock(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/**
 * Group a timestamp into Today / Yesterday / Older.
 * @param iso - ISO timestamp.
 * @param now - Current time reference.
 * @returns Group label key.
 */
export function historyDayGroup(iso: string, now = new Date()): 'today' | 'yesterday' | 'earlier' {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'earlier'
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const value = date.getTime()
  if (value >= startOfToday) return 'today'
  if (value >= startOfToday - 24 * 60 * 60 * 1000) return 'yesterday'
  return 'earlier'
}

/**
 * Format an ISO timestamp for display in a tooltip or table.
 * @param iso - ISO timestamp.
 * @returns Local date and time.
 */
export function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString()
}

/**
 * Trigger a browser download for text content.
 * @param filename - Suggested file name.
 * @param content - File content.
 * @param mimeType - Media type.
 */
export function downloadText(filename: string, content: string, mimeType = 'application/json'): void {
  const blob = new Blob([content], { type: mimeType })
  downloadBlob(filename, blob)
}

/**
 * Trigger a browser download for a blob.
 * @param filename - Suggested file name.
 * @param blob - File bytes.
 */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => { URL.revokeObjectURL(url) }, 1000)
}

/**
 * Copy text to the clipboard.
 * @param text - Text to copy.
 * @returns Whether copying succeeded.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  }
  catch (_clipboardDenied) {
    return false
  }
}

/**
 * Decode a base64 string into bytes.
 * @param base64 - Base64 payload.
 * @returns Decoded bytes.
 */
export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const buffer = new ArrayBuffer(binary.length)
  const bytes = new Uint8Array(buffer)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * Encode bytes or text as base64 in chunks.
 * @param buffer - Array buffer to encode.
 * @returns Base64 string.
 */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ''
  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

/**
 * Read a browser File as base64.
 * @param file - Selected file.
 * @returns Base64 content.
 */
export async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer()
  return arrayBufferToBase64(buffer)
}

/**
 * Build a safe file name stem.
 * @param name - Source name.
 * @returns Filesystem-safe stem.
 */
export function safeFileStem(name: string): string {
  const cleaned = name.trim().replace(/[^A-Za-z0-9._-]+/gu, '_').replace(/^_+|_+$/gu, '')
  return cleaned === '' ? 'response' : cleaned
}
