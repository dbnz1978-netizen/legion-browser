const THUMBNAIL_SIZE = 96;
const THUMBNAIL_QUALITY = 0.8;

export async function createImageThumbnail(file: File): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return "";
  }
  try {
    const scale = Math.min(
      1,
      THUMBNAIL_SIZE / bitmap.width,
      THUMBNAIL_SIZE / bitmap.height
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return "";
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", THUMBNAIL_QUALITY);
  } catch {
    return "";
  } finally {
    bitmap.close();
  }
}
