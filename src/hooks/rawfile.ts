// Raw byte transfer helpers for E2EE: the server only sees ciphertext
// (or plain file bytes for encrypt/decrypt conversion), never passwords.

import { base64ToBytes, bytesToBase64 } from '@/app/lib/clientcrypto';

export async function fetchRawFile(
  gitinfostr: string,
  relativeFilePath: string,
  fileExtension: string,
): Promise<Uint8Array> {
  const response = await fetch('/api/file-content/get', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gitinfostr, relativeFilePath, fileExtension, raw: true }),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to read file content');
  }
  return base64ToBytes(data.contentBase64);
}

export async function putRawFile(
  gitinfostr: string,
  editingFilePath: string,
  fileExtension: string,
  bytes: Uint8Array,
): Promise<void> {
  const response = await fetch('/api/file-content/put', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      gitinfostr,
      editingFilePath,
      fileExtension,
      contentBase64: bytesToBase64(bytes),
      raw: true,
    }),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to save file content');
  }
}

export async function deleteFileRaw(gitinfostr: string, selectFilePath: string): Promise<void> {
  const response = await fetch('/api/file-content/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gitinfostr, selectFilePath }),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to delete file');
  }
}
