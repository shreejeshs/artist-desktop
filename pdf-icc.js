(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PdfIcc = api;
})(globalThis, function () {
  function profileBytes(value) {
    let bytes;
    if (value instanceof Uint8Array) bytes = value;
    else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
    else if (ArrayBuffer.isView(value)) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    else throw new Error('The sRGB ICC profile data is invalid.');

    const tag = (offset) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
    if (bytes.length < 128 || tag(16) !== 'RGB ' || tag(36) !== 'acsp') {
      throw new Error('The sRGB ICC profile is not a valid RGB profile.');
    }
    return bytes;
  }

  function binaryString(bytes) {
    let result = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      result += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return result;
  }

  function registerSrgbIcc(doc, value) {
    const internal = doc && doc.internal;
    if (!internal || typeof internal.newObject !== 'function' ||
        typeof internal.putStream !== 'function' || typeof internal.write !== 'function' ||
        !internal.events || typeof internal.events.subscribe !== 'function') {
      throw new Error('The PDF library cannot embed an ICC profile.');
    }

    const bytes = profileBytes(value);
    let originalPutStream;
    let wrappedPutStream;
    // jsPDF writes image objects during putResources, so add the profile before its image writer runs.
    internal.events.subscribe('putResources', () => {
      const profileObjectId = internal.newObject();
      internal.putStream({
        data: binaryString(bytes),
        filters: [],
        additionalKeyValues: [
          { key: 'N', value: 3 },
          { key: 'Alternate', value: '/DeviceRGB' },
        ],
        objectId: profileObjectId,
      });
      internal.write('endobj');

      originalPutStream = internal.putStream;
      wrappedPutStream = function (options) {
        const entries = options && options.additionalKeyValues;
        const subtype = Array.isArray(entries) && entries.find((entry) => entry.key === 'Subtype');
        const colorSpace = Array.isArray(entries) && entries.find((entry) => entry.key === 'ColorSpace');
        if (subtype && subtype.value === '/Image' && colorSpace && colorSpace.value === '/DeviceRGB') {
          colorSpace.value = `[/ICCBased ${profileObjectId} 0 R]`;
        }
        return originalPutStream.call(this, options);
      };
      internal.putStream = wrappedPutStream;
    });

    let active = true;
    return () => {
      if (active && wrappedPutStream && internal.putStream === wrappedPutStream) {
        internal.putStream = originalPutStream;
      }
      active = false;
    };
  }

  return { registerSrgbIcc };
});
