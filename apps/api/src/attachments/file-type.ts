/** Content sniffing: the declared MIME type must agree with the file's magic bytes. */
export function sniffMatches(mime: string, b: Buffer): boolean {
  const starts = (s: string | number[]) =>
    typeof s === 'string' ? b.subarray(0, s.length).toString('latin1') === s : s.every((x, i) => b[i] === x);
  switch (mime) {
    case 'application/pdf':
      return starts('%PDF-');
    case 'image/png':
      return starts([0x89, 0x50, 0x4e, 0x47]);
    case 'image/jpeg':
      return starts([0xff, 0xd8, 0xff]);
    case 'text/plain':
    case 'text/csv':
      return !b.subarray(0, 4096).includes(0);
    default:
      if (mime.startsWith('application/vnd.openxmlformats-officedocument.'))
        return starts([0x50, 0x4b, 0x03, 0x04]);
      return false;
  }
}

/** Strips path components and anything outside a conservative character set. */
export function sanitizeFilename(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? 'file';
  const cleaned = base
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}._ -]/gu, '_')
    .replace(/^\.+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || 'file';
}
