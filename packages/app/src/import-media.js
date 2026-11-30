import jsQR from 'jsqr';

export function isImageFile(file) {
  return file.type.startsWith('image/') || /\.(png|jpe?g|jfif|webp|gif|bmp|avif)$/i.test(file.name);
}

function isImportFile(file) {
  return isImageFile(file) || /\.(txt|json)$/i.test(file.name);
}

export function pastedImportFiles(clipboardData) {
  const files = [...clipboardData.files].filter(isImportFile);
  if (files.length) return files;
  for (const item of clipboardData.items) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file && isImportFile(file)) files.push(file);
  }
  return files;
}

export async function readClipboardImages(clipboard) {
  const images = [];
  for (const item of await clipboard.read()) {
    const type = item.types.find(type => type.startsWith('image/'));
    if (type) images.push(await item.getType(type));
  }
  return images;
}

let canvasContext;

export function readQr(source) {
  const width = source.naturalWidth ?? source.videoWidth;
  const height = source.naturalHeight ?? source.videoHeight;
  if (!width || !height) return;
  canvasContext ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const { canvas } = canvasContext;
  const scale = Math.min(1, 1600 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvasContext.drawImage(source, 0, 0, canvas.width, canvas.height);
  const image = canvasContext.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(image.data, image.width, image.height)?.data;
}

export async function readQrFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return readQr(image);
  } finally { URL.revokeObjectURL(url); }
}
