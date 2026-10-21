/** Read only media files supplied by the user's paste gesture. Text stays text. */
export function pastedChatMedia(data: DataTransfer): File | null {
  for (const item of Array.from(data.items || [])) {
    if (item.kind === 'file' && /^(image|video)\//.test(item.type)) {
      const file = item.getAsFile();
      if (file) return file;
    }
  }
  return Array.from(data.files || []).find(file => /^(image|video)\//.test(file.type)) || null;
}
