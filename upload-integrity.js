(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UploadIntegrity = api;
})(globalThis, function (root) {
  function bytesView(value) {
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new Error('Photo bytes are unavailable for upload verification.');
  }

  function subtleCrypto() {
    if (root.crypto && root.crypto.subtle) return root.crypto.subtle;
    if (typeof require === 'function') return require('node:crypto').webcrypto.subtle;
    throw new Error('This environment cannot verify the uploaded photo checksum.');
  }

  async function verifyUploadedFile(value, width, height, metadata) {
    const bytes = bytesView(value);
    if (!metadata || metadata.version !== 1 || !Number.isSafeInteger(metadata.bytes) ||
        !/^[a-f\d]{64}$/i.test(metadata.sha256 || '')) {
      throw new Error('The Dropbox upload metadata is invalid.');
    }
    const digest = new Uint8Array(await subtleCrypto().digest('SHA-256', bytes));
    const sha256 = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
    const bytesMatch = bytes.byteLength === metadata.bytes && sha256 === metadata.sha256;
    const dropboxProofValid = metadata.dropbox &&
      metadata.dropbox.bytes === metadata.bytes &&
      /^[a-f\d]{64}$/i.test(metadata.dropbox.content_hash || '');
    const hasServerDimensions = Number.isSafeInteger(metadata.width) && metadata.width > 0 &&
      Number.isSafeInteger(metadata.height) && metadata.height > 0;
    const dimensionsMatch = hasServerDimensions
      ? (width === metadata.width && height === metadata.height) ||
        (width === metadata.height && height === metadata.width)
      : null;

    return {
      ok: bytesMatch && dropboxProofValid && dimensionsMatch !== false,
      bytesMatch,
      dimensionsMatch,
      width,
      height,
      serverWidth: metadata.width || null,
      serverHeight: metadata.height || null,
    };
  }

  return { verifyUploadedFile };
});
